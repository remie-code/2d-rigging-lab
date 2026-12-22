// A helper owns exactly one window. No title search or monitor capture here.
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_4.h>
#include <wincodec.h>
#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <algorithm>
#include <atomic>
#include <memory>
#include <charconv>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <fcntl.h>
#include <io.h>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

using namespace winrt;
using namespace winrt::Windows::Graphics;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;
using namespace std::chrono_literals;

template<class T>
T number(std::string_view s) {
    T value{};
    auto end = s.data() + s.size();
    auto [p, error] = std::from_chars(s.data(), end, value);
    if (error != std::errc{} || p != end) throw hresult_invalid_argument();
    return value;
}

struct Target {
    DWORD pid;
    HWND hwnd;
    uint64_t started;

    bool valid() const {
        DWORD owner = 0;
        if (!pid || !hwnd || hwnd == GetDesktopWindow() || hwnd == GetShellWindow() ||
            GetAncestor(hwnd, GA_ROOT) != hwnd || !IsWindowVisible(hwnd) ||
            !GetWindowThreadProcessId(hwnd, &owner) || owner != pid) return false;
        handle process{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)};
        FILETIME created{}, exit{}, kernel{}, user{};
        return process && GetProcessTimes(process.get(), &created, &exit, &kernel, &user) &&
            ((uint64_t(created.dwHighDateTime) << 32) | created.dwLowDateTime) == started;
    }
};

struct Request {
    unsigned side, quality, secondary = 0;
    bool gray = false, sample = false;
};

struct Jpeg {
    unsigned width, height;
    std::vector<BYTE> bytes;
};

// Use the same window pixels as the JPEG. Area resampling before luma conversion
// keeps thin moving lines from flickering when the window is much larger.
std::vector<BYTE> grayscale(IWICImagingFactory* factory, IWICBitmapSource* source) {
    constexpr UINT width = 320, height = 180;
    com_ptr<IWICBitmapScaler> scaler;
    check_hresult(factory->CreateBitmapScaler(scaler.put()));
    check_hresult(scaler->Initialize(source, width, height, WICBitmapInterpolationModeFant));
    std::vector<BYTE> pixels(width * height * 4);
    check_hresult(scaler->CopyPixels(nullptr, width * 4, UINT(pixels.size()), pixels.data()));
    std::vector<BYTE> gray(width * height);
    for (size_t i = 0; i < gray.size(); i++) {
        const BYTE* p = pixels.data() + 4 * i;
        gray[i] = BYTE((299 * p[2] + 587 * p[1] + 114 * p[0] + 500) / 1000);
    }
    return gray;
}

// Work in memory, in the request path only. WIC can downsample before converting BGRA to BGR.
Jpeg encode(IWICImagingFactory* factory, ID3D11DeviceContext* ctx, ID3D11Texture2D* staging,
            SizeInt32 size, Request request, std::vector<BYTE>* gray = nullptr) {
    auto scale = std::min(1., double(request.side) / std::max(size.Width, size.Height));
    Jpeg image{unsigned(std::max(1., std::round(size.Width * scale))),
               unsigned(std::max(1., std::round(size.Height * scale))), {}};
    D3D11_MAPPED_SUBRESOURCE pixels{};
    check_hresult(ctx->Map(staging, 0, D3D11_MAP_READ, 0, &pixels));
    struct Unmap {
        ID3D11DeviceContext* ctx;
        ID3D11Texture2D* staging;
        ~Unmap() { ctx->Unmap(staging, 0); }
    } unmap{ctx, staging};

    com_ptr<IWICBitmap> source;
    check_hresult(factory->CreateBitmapFromMemory(size.Width, size.Height, GUID_WICPixelFormat32bppBGRA,
        pixels.RowPitch, pixels.RowPitch * size.Height, static_cast<BYTE*>(pixels.pData), source.put()));
    if (gray) *gray = grayscale(factory, source.get());
    com_ptr<IWICBitmapScaler> scaler;
    check_hresult(factory->CreateBitmapScaler(scaler.put()));
    check_hresult(scaler->Initialize(source.get(), image.width, image.height, WICBitmapInterpolationModeLinear));
    com_ptr<IWICFormatConverter> bgr;
    check_hresult(factory->CreateFormatConverter(bgr.put()));
    check_hresult(bgr->Initialize(scaler.get(), GUID_WICPixelFormat24bppBGR, WICBitmapDitherTypeNone,
                                 nullptr, 0, WICBitmapPaletteTypeCustom));

    com_ptr<IStream> stream;
    check_hresult(CreateStreamOnHGlobal(nullptr, TRUE, stream.put()));
    com_ptr<IWICBitmapEncoder> encoder;
    check_hresult(factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, encoder.put()));
    check_hresult(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache));
    com_ptr<IWICBitmapFrameEncode> frame;
    com_ptr<IPropertyBag2> options;
    check_hresult(encoder->CreateNewFrame(frame.put(), options.put()));
    PROPBAG2 property{};
    wchar_t name[] = L"ImageQuality";
    property.pstrName = name;
    VARIANT quality{};
    quality.vt = VT_R4;
    quality.fltVal = request.quality / 100.f;
    check_hresult(options->Write(1, &property, &quality));
    check_hresult(frame->Initialize(options.get()));
    check_hresult(frame->SetSize(image.width, image.height));
    auto format = GUID_WICPixelFormat24bppBGR;
    check_hresult(frame->SetPixelFormat(&format));
    check_hresult(frame->WriteSource(bgr.get(), nullptr));
    check_hresult(frame->Commit());
    check_hresult(encoder->Commit());
    STATSTG stats{};
    check_hresult(stream->Stat(&stats, STATFLAG_NONAME));
    if (stats.cbSize.QuadPart > 32 * 1024 * 1024) throw hresult_invalid_argument();
    image.bytes.resize(stats.cbSize.LowPart);
    check_hresult(stream->Seek({}, STREAM_SEEK_SET, nullptr));
    ULONG count{};
    check_hresult(stream->Read(image.bytes.data(), stats.cbSize.LowPart, &count));
    if (count != image.bytes.size()) throw hresult_error(E_FAIL);
    return image;
}

