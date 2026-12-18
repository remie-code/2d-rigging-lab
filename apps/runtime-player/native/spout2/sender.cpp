#include <SpoutDX.h>
#include <wrl/client.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <charconv>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <memory>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

using Pixels = std::vector<unsigned char>;

static unsigned dimension(const std::string& text) {
    unsigned value = 0;
    auto end = text.data() + text.size();
    auto result = std::from_chars(text.data(), end, value);
    if (result.ec != std::errc{} || result.ptr != end || !value ||
        value > 4096)
        throw std::runtime_error("Invalid dimension");
    return value;
}

static void validateName(const std::string& name) {
    const std::string prefix = "RiggingLab-Stage-";
    const std::string alnum = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    if (name.find(prefix) != 0 || name.size() <= prefix.size() || name.size() > prefix.size() + 64 ||
        alnum.find(name[prefix.size()]) == std::string::npos ||
        name.find_first_not_of(alnum + "_-", prefix.size()) != std::string::npos)
        throw std::runtime_error("Invalid sender name");
#ifdef RIGGINGLAB_ISOLATED
    if (name.find("RiggingLab-Stage-test-") != 0 || name.size() <= prefix.size() + 5)
        throw std::runtime_error("Expected isolated test sender");
#endif
}

static bool listed(spoutDX& sdk, const std::string& name) {
    std::set<std::string> names;
    if (!sdk.sendernames.GetSenderNames(&names))
        throw std::runtime_error("Cannot read Spout sender list");
    return names.count(name) != 0;
}

struct LiveInspection {
    std::unique_ptr<void, decltype(&CloseHandle)> mapping{nullptr, CloseHandle};
    SharedTextureInfo info{};
};

// Only the read-only mapping survives this scope. Drop the opened D3D texture,
// device and SDK references before reporting readiness, including in live mode.
static LiveInspection inspect(const std::string& name, bool live) {
    LiveInspection result;
    spoutDX sdk;
    const bool registered = listed(sdk, name);
    result.mapping.reset(OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str()));
    if (!result.mapping) {
        if (GetLastError() != ERROR_FILE_NOT_FOUND || live || registered || listed(sdk, name))
            throw std::runtime_error("Missing or inaccessible Spout sender information");
        return result;
    }
    if (!registered) throw std::runtime_error("Spout sender missing from list");

    auto& info = result.info;
    if (!sdk.sendernames.getSharedInfo(name.c_str(), &info) || !info.shareHandle)
        throw std::runtime_error("Cannot read named Spout information");
    HANDLE handle = LongToHandle(static_cast<LONG>(info.shareHandle));
    Microsoft::WRL::ComPtr<ID3D11Texture2D> source;
    if (!sdk.OpenDirectX11() ||
        !sdk.spoutdx.OpenDX11shareHandle(sdk.GetDX11Device(), &source, handle) || !source)
        throw std::runtime_error("Cannot open named Spout texture");
    D3D11_TEXTURE2D_DESC desc{};
    source->GetDesc(&desc);
    SharedTextureInfo current{};
    if (desc.Width != info.width || desc.Height != info.height || desc.Format != info.format ||
        desc.ArraySize != 1 || desc.SampleDesc.Count != 1 ||
        !sdk.sendernames.getSharedInfo(name.c_str(), &current) ||
        std::memcmp(&info, &current, sizeof(info)) != 0 || !listed(sdk, name))
        throw std::runtime_error("Spout sender information changed or inconsistent");
    return result;
}

// Never use ReleaseSenderName here: the SDK may automatically change the
// active selection. Only compact the exact slot in the locked 2.007.017 list.
struct RecoveryList : spoutSenderNames {
    char* slots = CreateSenderSet() ? m_senderNames.Lock() : nullptr;
    ~RecoveryList() { if (slots) m_senderNames.Unlock(); }

