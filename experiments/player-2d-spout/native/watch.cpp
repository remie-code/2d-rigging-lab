#include <SpoutDX.h>
#include <wrl/client.h>
#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cstring>
#include <iomanip>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>

using Microsoft::WRL::ComPtr;
using Clock = std::chrono::steady_clock;
using Markers = std::array<unsigned char, 64>;

static std::string hex(const unsigned char* data) {
    constexpr char digits[] = "0123456789abcdef";
    std::string out;
    out.reserve(64);
    for (unsigned i = 0; i < 32; ++i) {
        out += digits[data[i] >> 4];
        out += digits[data[i] & 15];
    }
    return out;
}

// GetSenderInfo opens only the requested sender's named memory. Read through
// Spout's shared handle and texture lock without copying the entire frame.
class Watch {
    spoutDX sdk;
    ComPtr<ID3D11Texture2D> source, staging;
    D3D11_TEXTURE2D_DESC desc{};
    HANDLE handle = nullptr;
    bool bgra = false;
    unsigned connection = 0;
    Markers last{};
    bool haveLast = false;

    bool connect(const std::string& name, HANDLE next) {
        handle = nullptr;
        haveLast = false;
        staging.Reset();
        source.Reset();
        sdk.frame.CloseAccessMutex();
        if (!next || !sdk.spoutdx.OpenDX11shareHandle(sdk.GetDX11Device(), &source, next))
            return false;
        source->GetDesc(&desc);
        bgra = desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM
            || desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM_SRGB
            || desc.Format == DXGI_FORMAT_B8G8R8A8_TYPELESS;
        if ((!bgra && desc.Format != DXGI_FORMAT_R8G8B8A8_UNORM
                   && desc.Format != DXGI_FORMAT_R8G8B8A8_UNORM_SRGB
                   && desc.Format != DXGI_FORMAT_R8G8B8A8_TYPELESS)
                || desc.Width * desc.Height < 8 || desc.SampleDesc.Count != 1)
            throw std::runtime_error("Expected a single-sample RGBA8/BGRA8 texture of at least 8 pixels");

        D3D11_TEXTURE2D_DESC target{};
        target.Width = 16;
        target.Height = target.MipLevels = target.ArraySize = target.SampleDesc.Count = 1;
        target.Format = desc.Format;
        target.Usage = D3D11_USAGE_STAGING;
        target.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        if (FAILED(sdk.GetDX11Device()->CreateTexture2D(&target, nullptr, &staging))
                || !sdk.frame.CreateAccessMutex(name.c_str()))
            throw std::runtime_error("Cannot create staging texture or Spout mutex");
        handle = next;
        ++connection;
        return true;
    }

    void copyEight(unsigned start, unsigned dest) {
        for (unsigned i = 0; i < 8;) {
            const unsigned x = (start + i) % desc.Width;
            const unsigned y = (start + i) / desc.Width;
            const unsigned count = std::min(8u - i, desc.Width - x);
            const D3D11_BOX box{x, y, 0, x + count, y + 1, 1};
            sdk.GetDX11Context()->CopySubresourceRegion(staging.Get(), 0, dest + i, 0, 0,
                                                       source.Get(), 0, &box);
            i += count;
        }
    }

public:
    Watch() {
        if (!sdk.OpenDirectX11()) throw std::runtime_error("Cannot open Direct3D 11");
    }

    void poll(const std::string& name, unsigned long long index, Clock::time_point start) {
        HANDLE next = nullptr;
        unsigned width = 0, height = 0;
        DWORD format = 0;
        if (!sdk.GetSenderInfo(name.c_str(), width, height, next, format)) next = nullptr;
        if (next != handle && !connect(name, next)) return;
        if (!handle || !sdk.frame.CheckTextureAccess(source.Get())) return;

        auto context = sdk.GetDX11Context();
        copyEight(0, 0);
        copyEight(desc.Width * desc.Height - 8, 8);
        context->Flush();
        sdk.frame.AllowTextureAccess(source.Get());

        D3D11_MAPPED_SUBRESOURCE mapped{};
        if (FAILED(context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped)))
            throw std::runtime_error("Cannot read markers");
        Markers data;
        std::memcpy(data.data(), mapped.pData, data.size());
        context->Unmap(staging.Get(), 0);
        const auto elapsed = std::chrono::duration<double, std::milli>(Clock::now() - start);
        if (haveLast && data == last) return;
        last = data;
        haveLast = true;
        if (bgra)
            for (size_t i = 0; i < data.size(); i += 4) std::swap(data[i], data[i + 2]);
        std::cout << "{\"name\":\"" << name << "\",\"width\":" << desc.Width
                  << ",\"height\":" << desc.Height << ",\"dxgiFormat\":" << desc.Format
                  << ",\"connection\":" << connection << ",\"poll\":" << index
                  << ",\"elapsedMs\":" << std::fixed << std::setprecision(3) << elapsed.count()
                  << ",\"zero\":" << (data == Markers{} ? "true" : "false")
                  << ",\"head\":\"" << hex(data.data())
                  << "\",\"tail\":\"" << hex(data.data() + 32) << "\"}" << std::endl;
    }
};

int main(int argc, char** argv) try {
    if (argc != 3) throw std::runtime_error("watch NAME TIMEOUT_MS");
    const std::string name = argv[1], timeout = argv[2];
    if (name.size() > 128 || name.find_first_not_of(' ') == std::string::npos
        || name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_. -")
           != std::string::npos)
        throw std::runtime_error("Invalid sender name");
    unsigned ms = 0;
    const auto end = timeout.data() + timeout.size();
    const auto result = std::from_chars(timeout.data(), end, ms);
    if (result.ec != std::errc{} || result.ptr != end || !ms)
        throw std::runtime_error("Invalid timeout");

    // Avoid changing the system timer resolution. Only this process waits.
    std::unique_ptr<void, decltype(&CloseHandle)> timer(
        CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                               TIMER_MODIFY_STATE | SYNCHRONIZE), CloseHandle);
    LARGE_INTEGER interval{};
    interval.QuadPart = -30000; // relative 3 ms in 100 ns units
    const auto start = Clock::now();
    const auto until = start + std::chrono::milliseconds(ms);
    Watch watch;
    for (unsigned long long i = 1; Clock::now() < until; ++i) {
        watch.poll(name, i, start);
        if (timer && SetWaitableTimer(timer.get(), &interval, 0, nullptr, nullptr, FALSE))
            WaitForSingleObject(timer.get(), 100);
        else
            Sleep(3);
    }
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
