// Read one production sender. No Spout SDK, registry access, registration,
// active sender selection, frame counter or shared-memory creation.
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <wrl/client.h>
#include <array>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;
using Pixels = std::vector<unsigned char>;
using Tick = long long;
constexpr unsigned width = 1080, height = 1280, pitch = width * 4, strips = 24;
constexpr auto format = DXGI_FORMAT_R8G8B8A8_UNORM;
static const std::string name = "RiggingLab-Stage-tracking-default";
static void require(bool ok) { if (!ok) throw std::runtime_error("Receiver check failed"); }
static Tick ticks() {
    LARGE_INTEGER n{};
    require(QueryPerformanceCounter(&n));
    return n.QuadPart;
}

struct Lock {
    Handle handle;
    DWORD result;
    explicit Lock(const char* suffix, DWORD timeout)
        : handle(OpenMutexA(SYNCHRONIZE | MUTEX_MODIFY_STATE, FALSE, (name + suffix).c_str()), CloseHandle),
          result(handle ? WaitForSingleObject(handle.get(), timeout) : WAIT_FAILED) {}
    ~Lock() {
        if (result == WAIT_OBJECT_0 || result == WAIT_ABANDONED) ReleaseMutex(handle.get());
    }
};

// Spout 2.007.017 SharedTextureInfo starts with four uint32 fields. Never
// copy the description (it may identify the sender executable's location).
struct Info { uint32_t shared, w, h, dxgi; };
static_assert(sizeof(Info) == 16);
static bool valid(Info info) {
    return info.shared && info.w == width && info.h == height && info.dxgi == format;
}
enum class State { absent, busy, blank, visible };
static State lookup(Info& info) {
    Lock guard("_mutex", 0);
    Handle map(OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str()), CloseHandle);
    if (!map) {
        require(GetLastError() == ERROR_FILE_NOT_FOUND);
        return State::absent;
    }
    if (guard.result != WAIT_OBJECT_0) return State::busy;
    const void* view = MapViewOfFile(map.get(), FILE_MAP_READ, 0, 0, sizeof info);
    require(view != nullptr);
    std::memcpy(&info, view, sizeof info);
    require(UnmapViewOfFile(view));
    if (!info.shared) return State::busy;
    require(valid(info));
    return State::visible;
}

static bool copyRows(const unsigned char* raw, unsigned stride, unsigned rows, Pixels* output) {
    require(stride >= pitch);
    bool visible = false;
    for (unsigned i = 0; i < rows; ++i) {
        const auto row = raw + size_t(i) * stride;
        if (output) std::memcpy(output->data() + size_t(i) * pitch, row, pitch);
        for (unsigned x = 3; !visible && x < pitch; x += 4) visible = row[x] != 0;
    }
    return visible;
}

class Reader {
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    ComPtr<ID3D11Texture2D> source, sample, full;
    uint32_t current = 0;

    void allocate(ComPtr<ID3D11Texture2D>& target, unsigned rows) {
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = width;
        desc.Height = rows;
        desc.MipLevels = desc.ArraySize = desc.SampleDesc.Count = 1;
        desc.Format = format;
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        require(SUCCEEDED(device->CreateTexture2D(&desc, nullptr, &target)));
    }

