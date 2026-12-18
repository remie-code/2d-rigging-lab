#include <SpoutDX.h>
#include <wrl/client.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <charconv>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
using Pixels = std::vector<unsigned char>;

static unsigned positive(const std::string& s, unsigned limit) {
    unsigned value = 0;
    const auto end = s.data() + s.size();
    auto result = std::from_chars(s.data(), end, value);
    if (result.ec != std::errc{} || result.ptr != end || !value || value > limit)
        throw std::runtime_error("Invalid size or timeout");
    return value;
}

static void report(const std::string& name, unsigned width, unsigned height,
                   DXGI_FORMAT format, long frame) {
    std::cout << "{\"name\":\"" << name << "\",\"width\":" << width
              << ",\"height\":" << height << ",\"dxgiFormat\":" << format
              << ",\"frame\":" << frame << "}" << std::endl;
}

#ifdef SPOUT_WAIT_FOR_UPLOAD
// SendImage flushes GPU commands, then unlocks the shared texture. Take the
// same recursive Windows mutex around it until the GPU confirms completion.
class UploadGuard {
    spoutFrameCount mutex;
    ComPtr<ID3D11Query> complete;
public:
    explicit UploadGuard(const std::string& name) {
        if (!mutex.CreateAccessMutex(name.c_str()))
            throw std::runtime_error("Cannot open Spout upload mutex");
    }
    void send(spoutDX& sender, const Pixels& data, unsigned width, unsigned height) {
        if (!mutex.CheckAccess()) throw std::runtime_error("Timed out locking upload");
        struct Unlock {
            spoutFrameCount& mutex;
            ~Unlock() { mutex.AllowAccess(); }
        } unlock{mutex};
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
    }
};
#endif

static void sendFrames(const std::string& name, unsigned width, unsigned height) {
    if (_setmode(_fileno(stdin), _O_BINARY) == -1)
        throw std::runtime_error("Cannot open binary stdin");
    spoutDX sender;
    constexpr auto format = DXGI_FORMAT_R8G8B8A8_UNORM;
    sender.SetSenderFormat(format);
#ifdef SPOUT_WAIT_FOR_UPLOAD
    UploadGuard upload(name);
#endif
    Pixels data(size_t(width) * height * 4);
    long submitted = 0;
    for (;;) {
        const size_t n = std::fread(data.data(), 1, data.size(), stdin);
        if (n != data.size()) {
            if (n || std::ferror(stdin))
                throw std::runtime_error("Incomplete RGBA frame or stdin error");
            break;
        }

        char previous[256]{};
        if (!submitted) {
            if (!sender.SetSenderName(name.c_str()) || name != sender.GetName())
                throw std::runtime_error("Sender name already in use");
            sender.GetActiveSender(previous);
        }
#ifdef SPOUT_WAIT_FOR_UPLOAD
        upload.send(sender, data, width, height);
#else
        if (!sender.SendImage(data.data(), width, height))
            throw std::runtime_error("Spout SendImage failed");
#endif
        if (!submitted) {
            // Spout makes each newly registered sender active. Restore the prior
            // selection only while this probe is still active.
            char current[256]{};
            if (previous[0] && sender.GetActiveSender(current)
                    && std::strcmp(current, sender.GetName()) == 0
                    && !sender.SetActiveSender(previous))
                throw std::runtime_error("Cannot restore prior Spout sender");
            if (name != sender.GetName())
                throw std::runtime_error("Spout renamed sender during registration");
            report(name, width, height, format, sender.GetFrame());
        }
        ++submitted;
    }
    if (!submitted) throw std::runtime_error("No complete frame");
    std::cout << "{\"submitted\":" << submitted << ",\"frame\":" << sender.GetFrame()
              << "}" << std::endl;
}