    char* findSlot(const std::string& name, char*& end) {
        MEMORY_BASIC_INFORMATION region{};
        if (!slots || m_MaxSenders <= 0 || !VirtualQuery(slots, &region, sizeof(region)))
            throw std::runtime_error("Spout recovery cannot lock the list");
        char* target = nullptr;
        end = slots;
        for (int i = 0; i < m_MaxSenders; ++i, end += SpoutMaxSenderNameLen) {
            if (size_t(i + 1) * SpoutMaxSenderNameLen > region.RegionSize ||
                !std::memchr(end, 0, SpoutMaxSenderNameLen))
                throw std::runtime_error("Spout recovery invalid list");
            if (!*end) return target;
            if (name == end) {
                if (target) throw std::runtime_error("Spout recovery ambiguous name");
                target = end;
            }
        }
        // The mapped list can predate a reduction of the SDK's configured
        // limit. Compacting a prefix would hide every registration after it.
        if (size_t(end - slots) < region.RegionSize && *end)
            throw std::runtime_error("Spout recovery invalid list");
        return target;
    }
};

// Stage requests this only after observing the original child's process exit.
// The retained handle prevents recycling the named mapping between the first
// successful texture inspection and this final identity check.
static void recover(const std::string& name, LiveInspection& original) {
    RecoveryList list;
    char* end = nullptr;
    char* slot = list.findSlot(name, end);
    if (!slot) return;
    for (int attempt = 0; ; ++attempt) {
        SharedTextureInfo current{};
        if (!original.mapping || !original.info.shareHandle ||
            !list.getSharedInfo(name.c_str(), &current) ||
            std::memcmp(&original.info, &current, sizeof(current)) != 0)
            throw std::runtime_error("Spout recovery cannot verify original mapping");
        original.mapping.reset();
        HANDLE other = OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str());
        if (!other) {
            if (GetLastError() != ERROR_FILE_NOT_FOUND)
                throw std::runtime_error("Spout recovery cannot verify mapping absence");
            break;
        }
        // A concurrent receiver may briefly hold its own mapping. Keep the
        // list locked and recheck identity; do not wait out an active sender.
        original.mapping.reset(other);
        if (attempt == 3) throw std::runtime_error("Spout recovery mapping still in use");
        Sleep(2);
    }
    const auto last = end - SpoutMaxSenderNameLen;
    if (slot != last) std::memmove(slot, slot + SpoutMaxSenderNameLen, last - slot);
    std::memset(last, 0, SpoutMaxSenderNameLen);
}

static void runInspection(const std::string& name, bool live) {
    auto observed = inspect(name, live);
    if (observed.mapping) {
        const auto& info = observed.info;
        std::cout << "{\"state\":\"present\",\"name\":\"" << name
                  << "\",\"width\":" << info.width << ",\"height\":" << info.height
                  << ",\"dxgiFormat\":" << info.format << "}" << std::endl;
    } else {
        std::cout << "{\"state\":\"absent\",\"name\":\"" << name << "\"}" << std::endl;
    }
    if (!std::cout) throw std::runtime_error("Cannot report inspection");
    if (!live) return;
    char command[16]{};
    std::cin.getline(command, sizeof(command));
    if (std::cin.eof() && !std::cin.gcount()) return;
    if (!std::cin || std::cin.eof() || std::cin.gcount() != 8 || std::strcmp(command, "recover"))
        throw std::runtime_error("Spout recovery invalid command");
    recover(name, observed);
}

// WebGL readPixels returns premultiplied RGBA from the bottom row up.
static void convert(const Pixels& input, Pixels& output, unsigned width, unsigned height) {
    const size_t stride = width * 4;
    for (unsigned y = 0; y < height; ++y) {
        auto src = input.data() + y * stride;
        auto dst = output.data() + (height - 1 - y) * stride;
        std::memcpy(dst, src, stride);
        for (size_t i = 0; i < stride; i += 4) {
            const int alpha = dst[i + 3];
            if (alpha == 255) continue;
            if (!alpha) {
                dst[i] = dst[i + 1] = dst[i + 2] = 0;
                continue;
            }
            for (int c = 0; c < 3; ++c)
                dst[i + c] = static_cast<unsigned char>(
                    std::min(255, (dst[i + c] * 255 + alpha / 2) / alpha));
        }
    }
}

// Lock the SDK list across both the identity check and removal. A separate
// SDK object opens the same recursive named mutex as the sender.
struct SenderListGuard : spoutSenderNames {
    bool lock() { return CreateSenderSet() && m_senderNames.Lock(); }
    void unlock() { m_senderNames.Unlock(); }
};

