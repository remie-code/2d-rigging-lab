#define NOMINMAX
#include "preview.hpp"
#include <Windows.h>
#include <wincodec.h>
#include <wincrypt.h>
#include <wrl/client.h>
#include <stdexcept>

namespace hand::live {
namespace {
using Microsoft::WRL::ComPtr;
void checked(HRESULT result) {
    if (FAILED(result)) throw std::runtime_error("Preview encoder unavailable");
}

std::string jpeg(IWICImagingFactory* factory, const Frame& frame) {
    constexpr UINT width = 320, height = 180;
    if (frame.width != width * 4 || frame.height != height * 4 ||
        frame.rgb.size() != frame.width * frame.height * 3)
        throw std::invalid_argument("Unexpected preview dimensions");
    std::vector<BYTE> bgr(width * height * 3);
    // Box downsample in memory. WIC JPEG takes BGR.
    for (UINT y = 0; y < height; ++y) {
        for (UINT x = 0; x < width; ++x) {
            unsigned sums[3]{};
            for (UINT j = 0; j < 4; ++j) {
                auto p = frame.rgb.data() + ((4 * y + j) * frame.width + 4 * x) * 3;
                for (UINT i = 0; i < 4; ++i, p += 3)
                    for (UINT c = 0; c < 3; ++c) sums[c] += p[2 - c];
            }
            for (UINT c = 0; c < 3; ++c) bgr[(y * width + x) * 3 + c] = BYTE(sums[c] / 16);
        }
    }
    ComPtr<IStream> stream;
    checked(CreateStreamOnHGlobal(nullptr, TRUE, &stream));
    ComPtr<IWICBitmapEncoder> encoder;
    checked(factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, &encoder));
    checked(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache));
    ComPtr<IWICBitmapFrameEncode> image;
    checked(encoder->CreateNewFrame(&image, nullptr));
    checked(image->Initialize(nullptr));
    checked(image->SetSize(width, height));
    auto format = GUID_WICPixelFormat24bppBGR;
    checked(image->SetPixelFormat(&format));
    if (format != GUID_WICPixelFormat24bppBGR) throw std::runtime_error("Preview format");
    checked(image->WritePixels(height, width * 3, UINT(bgr.size()), bgr.data()));
    checked(image->Commit());
    checked(encoder->Commit());
    STATSTG stat{};
    checked(stream->Stat(&stat, STATFLAG_NONAME));
    if (stat.cbSize.QuadPart > 98000) throw std::length_error("Large preview");
    std::vector<BYTE> encoded(stat.cbSize.LowPart);
    checked(stream->Seek({}, STREAM_SEEK_SET, nullptr));
    ULONG count = 0;
    checked(stream->Read(encoded.data(), ULONG(encoded.size()), &count));
    std::string base64(((encoded.size() + 2) / 3) * 4 + 1, '\0');
    DWORD length = DWORD(base64.size());
    if (count != encoded.size() || !CryptBinaryToStringA(encoded.data(), count,
            CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, base64.data(), &length))
        throw std::runtime_error("Preview encoding");
    base64.resize(length);
    return R"({"preview":")" + base64 + R"(","seq":)" + std::to_string(frame.seq) + "}\n";
}
} // namespace

Preview::Preview(Control& control) : control_(control), writer_([this] { write(); }) {}

Preview::~Preview() {
    {
        std::lock_guard lock(mutex_);
        closing_ = true;
        image_.reset();
    }
    ready_.notify_one();
    while (WaitForSingleObject(writer_.native_handle(), 10) == WAIT_TIMEOUT)
        CancelSynchronousIo(writer_.native_handle());
    writer_.join();
}

void Preview::offer(Frame&& frame) {
    const Id since = control_.previewSince.load();
    if (!since || frame.captureUs < since || control_.stop) return;
    const Id now = nowUs();
    std::lock_guard lock(mutex_);
    if (busy_ || now < nextUs_) return;
    busy_ = true;
    nextUs_ = now + 200000;
    image_ = std::move(frame);
    ready_.notify_one();
}

void Preview::write() {
    HANDLE output = GetStdHandle(STD_ERROR_HANDLE);
    if (GetFileType(output) != FILE_TYPE_PIPE || FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)))
        return;
    struct Uninit { ~Uninit() { CoUninitialize(); } } uninit;
    ComPtr<IWICImagingFactory> factory;
    for (;;) {
        Frame frame;
        {
            std::unique_lock lock(mutex_);
            ready_.wait(lock, [&] { return closing_ || image_; });
            if (closing_) return;
            frame = std::move(*image_);
            image_.reset();
        }
        const auto enabled = [&] {
            const Id since = control_.previewSince.load();
            return since && frame.captureUs >= since && !control_.stop;
        };
        try {
            if (enabled()) {
                if (!factory) checked(CoCreateInstance(CLSID_WICImagingFactory, nullptr,
                                         CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory)));
                auto line = jpeg(factory.Get(), frame);
                frame.rgb.clear();
                DWORD written = 0;
                if (enabled() && line.size() <= 128 * 1024 &&
                    (!WriteFile(output, line.data(), DWORD(line.size()), &written, nullptr)
                     || written != line.size())) return;
            }
        } catch (...) {
            // Preview errors never terminate tracking.
        }
        std::lock_guard lock(mutex_);
        busy_ = false;
    }
}
} // namespace hand::live
