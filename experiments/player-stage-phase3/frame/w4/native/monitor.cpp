#include <SpoutDX.h>
#include <wrl/client.h>
#include <array>
#include <charconv>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <memory>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <vector>

using Microsoft::WRL::ComPtr;
using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;
using Sample = std::array<unsigned char, 16 * 24 * 4>;
using Pixels = std::vector<unsigned char>;
using Tick = long long;

static Tick ticks() {
    LARGE_INTEGER now{};
    QueryPerformanceCounter(&now);
    return now.QuadPart;
}

static unsigned number(const char* arg) {
    unsigned n = 0;
    const char* end = arg + strlen(arg);
    const auto parsed = std::from_chars(arg, end, n);
    if (parsed.ec != std::errc{} || parsed.ptr != end || !n || n > 4096)
        throw std::runtime_error("Invalid dimension");
    return n;
}

static std::string hex(const Sample& sample) {
    constexpr char digits[] = "0123456789abcdef";
    std::string text;
    text.reserve(sample.size() * 2);
    for (auto b : sample) {
        text += digits[b >> 4];
        text += digits[b & 15];
    }
    return text;
}

static unsigned center(unsigned i, unsigned total, unsigned n) {
    return (2 * i + 1) * total / (2 * n);
}

static Sample extract(const unsigned char* rows, unsigned pitch, unsigned width) {
    Sample sample{};
    for (unsigned y = 0; y < 24; ++y)
        for (unsigned x = 0; x < 16; ++x)
            memcpy(sample.data() + (y * 16 + x) * 4, rows + y * pitch + center(x, width, 16) * 4, 4);
    return sample;
}

// Use the SDK's own named mutex. WAIT_ABANDONED still transfers ownership.
struct Access {
    HANDLE mutex;
    DWORD state;
    Tick acquired;
    explicit Access(HANDLE handle) : mutex(handle), state(WaitForSingleObject(handle, 67)), acquired(ticks()) {
        if (state == WAIT_FAILED) throw std::runtime_error("Texture lock failed");
    }
    ~Access() {
        if (state == WAIT_OBJECT_0 || state == WAIT_ABANDONED) ReleaseMutex(mutex);
    }
};

class Monitor {
    const std::string name;
    const unsigned width, height;
    const Tick origin = ticks();
    Tick frequency = 0, lastSeen = 0, lastReport = 0;
    spoutDX sdk;
    ComPtr<ID3D11Texture2D> source, strip, full;
    Handle mutex{nullptr, CloseHandle};
    HANDLE shared = nullptr;
    unsigned connection = 0, changes = 0, files = 0;
    bool absent = false, haveSample = false;
    Sample prior{};
    std::ofstream polls{"polls.csv"};
    std::string commands, capture, expectAbsent;

    double ms(Tick t) const { return (t - origin) * 1000.0 / frequency; }

    void emit(const char* type, Tick now, const std::string& label = "", const std::string& more = "") {
        FILETIME ft{};
        GetSystemTimePreciseAsFileTime(&ft);
        const auto utc = ((static_cast<Tick>(ft.dwHighDateTime) << 32) + ft.dwLowDateTime
                          - 116444736000000000LL) / 10000.0 - (ticks() - now) * 1000.0 / frequency;
        std::cout << "{\"type\":\"" << type << "\",\"name\":\"" << name
                  << "\",\"width\":" << width << ",\"height\":" << height
                  << ",\"connection\":" << connection << ",\"qpcTicks\":" << now
                  << ",\"qpcFrequency\":" << frequency << ",\"elapsedMs\":" << std::fixed
                  << std::setprecision(3) << ms(now) << ",\"utcMs\":" << utc;
        if (!label.empty()) std::cout << ",\"label\":\"" << label << "\"";
        std::cout << more << "}" << std::endl;
        if (!std::cout) throw std::runtime_error("Cannot report observation");
    }

    void disconnect() {
        shared = nullptr;
        mutex.reset();
        source.Reset();
        sdk.frame.CleanupFrameCount();
        sdk.GetDX11Context()->Flush();
        prior = {};
        haveSample = false;
        changes = 0;
    }