    void release() {
        current = 0;
        source.Reset();
        context->Flush();
    }

public:
    unsigned connection = 0;
    Reader() {
        require(SUCCEEDED(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0,
            D3D11_SDK_VERSION, &device, nullptr, &context)));
        allocate(sample, strips);
        allocate(full, height);
    }

    State poll(Pixels* data, Tick& tick) {
        Info info{};
        auto state = lookup(info);
        tick = ticks();
        if (state != State::visible) {
            if (state == State::absent && current) release();
            return state;
        }
        if (current && current != info.shared) release();
        Lock access("_SpoutAccessMutex", 8);
        if (access.result != WAIT_OBJECT_0) return State::busy;
        Info underLock{};
        if (lookup(underLock) != State::visible || underLock.shared != info.shared) return State::busy;
        tick = ticks();
        if (!current) {
            HANDLE resource = LongToHandle(static_cast<LONG>(info.shared));
            if (FAILED(device->OpenSharedResource(resource, IID_PPV_ARGS(&source)))) return State::busy;
            D3D11_TEXTURE2D_DESC desc{};
            source->GetDesc(&desc);
            require(desc.Width == width && desc.Height == height && desc.Format == format &&
                desc.ArraySize == 1 && desc.MipLevels == 1 && desc.SampleDesc.Count == 1);
            current = info.shared;
            ++connection;
        }
        auto staging = data ? full.Get() : sample.Get();
        if (data) context->CopyResource(staging, source.Get());
        else for (unsigned i = 0; i < strips; ++i) {
            const unsigned row = (2 * i + 1) * height / (2 * strips);
            D3D11_BOX box{0, row, 0, width, row + 1, 1};
            context->CopySubresourceRegion(staging, 0, 0, i, 0, source.Get(), 0, &box);
        }
        D3D11_MAPPED_SUBRESOURCE mapped{};
        require(SUCCEEDED(context->Map(staging, 0, D3D11_MAP_READ, 0, &mapped)));
        const bool visible = copyRows(static_cast<unsigned char*>(mapped.pData), mapped.RowPitch,
            data ? height : strips, data);
        context->Unmap(staging, 0);
        return visible ? State::visible : State::blank;
    }
};

static void selfTest() {
    require(valid({1, width, height, format}) && !valid({0, width, height, format}) &&
        !valid({1, height, width, format}) && !valid({1, width, height, 87}));
    constexpr unsigned stride = pitch + 32;
    Pixels input(stride * 2, 0), output(pitch * 2);
    input[pitch + 3] = 255;
    require(!copyRows(input.data(), stride, 2, &output));
    input[0] = 230;
    input[3] = 57;
    input[stride + 2] = 117;
    input[stride + pitch - 1] = 255;
    require(copyRows(input.data(), stride, 2, &output) && output[0] == 230 &&
        output[3] == 57 && output[pitch + 2] == 117 && output.back() == 255);
}

int main(int argc, char** argv) try {
    if (argc == 2 && !strcmp(argv[1], "--test")) { selfTest(); return 0; }
    require(argc == 2 && !strcmp(argv[1], "--watch"));
    Reader reader;
    LARGE_INTEGER hz{};
    require(QueryPerformanceFrequency(&hz));
    std::cout << "{\"ready\":" << hz.QuadPart << "}" << std::endl;
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    std::string commands;
    bool capture = false;
    Pixels data(size_t(pitch) * height);
    unsigned snapshots = 0;
    const auto limit = GetTickCount64() + 30 * 60 * 1000;
    while (GetTickCount64() < limit) {
        DWORD available = 0;
        if (!PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) return 1;
        if (available) {
            DWORD count = 0;
            char buf[128];
            require(ReadFile(input, buf, available > sizeof buf ? sizeof buf : available, &count, nullptr) && count);
            commands.append(buf, count);
            size_t end;
            while ((end = commands.find('\n')) != std::string::npos) {
                const auto line = commands.substr(0, end);
                commands.erase(0, end + 1);
                if (line == "quit") return 0;
                require(line == "capture" && !capture);
                capture = true;
            }
            require(commands.size() <= 16);
        }
        Tick tick{};
        auto state = reader.poll(capture ? &data : nullptr, tick);
        unsigned file = 0;
        if (capture && state == State::visible) {
            file = ++snapshots;
            auto path = "raw-" + std::to_string(file) + ".rgba";
            Handle output(CreateFileA(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                FILE_ATTRIBUTE_NORMAL, nullptr), CloseHandle);
            require(output.get() != INVALID_HANDLE_VALUE);
            DWORD written = 0;
            require(WriteFile(output.get(), data.data(), static_cast<DWORD>(data.size()), &written, nullptr)
                && written == data.size());
            capture = false;
        }
        std::cout << "{\"tick\":" << tick << ",\"connection\":" << reader.connection
            << ",\"state\":" << static_cast<unsigned>(state) << ",\"file\":" << file << "}" << std::endl;
        require(std::cout.good());
        Sleep(8);
    }
    return 1;
} catch (...) {
    std::cerr << "Read-only capture failed\n";
    return 1;
}
