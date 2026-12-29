#define NOMINMAX
#include "live.hpp"
#include "preview.hpp"
#include <fcntl.h>
#include <io.h>
#include "rtmw.hpp"
#include <Windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mferror.h>
#include <wrl.h>
#include <iostream>
#include <string_view>

namespace {
using namespace hand;
using namespace hand::live;
using Microsoft::WRL::ComPtr;
constexpr DWORD video = static_cast<DWORD>(MF_SOURCE_READER_FIRST_VIDEO_STREAM);

void checked(HRESULT result) {
    if (FAILED(result)) throw std::runtime_error("Camera operation failed");
}

struct Media {
    Media() {
        checked(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
        if (FAILED(MFStartup(MF_VERSION))) {
            CoUninitialize();
            throw std::runtime_error("Media unavailable");
        }
    }
    ~Media() { MFShutdown(); CoUninitialize(); }
};

std::string jsonString(IMFActivate* device, REFGUID key) {
    UINT32 length = 0;
    checked(device->GetStringLength(key, &length));
    if (!length || length > 32767) throw std::runtime_error("Invalid device string");
    std::wstring value(length + 1, L'\0');
    checked(device->GetString(key, value.data(), length + 1, nullptr));
    std::string utf8(length * 4, '\0');
    int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), int(length),
                                    utf8.data(), int(utf8.size()), nullptr, nullptr);
    if (!count) throw std::runtime_error("Invalid device identifier");
    utf8.resize(count);
    std::string json = "\"";
    constexpr char hex[] = "0123456789abcdef";
    for (unsigned char c : utf8) {
        if (c < 32) {
            json += "\\u00";
            json += hex[c >> 4];
            json += hex[c & 15];
        } else {
            if (c == '"' || c == '\\') json += '\\';
            json += char(c);
        }
    }
    return json + '"';
}

int listDevices() {
    Media media;
    ComPtr<IMFAttributes> attrs;
    checked(MFCreateAttributes(&attrs, 1));
    checked(attrs->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE,
                           MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID));
    struct Devices {
        IMFActivate** items = nullptr;
        UINT32 count = 0;
        ~Devices() {
            for (UINT32 i = 0; i < count; ++i) items[i]->Release();
            CoTaskMemFree(items);
        }
    } devices;
    checked(MFEnumDeviceSources(attrs.Get(), &devices.items, &devices.count));
    std::string json = "[";
    for (UINT32 i = 0; i < devices.count; ++i) {
        // Read only activation metadata. Never call ActivateObject during enumeration.
        auto device = devices.items[i];
        if (i) json += ',';
        json += R"({"id":)" + jsonString(device, MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK);
        json += R"(,"name":)" + jsonString(device, MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME) + '}';
        if (json.size() + 2 > 1024 * 1024) return 4;
    }
    if (_setmode(_fileno(stdout), _O_BINARY) == -1) return 1;
    std::cout << json << "]\n" << std::flush;
    return std::cout ? 0 : 1;
}

struct Source {
    ComPtr<IMFMediaSource> source;
    explicit Source(const wchar_t* id) {
        ComPtr<IMFAttributes> attributes;
        checked(MFCreateAttributes(&attributes, 2));
        checked(attributes->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE,
                                    MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID));
        checked(attributes->SetString(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK, id));
        checked(MFCreateDeviceSource(attributes.Get(), &source));
    }
    ~Source() { source->Shutdown(); }
};

class Callback final : public Microsoft::WRL::RuntimeClass<
        Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>, IMFSourceReaderCallback> {
public:
    Latest latest;
    void start(IMFSourceReader* reader) {
        ComPtr<IMFMediaType> actual;
        checked(reader->GetCurrentMediaType(video, &actual));
        GUID format{};
        checked(actual->GetGUID(MF_MT_SUBTYPE, &format));
        checked(MFGetAttributeSize(actual.Get(), MF_MT_FRAME_SIZE, &width_, &height_));
        if (format != MFVideoFormat_RGB32 || width_ != 1280 || height_ != 720)
            throw std::runtime_error("Unsupported camera output");
        UINT32 stride;
        if (SUCCEEDED(actual->GetUINT32(MF_MT_DEFAULT_STRIDE, &stride))) {
            stride_ = static_cast<LONG>(stride);
        } else {
            checked(MFGetStrideForBitmapInfoHeader(format.Data1, width_, &stride_));
        }
        {
            std::lock_guard lock(mutex_);
            reader_ = reader;
        }
        checked(reader->ReadSample(video, 0, nullptr, nullptr, nullptr, nullptr));
    }
    void stop() {
        ComPtr<IMFSourceReader> reader;
        {
            std::lock_guard lock(mutex_);
            reader.Swap(reader_);
        }
        if (reader) reader->Flush(video);
    }
    HRESULT STDMETHODCALLTYPE OnReadSample(HRESULT status, DWORD, DWORD flags,
                                            LONGLONG, IMFSample* sample) override {
        const auto stamp = nowUs();
        try {
            checked(status);
            if (flags & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_ENDOFSTREAM |
                         MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED |
                         MF_SOURCE_READERF_NATIVEMEDIATYPECHANGED))
                throw std::runtime_error("Camera lost");
            if (sample) {
                ComPtr<IMFMediaBuffer> buffer;
                checked(sample->ConvertToContiguousBuffer(&buffer));
                BYTE* data = nullptr;
                DWORD length = 0;
                checked(buffer->Lock(&data, nullptr, &length));
                struct Unlock {
                    IMFMediaBuffer* buffer;
                    ~Unlock() { buffer->Unlock(); }
                } unlock{buffer.Get()};
                latest.publish(rgb32(++seq_, stamp, width_, height_, stride_, {data, length}));
            }
            ComPtr<IMFSourceReader> reader;
            {
                std::lock_guard lock(mutex_);
                reader = reader_;
            }
            if (reader) checked(reader->ReadSample(video, 0, nullptr, nullptr, nullptr, nullptr));
        } catch (...) {
            latest.lost();
        }
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE OnFlush(DWORD) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE OnEvent(DWORD, IMFMediaEvent* event) override {
        HRESULT status = S_OK;
        if (!event || FAILED(event->GetStatus(&status)) || FAILED(status)) latest.lost();
        return S_OK;
    }
private:
    std::mutex mutex_;
    ComPtr<IMFSourceReader> reader_;
    UINT32 width_{}, height_{};
    LONG stride_{};
    Id seq_{};
};