    bool connect(HANDLE handle) {
        if (shared) disconnect();
        ComPtr<ID3D11Texture2D> texture;
        if (!sdk.spoutdx.OpenDX11shareHandle(sdk.GetDX11Device(), &texture, handle)) return false;
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        if (desc.Width != width || desc.Height != height || desc.Format != DXGI_FORMAT_R8G8B8A8_UNORM ||
            desc.ArraySize != 1 || desc.MipLevels != 1 || desc.SampleDesc.Count != 1)
            throw std::runtime_error("Unexpected texture descriptor");
        mutex.reset(OpenMutexA(SYNCHRONIZE | MUTEX_MODIFY_STATE, FALSE, (name + "_SpoutAccessMutex").c_str()));
        if (!mutex) return false;
        sdk.frame.EnableFrameCount(name.c_str());
        shared = handle;
        source = texture;
        ++connection;
        absent = false;
        return true;
    }

    HANDLE lookup() {
        HANDLE handle = nullptr;
        DWORD format = 0;
        unsigned w = 0, h = 0;
        if (!sdk.GetSenderInfo(name.c_str(), w, h, handle, format)) return nullptr;
        if (handle && (w != width || h != height || format != DXGI_FORMAT_R8G8B8A8_UNORM))
            throw std::runtime_error("Unexpected Spout name mapping");
        return handle;
    }

    // Copy just 24 single rows on ordinary polls. Blocking Map completes the GPU
    // read before releasing the sender's mutex. Never do file I/O under this lock.
    Sample sampleRows() {
        auto ctx = sdk.GetDX11Context();
        for (unsigned i = 0; i < 24; ++i) {
            const unsigned y = center(i, height, 24);
            D3D11_BOX box{0, y, 0, width, y + 1, 1};
            ctx->CopySubresourceRegion(strip.Get(), 0, 0, i, 0, source.Get(), 0, &box);
        }
        D3D11_MAPPED_SUBRESOURCE rows{};
        if (FAILED(ctx->Map(strip.Get(), 0, D3D11_MAP_READ, 0, &rows)))
            throw std::runtime_error("Cannot map sample");
        const auto data = extract(static_cast<unsigned char*>(rows.pData), rows.RowPitch, width);
        ctx->Unmap(strip.Get(), 0);
        return data;
    }

    Pixels image() {
        Pixels data(size_t(width) * height * 4);
        auto ctx = sdk.GetDX11Context();
        ctx->CopyResource(full.Get(), source.Get());
        D3D11_MAPPED_SUBRESOURCE rows{};
        if (FAILED(ctx->Map(full.Get(), 0, D3D11_MAP_READ, 0, &rows)))
            throw std::runtime_error("Cannot map snapshot");
        for (unsigned y = 0; y < height; ++y)
            memcpy(data.data() + y * width * 4,
                   static_cast<unsigned char*>(rows.pData) + y * rows.RowPitch, width * 4);
        ctx->Unmap(full.Get(), 0);
        return data;
    }

public:
    Monitor(std::string n, unsigned w, unsigned h) : name(n), width(w), height(h) {
        LARGE_INTEGER f{};
        QueryPerformanceFrequency(&f);
        frequency = f.QuadPart;
        if (!sdk.OpenDirectX11()) throw std::runtime_error("Cannot open Direct3D 11");
        D3D11_TEXTURE2D_DESC desc{};
        desc.MipLevels = desc.ArraySize = desc.SampleDesc.Count = 1;
        desc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        desc.Width = width;
        desc.Height = 24;
        if (FAILED(sdk.GetDX11Device()->CreateTexture2D(&desc, nullptr, &strip)))
            throw std::runtime_error("Cannot allocate sample");
        desc.Height = height;
        if (FAILED(sdk.GetDX11Device()->CreateTexture2D(&desc, nullptr, &full)))
            throw std::runtime_error("Cannot allocate snapshot");
        polls.exceptions(std::ios::badbit | std::ios::failbit);
        polls << "qpcTicks,qpcFrequency,connection,frame\n";
        emit("ready", ticks());
    }