int64_t qpc100ns() {
    LARGE_INTEGER now{}, frequency{};
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&now);
    return int64_t(double(now.QuadPart) * 1e7 / double(frequency.QuadPart));
}

int64_t unixMs() {
    FILETIME time{};
    GetSystemTimePreciseAsFileTime(&time);
    return (((int64_t(time.dwHighDateTime) << 32) | time.dwLowDateTime) - 116444736000000000LL) / 10000;
}

struct BrokenPipe {};

// Send state transitions even between requests. No images on this path.
void notify(const char* event) {
    if (puts(event) == EOF || fflush(stdout) != 0) throw BrokenPipe{};
}

SizeInt32 windowSize(HWND hwnd) {
    RECT r{};
    check_bool(GetWindowRect(hwnd, &r));
    return {r.right - r.left, r.bottom - r.top};
}

struct Camera {
    GraphicsCaptureItem item{nullptr};
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> ctx;
    IDirect3DDevice direct{nullptr};
    Direct3D11CaptureFramePool pool{nullptr};
    GraphicsCaptureSession session{nullptr};
    com_ptr<IWICImagingFactory> factory;
    com_ptr<ID3D11Texture2D> staging;
    SizeInt32 size{}, bounds{};
    Direct3D11CaptureFrame latest{nullptr};
    int64_t latestMs{}, lastArrival{};
    std::shared_ptr<std::atomic_bool> closed = std::make_shared<std::atomic_bool>(false);