void configure(IMFSourceReader* reader) {
    // Require the reference camera mode. Do not choose another camera or silently
    // negotiate an arbitrary resolution when the saved one is unavailable.
    for (DWORD index = 0; ; ++index) {
        ComPtr<IMFMediaType> type;
        checked(reader->GetNativeMediaType(video, index, &type));
        UINT32 width, height, num, den;
        if (FAILED(MFGetAttributeSize(type.Get(), MF_MT_FRAME_SIZE, &width, &height)) ||
            FAILED(MFGetAttributeRatio(type.Get(), MF_MT_FRAME_RATE, &num, &den)) ||
            width != 1280 || height != 720 || !den || double(num) / den < 29.9 ||
            double(num) / den > 30.1) continue;
        checked(reader->SetCurrentMediaType(video, nullptr, type.Get()));
        break;
    }
    ComPtr<IMFMediaType> output;
    checked(MFCreateMediaType(&output));
    checked(output->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
    checked(output->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_RGB32));
    checked(reader->SetCurrentMediaType(video, nullptr, output.Get()));
}

int capture(Control& control, const wchar_t* id, Id generation, Estimator& estimator) {
    Media media;
    Source source(id);
    auto callback = Microsoft::WRL::Make<Callback>();
    if (!callback) throw std::bad_alloc();
    ComPtr<IMFAttributes> attributes;
    checked(MFCreateAttributes(&attributes, 2));
    checked(attributes->SetUnknown(MF_SOURCE_READER_ASYNC_CALLBACK, callback.Get()));
    checked(attributes->SetUINT32(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, TRUE));
    ComPtr<IMFSourceReader> reader;
    checked(MFCreateSourceReaderFromMediaSource(source.source.Get(), attributes.Get(), &reader));
    configure(reader.Get());
    struct Stop {
        Callback* callback;
        ~Stop() { callback->stop(); }
    } guard{callback.Get()};
    callback->start(reader.Get());
    Encoder encoder(generation);
    Preview preview(control);
    control.progress = nowUs();
    while (!control.stop) {
        if (callback->latest.failed()) return 4;
        auto frame = callback->latest.take(nowUs());
        if (!frame) {
            callback->latest.wait();
            continue;
        }
        try {
            auto obs = estimator.estimate(*frame, generation);
            if (callback->latest.failed()) return 4;
            if (control.stop) break;
            obs.ageUs = nowUs() - obs.captureUs;
            control.output(encoder.line(obs));
            control.progress = nowUs();
            preview.offer(std::move(*frame));
        } catch (...) {
            return 3;
        }
    }
    return 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) try {
    if (argc == 2 && std::wstring_view(argv[1]) == L"--list") {
        try { return listDevices(); }
        catch (...) { return 4; }
    }
    if (argc != 5 || std::wstring_view(argv[1]) != L"--camera" || !*argv[2]) return 2;
    hand::Id generation = 0;
    for (const auto ch : std::wstring_view(argv[3])) {
        if (ch < L'0' || ch > L'9') return 2;
        generation = generation * 10 + (ch - L'0');
        if (generation > hand::maxSafeInteger) return 2;
    }
    if (!generation) return 2;
    return hand::live::supervise([&](hand::live::Control& control) {
        std::unique_ptr<hand::Estimator> estimator;
        try { estimator = std::make_unique<hand::Estimator>(argv[4]); }
        catch (...) { std::cerr << "estimator-unavailable\n"; return 3; }
        if (control.stop) return 0;
        try { return capture(control, argv[2], generation, *estimator); }
        catch (...) { std::cerr << "camera-unavailable\n"; return 4; }
    });
} catch (...) {
    return 1;
}
