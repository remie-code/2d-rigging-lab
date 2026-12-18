#include <SpoutDX.h>
#include <wrl/client.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <charconv>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

using Pixels = std::vector<unsigned char>;

static unsigned dimension(const std::string& text) {
    unsigned value = 0;
    auto end = text.data() + text.size();
    auto result = std::from_chars(text.data(), end, value);
    if (result.ec != std::errc{} || result.ptr != end || !value ||
        value > D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION)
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
    if (name.find("RiggingLab-Stage-test-") != 0)
        throw std::runtime_error("Expected isolated test sender");
#endif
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

// Hold the SDK's recursive mutex past SendImage's Flush, until the GPU
// completes the upload. A receiver can otherwise see two frames at once.
class UploadGuard {
    spoutFrameCount mutex;
    Microsoft::WRL::ComPtr<ID3D11Query> complete;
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

static void sendFrames(const std::string& name, unsigned width, unsigned height) {
    if (_setmode(_fileno(stdin), _O_BINARY) == -1)
        throw std::runtime_error("Cannot open binary stdin");
    Pixels input(size_t(width) * height * 4), output(input.size());
    spoutDX sender;
    sender.SetSenderFormat(DXGI_FORMAT_R8G8B8A8_UNORM);
    UploadGuard upload(name);
    bool ready = false;
    for (;;) {
        const size_t n = std::fread(input.data(), 1, input.size(), stdin);
        if (n != input.size()) {
            if (n || std::ferror(stdin)) throw std::runtime_error("Incomplete RGBA frame or stdin error");
            if (!ready) throw std::runtime_error("No complete frame");
            return; // spoutDX releases the registration and device on all exits.
        }
        convert(input, output, width, height);
        char previous[256]{};
        if (!ready) {
            // A dead helper may have left a stale entry in a still-open list.
            // SetSenderName would increment the name before cleaning the list.
            sender.sendernames.CleanSenders();
            if (!sender.SetSenderName(name.c_str()) || name != sender.GetName())
                throw std::runtime_error("Sender name already in use");
            sender.GetActiveSender(previous);
        }
        upload.send(sender, output, width, height);
        if (!ready) {
            char current[256]{};
            if (previous[0] && sender.GetActiveSender(current) &&
                std::strcmp(current, sender.GetName()) == 0 &&
                sender.sendernames.FindSenderName(previous) && !sender.SetActiveSender(previous))
                throw std::runtime_error("Cannot restore prior Spout sender");
            if (name != sender.GetName() || !sender.sendernames.FindSenderName(name.c_str()))
                throw std::runtime_error("Spout renamed or failed to register sender");
            std::cout << "{\"name\":\"" << name << "\",\"width\":" << width
                      << ",\"height\":" << height << "}" << std::endl;
            if (!std::cout) throw std::runtime_error("Cannot report readiness");
            ready = true;
        }
    }
}

int main(int argc, char** argv) try {
    if (argc != 5 || std::strcmp(argv[1], "send") != 0)
        throw std::runtime_error("Expected send NAME WIDTH HEIGHT");
    validateName(argv[2]);
    sendFrames(argv[2], dimension(argv[3]), dimension(argv[4]));
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