    explicit Camera(HWND hwnd) {
        if (!GraphicsCaptureSession::IsSupported()) throw hresult_not_implemented();
        auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        check_hresult(interop->CreateForWindow(hwnd, guid_of<GraphicsCaptureItem>(), put_abi(item)));
        check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION,
            device.put(), nullptr, ctx.put()));
        com_ptr<::IInspectable> inspectable;
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device.as<IDXGIDevice>().get(), inspectable.put()));
        direct = inspectable.as<IDirect3DDevice>();
        check_hresult(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                       IID_PPV_ARGS(factory.put())));
        item.Closed([flag = closed](auto&&, auto&&) { flag->store(true); });
        bounds = windowSize(hwnd);
        start();
    }

    void start() {
        discard();
        const auto nextSize = item.Size();
        if (size != nextSize) staging = nullptr;
        size = nextSize;
        auto frames = Direct3D11CaptureFramePool::CreateFreeThreaded(direct, format, 3, size);
        auto next = frames.CreateCaptureSession(item);
        next.IsCursorCaptureEnabled(false);
        next.StartCapture();
        lastArrival = qpc100ns();
        if (session) session.Close();
        if (pool) pool.Close();
        session = next;
        pool = frames;
    }

    void reportMemory() const {
        if (!GetEnvironmentVariableW(L"SOUL_WGC_MEASURE_GPU", nullptr, 0)) return;
        com_ptr<IDXGIAdapter> adapter;
        check_hresult(device.as<IDXGIDevice>()->GetAdapter(adapter.put()));
        DXGI_QUERY_VIDEO_MEMORY_INFO local{}, shared{};
        auto info = adapter.as<IDXGIAdapter3>();
        check_hresult(info->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &local));
        check_hresult(info->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL, &shared));
        fprintf(stderr, "%llu %llu\n", local.CurrentUsage, shared.CurrentUsage);
    }

    void discard() {
        if (latest) latest.Close();
        latest = nullptr;
    }

    ~Camera() {
        try { discard(); } catch (...) {}
        try { if (session) session.Close(); } catch (...) {}
        try { if (pool) pool.Close(); } catch (...) {}
    }

    static constexpr auto format = DirectXPixelFormat::B8G8R8A8UIntNormalized;

    // Keep exactly one WGC frame (not an encoded image). Other pool slots remain
    // available to the compositor. Drain the queue before deciding the window is static.
    bool drainFrames() {
        for (int i = 0; i < 3; ++i) {
            auto frame = pool.TryGetNextFrame();
            if (!frame) return i > 0;
            auto content = frame.ContentSize();
            if (content != size) {
                frame.Close();
                discard();
                if (content.Width > 0 && content.Height > 0) {
                    start();
                    notify("EVENT resized");
                }
                return true;
            }
            discard();
            latest = frame;
            lastArrival = qpc100ns();
            latestMs = unixMs() - (lastArrival - latest.SystemRelativeTime().count()) / 10000;
        }
        return true;
    }

    bool poll(Request const* request, int64_t since, Target target, bool& refreshed) {
        check_hresult(device->GetDeviceRemovedReason());
        const auto currentBounds = windowSize(target.hwnd);
        if (currentBounds != bounds) {
            bounds = currentBounds;
            start();
            notify("EVENT resized");
            return false;
        }
        drainFrames();
        if (!request || !latest) return false;
        auto now = qpc100ns();
        const auto frameTime = latest.SystemRelativeTime().count();
        // A stalled consumer can dequeue an old frame now. Both clocks are QPC
        // in 100 ns units. Limit the actual picture age as well as the silence.
        constexpr int64_t maxAge = 100000000;
        if (now - frameTime >= maxAge || now - lastArrival >= maxAge) {
            if (!refreshed) {
                refreshed = true;
                start();
                notify("EVENT refresh");
            }
            return false;
        }
        if (!request->sample && frameTime < since) {
            // A redraw just before the request can take several compositor ticks
            // to arrive. Silence before the request cannot satisfy this wait.
            constexpr int64_t quietPeriod = 1000000; // 100 ms in QPC's 100 ns units
            if (now - std::max(lastArrival, since) < quietPeriod) return false;
        }
        auto access = latest.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
        com_ptr<ID3D11Texture2D> texture;
        check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D), texture.put_void()));
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        if (desc.Width != unsigned(size.Width) || desc.Height != unsigned(size.Height)) { discard(); return false; }
        if (!staging) {
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = desc.MiscFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            check_hresult(device->CreateTexture2D(&desc, nullptr, staging.put()));
        }
        ctx->CopyResource(staging.get(), texture.get());
        texture = nullptr;
        access = nullptr;
        std::vector<BYTE> gray;
        auto image = encode(factory.get(), ctx.get(), staging.get(), size, *request, request->gray ? &gray : nullptr);
        std::optional<Jpeg> second;
        if (request->secondary) {
            second = encode(factory.get(), ctx.get(), staging.get(), size, {request->secondary, request->quality});
        }
        if (!target.valid() || IsIconic(target.hwnd) || closed->load() || bounds != windowSize(target.hwnd)) return false;
        // A change can arrive while scaling/encoding an otherwise static picture.
        // In that case discard this JPEG and use the newest WGC frame instead.
        if (!request->sample && frameTime < since && drainFrames()) return false;
        if (qpc100ns() - frameTime >= maxAge) return false;
        reportMemory();
        if (printf("%s %u %u %lld %zu", request->gray ? "GRAY" : "OK", image.width, image.height, latestMs, image.bytes.size()) < 0 ||
            (second && printf(" %u %u %zu", second->width, second->height, second->bytes.size()) < 0) ||
            putchar('\n') == EOF ||
            fwrite(image.bytes.data(), 1, image.bytes.size(), stdout) != image.bytes.size() ||
            (second && fwrite(second->bytes.data(), 1, second->bytes.size(), stdout) != second->bytes.size()) ||
            (!gray.empty() && fwrite(gray.data(), 1, gray.size(), stdout) != gray.size()))
            throw BrokenPipe{};
        return true;
    }
};