// Copy the connected receiver texture directly. ReceiveImage uses buffered
// staging textures and could return pixels from a preceding frame.
static void saveFrame(spoutDX& receiver, const std::string& name, const char* path) {
    auto texture = receiver.GetSenderTexture();
    if (!texture) throw std::runtime_error("No Spout texture");
    D3D11_TEXTURE2D_DESC desc{};
    texture->GetDesc(&desc);
    const bool bgra = desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM
                   || desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM_SRGB
                   || desc.Format == DXGI_FORMAT_B8G8R8A8_TYPELESS;
    if (!bgra && desc.Format != DXGI_FORMAT_R8G8B8A8_UNORM
              && desc.Format != DXGI_FORMAT_R8G8B8A8_UNORM_SRGB
              && desc.Format != DXGI_FORMAT_R8G8B8A8_TYPELESS)
        throw std::runtime_error("Expected RGBA8 or BGRA8, DXGI format = " + std::to_string(desc.Format));
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = desc.MiscFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    ComPtr<ID3D11Texture2D> staging;
    if (FAILED(receiver.GetDX11Device()->CreateTexture2D(&desc, nullptr, &staging)))
        throw std::runtime_error("Cannot allocate staging texture");
    auto context = receiver.GetDX11Context();
    context->CopyResource(staging.Get(), texture);
    const size_t stride = size_t(desc.Width) * 4;
    Pixels data(stride * desc.Height);
    D3D11_MAPPED_SUBRESOURCE mapped{};
    if (FAILED(context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped)))
        throw std::runtime_error("Cannot read staging texture");
    for (unsigned y = 0; y < desc.Height; ++y)
        std::memcpy(data.data() + stride * y,
                    static_cast<unsigned char*>(mapped.pData) + size_t(mapped.RowPitch) * y, stride);
    context->Unmap(staging.Get(), 0);
    if (bgra)
        for (size_t i = 0; i < data.size(); i += 4) std::swap(data[i], data[i + 2]);
    std::ofstream output(path, std::ios::binary);
    output.write(reinterpret_cast<const char*>(data.data()), data.size());
    output.close();
    if (!output) throw std::runtime_error("Cannot write output RGBA");
    report(name, desc.Width, desc.Height, desc.Format, receiver.GetSenderFrame());
}

static void receiveFrame(const std::string& name, const char* path, unsigned timeout) {
    spoutDX receiver;
    receiver.SetReceiverName(name.c_str());
    const auto start = GetTickCount64();
    HANDLE handle = nullptr;
    ULONGLONG connectedAt = 0;
    long first = 0;
    while (GetTickCount64() - start < timeout) {
        if (receiver.ReceiveTexture()) {
            if (name != receiver.GetSenderName())
                throw std::runtime_error("Unexpected Spout sender");
            if (receiver.GetSenderHandle() != handle) {
                handle = receiver.GetSenderHandle();
                connectedAt = GetTickCount64();
                first = receiver.GetSenderFrame();
            } else if (receiver.IsFrameNew()) {
                // A positive counter must advance after connection. Some senders
                // never count frames. Allow time for their first texture update
                // and report frame=0 so this case is identifiable.
                const long frame = receiver.GetSenderFrame();
                if (frame > first || (!first && !frame && GetTickCount64() - connectedAt >= 100)) {
                    saveFrame(receiver, name, path);
                    return;
                }
            }
        } else {
            handle = nullptr;
        }
        Sleep(5);
    }
    throw std::runtime_error("Timed out waiting for a new frame from " + name);
}

int main(int argc, char** argv) try {
    if (argc != 5)
        throw std::runtime_error("probe send NAME WIDTH HEIGHT | probe receive NAME OUTPUT.rgba TIMEOUT_MS");
    const std::string mode = argv[1], name = argv[2];
    if (name.size() > 128 || name.find_first_not_of(' ') == std::string::npos
        || name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_. -")
           != std::string::npos)
        throw std::runtime_error("Invalid sender name");
    if (mode == "send") {
        constexpr unsigned maxSize = D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION;
        sendFrames(name, positive(argv[3], maxSize), positive(argv[4], maxSize));
    } else if (mode == "receive") {
        receiveFrame(name, argv[3], positive(argv[4], MAXDWORD));
    } else {
        throw std::runtime_error("Unknown mode");
    }
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