    bool control() {
        HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
        DWORD available = 0, count = 0;
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) return false;
        if (!available) return true;
        char buf[1024];
        if (!ReadFile(input, buf, std::min<DWORD>(available, sizeof buf), &count, nullptr)) return false;
        commands.append(buf, count);
        size_t end;
        while ((end = commands.find('\n')) != std::string::npos) {
            const std::string line = commands.substr(0, end);
            commands.erase(0, end + 1);
            if (line == "stop") return false;
            const auto pos = line.find(' ');
            const auto label = line.substr(pos + 1);
            if (pos == std::string::npos || !std::regex_match(label, std::regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")))
                throw std::runtime_error("Invalid control label");
            const auto cmd = line.substr(0, pos);
            if (cmd == "mark") emit("mark", ticks(), label);
            else if (cmd == "capture" && capture.empty()) capture = label;
            else if (cmd == "absent" && expectAbsent.empty()) expectAbsent = label;
            else throw std::runtime_error("Unexpected monitor request");
        }
        if (commands.size() > 128) throw std::runtime_error("Control line too long");
        return true;
    }

    void poll() {
        const auto next = lookup();
        if (!next) {
            // A busy/inaccessible map isn't proof of absence.
            Handle mapping(OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str()), CloseHandle);
            if (mapping || GetLastError() != ERROR_FILE_NOT_FOUND) return;
            if (shared) disconnect();
            if (!absent || !expectAbsent.empty()) {
                absent = true;
                emit("absent", ticks(), expectAbsent, lastSeen ? ",\"lastSeenMs\":" + std::to_string(ms(lastSeen)) : "");
                expectAbsent.clear();
            }
            return;
        }
        if (shared != next && !connect(next)) return;
        Sample sample{};
        Pixels data;
        long frame = 0;
        bool changed;
        {
            Access lock(mutex.get());
            if (lock.state != WAIT_OBJECT_0 || lookup() != shared) return;
            lastSeen = lock.acquired;
            sdk.frame.GetNewFrame();
            frame = sdk.frame.GetSenderFrame();
            sample = sampleRows();
            changed = !haveSample || sample != prior;
            if (changed) ++changes;
            if (!capture.empty() || (changed && changes <= 3)) data = image();
        }
        polls << lastSeen << ',' << frequency << ',' << connection << ',' << frame << '\n';
        if (!changed && capture.empty() && lastSeen - lastReport < frequency / 10) return;
        std::ostringstream more;
        more << ",\"dxgiFormat\":28,\"frame\":" << frame
             << ",\"changed\":" << (changed ? "true" : "false")
             << ",\"zero\":" << (sample == Sample{} ? "true" : "false")
             << ",\"sample\":\"" << hex(sample) << "\"";
        if (!data.empty()) {
            const auto file = "image-" + std::to_string(++files) + ".rgba";
            std::ofstream output(file, std::ios::binary);
            output.write(reinterpret_cast<const char*>(data.data()), data.size());
            output.close();
            if (!output) throw std::runtime_error("Cannot save snapshot");
            more << ",\"file\":\"" << file << "\"";
        }
        emit("frame", lastSeen, capture, more.str());
        lastReport = lastSeen;
        capture.clear();
        prior = sample;
        haveSample = true;
    }

    void finish() {
        disconnect();
        polls.close();
        emit("stopped", ticks());
    }
};

static void testRows() {
    for (const unsigned w : {1u, 17u, 1080u}) {
        const unsigned pitch = w * 4 + 44;
        Pixels bytes(pitch * 24);
        for (unsigned y = 0; y < 24; ++y)
            for (unsigned x = 0; x < w; ++x)
                bytes[y * pitch + x * 4] = static_cast<unsigned char>(x + y);
        Sample data = extract(bytes.data(), pitch, w);
        for (unsigned i = 0; i < 384; ++i)
            if (data[i * 4] != static_cast<unsigned char>(unsigned((i % 16 + 0.5) * w / 16) + i / 16))
                throw std::runtime_error("Unexpected sample");
    }
}

int main(int argc, char** argv) try {
    if (argc == 2 && !strcmp(argv[1], "--test-rows")) { testRows(); return 0; }
    if (argc != 4 || !std::regex_match(argv[1], std::regex(
            "RiggingLab-Stage-test-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")))
        throw std::runtime_error("Expected dedicated Stage UUID, width and height");
    const unsigned width = number(argv[2]), height = number(argv[3]);
    if (width * height > 8294400) throw std::runtime_error("Excessive pixel count");
    Monitor monitor(argv[1], width, height);
    Handle timer(CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                TIMER_MODIFY_STATE | SYNCHRONIZE), CloseHandle);
    LARGE_INTEGER interval{};
    interval.QuadPart = -30000;
    while (monitor.control()) {
        monitor.poll();
        if (timer && SetWaitableTimer(timer.get(), &interval, 0, nullptr, nullptr, FALSE))
            WaitForSingleObject(timer.get(), 100);
        else Sleep(3);
    }
    monitor.finish();
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