// One slot, one reply. The input thread can signal EOF even while waiting for a frame.
struct Inbox {
    std::mutex mutex;
    std::condition_variable changed;
    std::optional<Request> pending;
    bool done = false;
};

void run(Inbox& inbox, Target target) {
    init_apartment();
    std::optional<Camera> camera;
    bool gone = false;
    bool paused = false;
    std::unique_lock lock(inbox.mutex);
    while (!inbox.done) {
        auto request = std::exchange(inbox.pending, std::nullopt);
        lock.unlock();
        auto since = qpc100ns();
        bool refreshed = false;
        try {
            for (;;) {
                if (gone || !target.valid() || (camera && camera->closed->load())) {
                    camera.reset();
                    if (!gone) notify("EVENT lost");
                    gone = true;
                    if (request) puts("ERR notFound");
                    break;
                }
                if (IsIconic(target.hwnd)) {
                    camera.reset();
                    if (!paused) notify("EVENT paused");
                    paused = true;
                    if (request) puts("ERR minimized");
                    break;
                }
                if (paused) {
                    paused = false;
                    notify("EVENT resumed");
                }
                if (!camera) camera.emplace(target.hwnd);
                if (camera->poll(request ? &*request : nullptr, since, target, refreshed) || !request) break;
                // A background observation must not hold up the next foreground
                // request while waiting for a redraw or a refresh.
                if (request->sample) {
                    puts("ERR gap");
                    break;
                }
                if (qpc100ns() - since > 15000000) {
                    camera.reset();
                    puts("ERR timeout");
                    break;
                }
                std::this_thread::sleep_for(4ms);
            }
        } catch (BrokenPipe const&) {
            camera.reset();
            ExitProcess(1);
        } catch (hresult_error const& e) {
            camera.reset();
            if (!request) ExitProcess(1);
            printf("ERR failed %08x\n", unsigned(e.code()));
        } catch (...) {
            camera.reset();
            if (!request) ExitProcess(1);
            puts("ERR failed");
        }
        if (request && (fflush(stdout) != 0 || ferror(stdout))) {
            camera.reset();
            ExitProcess(1); // stdout broke while the input thread may still be blocked
        }
        lock.lock();
        inbox.changed.wait_for(lock, camera ? 50ms : 500ms, [&] { return inbox.pending || inbox.done; });
    }
}

int main(int argc, char** argv) try {
    if (argc != 4) return 2;
    Target target{number<DWORD>(argv[1]), reinterpret_cast<HWND>(number<intptr_t>(argv[2])),
                  number<uint64_t>(argv[3])};
    _setmode(_fileno(stdout), _O_BINARY);
    Inbox inbox;
    std::thread worker([&] {
        try { run(inbox, target); } catch (...) { ExitProcess(1); }
    });
    int result = 0;
    try {
        char line[64];
        while (fgets(line, sizeof line, stdin)) {
            std::string_view text(line);
            if (!text.ends_with('\n')) throw hresult_invalid_argument();
            text.remove_suffix(1);
            bool sample = text.starts_with("S ");
            bool gray = sample || text.starts_with("G ");
            if (gray) text.remove_prefix(2);
            auto space = text.find(' ');
            if (space == text.npos) throw hresult_invalid_argument();
            auto rest = text.substr(space + 1);
            auto separator = rest.find(' ');
            Request request{number<unsigned>(text.substr(0, space)), number<unsigned>(rest.substr(0, separator))};
            request.gray = gray;
            request.sample = sample;
            if (separator != rest.npos) request.secondary = number<unsigned>(rest.substr(separator + 1));
            if (!request.side || request.side > 8192 || request.quality > 100 || request.secondary > 8192)
                throw hresult_invalid_argument();
            std::lock_guard lock(inbox.mutex);
            if (inbox.pending) throw hresult_invalid_argument();
            inbox.pending = request;
            inbox.changed.notify_one();
        }
    } catch (...) { result = 2; }
    {
        std::lock_guard lock(inbox.mutex);
        inbox.done = true;
        inbox.changed.notify_one();
    }
    worker.join();
    return result;
} catch (...) { return 1; }