class CheckedSender : public spoutDX {
    bool ownsMapping() {
        HANDLE shared = nullptr;
        unsigned width = 0, height = 0;
        DWORD format = 0;
        // Spout stores only 32 bits of the legacy DXGI handle in the mapping.
        return GetSenderInfo(m_SenderName, width, height, shared, format) &&
               shared && shared == LongToHandle(HandleToLong(m_dxShareHandle)) &&
               width == m_Width && height == m_Height && format == DXGI_FORMAT_R8G8B8A8_UNORM;
    }
public:
    // Register while the upload lock is held. No model pixels may reach an
    // incremented SDK name if another sender registered after SetSenderName.
    void prepare(const std::string& name, unsigned width, unsigned height) {
        if (!CheckSender(width, height, DXGI_FORMAT_R8G8B8A8_UNORM) ||
            name != GetName() || !listed(*this, name) ||
            GetWidth() != width || GetHeight() != height || !ownsMapping())
            throw std::runtime_error("Spout renamed or failed to register sender");
    }
    bool unregister() {
        if (!m_bSpoutInitialized) return true;
        // Prevent the unchecked SDK destructor from removing a different owner.
        m_bSpoutInitialized = false;
        SenderListGuard list;
        if (!list.lock()) return false;
        const bool removed = ownsMapping() && sendernames.ReleaseSenderName(m_SenderName);
        list.unlock();
        return removed;
    }
    ~CheckedSender() {
        if (!unregister()) std::cerr << "Cannot verify Spout sender release\n";
    }
};

#ifdef RIGGINGLAB_ISOLATED
// No disk I/O or buffer growth on the upload path. Only a successful EOF
// produces a complete trace, and each helper has a different destination.
class FrameTimes {
    static constexpr size_t limit = 131072;
    std::unique_ptr<void, decltype(&CloseHandle)> file{nullptr, CloseHandle};
    std::vector<LONGLONG> ticks;
    LARGE_INTEGER frequency{};
    unsigned long long dropped = 0;
public:
    FrameTimes() {
        const wchar_t* prefix = _wgetenv(L"STAGE_TEST_2D_FRAME_TIMES");
        if (!prefix || !*prefix) return;
        std::wstring path(prefix);
        if (path.size() < 4 || path[1] != ':' || (path[2] != '\\' && path[2] != '/'))
            throw std::runtime_error("Expected an absolute Stage test path");
        path += L"." + std::to_wstring(GetCurrentProcessId()) + L".sender.csv";
        if (!QueryPerformanceFrequency(&frequency)) throw std::runtime_error("No QPC frequency");
        ticks.reserve(limit);
        HANDLE created = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr,
                                     CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (created == INVALID_HANDLE_VALUE) throw std::runtime_error("Cannot create Stage test trace");
        file.reset(created);
    }
    void record() {
        if (!file) return;
        LARGE_INTEGER now{};
        if (ticks.size() == limit || !QueryPerformanceCounter(&now)) ++dropped;
        else ticks.push_back(now.QuadPart);
    }
    void finish() {
        if (!file) return;
        std::string data = "qpcTicks,qpcFrequency,sequence,dropped\n";
        for (size_t i = 0; i < ticks.size(); ++i) {
            data += std::to_string(ticks[i]) + "," + std::to_string(frequency.QuadPart) + "," +
                    std::to_string(i + 1) + "," + std::to_string(dropped) + "\n";
        }
        DWORD written = 0;
        if (!WriteFile(file.get(), data.data(), static_cast<DWORD>(data.size()), &written, nullptr) ||
            written != data.size()) throw std::runtime_error("Cannot write Stage test trace");
    }
};
#endif

// Hold the SDK's recursive mutex past SendImage's Flush, until the GPU
// completes the upload. A receiver can otherwise see two frames at once.
class UploadGuard {
    const std::string& name;
    spoutFrameCount mutex;
    Microsoft::WRL::ComPtr<ID3D11Query> complete;
public:
#ifdef RIGGINGLAB_ISOLATED
    FrameTimes times;
#endif
    explicit UploadGuard(const std::string& name) : name(name) {
        if (!mutex.CreateAccessMutex(name.c_str()))
            throw std::runtime_error("Cannot open Spout upload mutex");
    }
    void send(CheckedSender& sender, const Pixels& data, unsigned width, unsigned height) {
        if (!mutex.CheckAccess()) throw std::runtime_error("Timed out locking upload");
        struct Unlock {
            spoutFrameCount& mutex;
            ~Unlock() { mutex.AllowAccess(); }
        } unlock{mutex};
        if (!sender.IsInitialized()) sender.prepare(name, width, height);
        if (!sender.SendImage(data.data(), width, height))
            throw std::runtime_error("Spout SendImage failed");
        const D3D11_QUERY_DESC desc{D3D11_QUERY_EVENT, 0};
        if (!complete && FAILED(sender.GetDX11Device()->CreateQuery(&desc, &complete)))
            throw std::runtime_error("Cannot create upload completion query");
        auto context = sender.GetDX11Context();
        context->End(complete.Get());
        context->Flush();
        const auto start = GetTickCount64();
        while (true) {
            HRESULT hr = context->GetData(complete.Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if (hr == S_OK) break;
            if (FAILED(hr) || GetTickCount64() - start > 1000)
                throw std::runtime_error("Upload did not complete");
            Sleep(0);
        }
#ifdef RIGGINGLAB_ISOLATED
        times.record();
#endif
    }
};

static void sendFrames(const std::string& name, unsigned width, unsigned height) {
    if (size_t(width) * height > 8294400)
        throw std::runtime_error("Spout frame exceeds pixel limit");
    if (_setmode(_fileno(stdin), _O_BINARY) == -1)
        throw std::runtime_error("Cannot open binary stdin");
    Pixels input(size_t(width) * height * 4), output(input.size());
    CheckedSender sender;
    sender.SetSenderFormat(DXGI_FORMAT_R8G8B8A8_UNORM);
    UploadGuard upload(name);
    bool ready = false;
    for (;;) {
        const size_t n = std::fread(input.data(), 1, input.size(), stdin);
        if (n != input.size()) {
            if (n || std::ferror(stdin)) throw std::runtime_error("Incomplete RGBA frame or stdin error");
            if (!ready) throw std::runtime_error("No complete frame");
            if (!sender.unregister()) throw std::runtime_error("Cannot verify Spout sender release");
#ifdef RIGGINGLAB_ISOLATED
            upload.times.finish();
#endif
            return;
        }
        convert(input, output, width, height);
        if (!ready) {
            if (listed(sender, name)) throw std::runtime_error("Sender name already in use");
            HANDLE existing = OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str());
            if (existing) {
                CloseHandle(existing);
                throw std::runtime_error("Sender name already in use");
            }
            if (GetLastError() != ERROR_FILE_NOT_FOUND ||
                !sender.SetSenderName(name.c_str()) || name != sender.GetName())
                throw std::runtime_error("Sender name already in use");
        }
        upload.send(sender, output, width, height);
        if (!ready) {
            if (name != sender.GetName() || !listed(sender, name) ||
                sender.GetWidth() != width || sender.GetHeight() != height)
                throw std::runtime_error("Spout renamed or failed to register sender");
            std::cout << "{\"name\":\"" << sender.GetName() << "\",\"width\":" << sender.GetWidth()
                      << ",\"height\":" << sender.GetHeight() << "}" << std::endl;
            if (!std::cout) throw std::runtime_error("Cannot report readiness");
            ready = true;
        }
    }
}

int main(int argc, char** argv) try {
    if (argc == 3 && (!std::strcmp(argv[1], "inspect") || !std::strcmp(argv[1], "inspect-live"))) {
        validateName(argv[2]);
        runInspection(argv[2], !std::strcmp(argv[1], "inspect-live"));
        return 0;
    }
    if (argc != 5 || std::strcmp(argv[1], "send") != 0)
        throw std::runtime_error("Expected send NAME WIDTH HEIGHT or inspect NAME");
    validateName(argv[2]);
    sendFrames(argv[2], dimension(argv[3]), dimension(argv[4]));
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
