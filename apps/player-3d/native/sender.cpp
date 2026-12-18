#include <SpoutDX.h>
#include <wrl/client.h>
#include <atomic>
#include <cstdio>
#include <memory>
#include <set>
#include <string>
#include <string_view>

using Microsoft::WRL::ComPtr;
using Event = void (__stdcall *)(int);
#define STAGE_API extern "C" __declspec(dllexport)

bool validStageName(std::string_view name) {
    constexpr std::string_view prefix = "RiggingLab-Stage-";
    constexpr std::string_view valid = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
    if (name.substr(0, prefix.size()) != prefix) return false;
    name.remove_prefix(prefix.size());
#ifdef RIGGINGLAB_ISOLATED
    if (name.substr(0, 5) != "test-" || name.size() <= 5) return false;
#endif
    return !name.empty() && name.size() <= 64 && name.front() != '-' && name.front() != '_' &&
           name.find_first_not_of(valid) == std::string_view::npos;
}

// Spout 2.007.017 stores a legacy DXGI handle via HandleToLong and reads it
// via LongToHandle. Bit 31 can change the upper 32 bits on that round trip.
bool sameSharedHandle(HANDLE registered, HANDLE original) {
    return registered && original && registered == LongToHandle(HandleToLong(original));
}

namespace {
enum Status { ReleaseFailed = -3, Conflict = -2, Failed = -1, Off = 0, Starting, Active, Stopping };
constexpr auto rgba = DXGI_FORMAT_R8G8B8A8_UNORM;
std::atomic<const char*> step{"idle"};
std::atomic<unsigned> sourceFormat{0}, sharedFormat{0}, sharedWidth{0}, sharedHeight{0};
std::atomic<bool> handleMatches{false};
std::atomic<bool> signExtended{false};

#ifdef RIGGINGLAB_ISOLATED
// A single render thread writes these; the main thread reads only after release.
constexpr int maxSamples = 131072;
std::unique_ptr<long long[]> times;
int samples = 0, dropped = 0;
void recordTransfer() {
    if (!times) return;
    LARGE_INTEGER now;
    if (samples < maxSamples && QueryPerformanceCounter(&now)) times[samples++] = now.QuadPart;
    else ++dropped;
}
#endif

bool listed(spoutDX& sdk, const char* name) {
    std::set<std::string> names;
    if (!sdk.sendernames.GetSenderNames(&names)) throw Failed;
    return names.count(name) != 0;
}

// The SDK re-enters this same Windows mutex when it removes the registration.
// Keep the handle check and removal together so another sender cannot replace it.
struct RegistryLock : spoutSenderNames {
    bool held = CreateSenderSet() && m_senderNames.Lock();
    ~RegistryLock() { if (held) m_senderNames.Unlock(); }
};

// spoutDX::ReleaseSender ignores the result of ReleaseSenderName. Perform
// that step once ourselves and leave COM cleanup to the SDK destructor.
struct CheckedSpout : spoutDX {
    bool unregister() {
        if (!m_bSpoutInitialized) return true;
        m_bSpoutInitialized = false;
        HANDLE handle = nullptr;
        unsigned width = 0, height = 0;
        DWORD format = 0;
        RegistryLock list;
        return list.held && sendernames.GetSenderInfo(m_SenderName, width, height, handle, format) &&
               sameSharedHandle(handle, m_dxShareHandle) && sendernames.ReleaseSenderName(m_SenderName);
    }
#ifdef STAGE_CPU_TEST
    bool registerFixture(const char* name) {
        strcpy_s(m_SenderName, name);
        m_dxShareHandle = ULongToHandle(0x8000007bU);
        m_bSpoutInitialized = sendernames.CreateSender(m_SenderName, 64, 48, m_dxShareHandle, rgba);
        return m_bSpoutInitialized;
    }
#endif
};

struct Sender {
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11Texture2D> source, rgbaTexture;
    ComPtr<ID3D11Query> completion;
    spoutFrameCount access;
    CheckedSpout sdk;

    // SendTexture uses the input's DXGI descriptor, even after SetSenderFormat.
    // Copy to typed UNORM without touching Unity's sRGB-encoded straight-alpha bytes.
    void open(const char* name, ID3D11Resource* resource) {
        step = "sender-list";
        if (listed(sdk, name)) throw Conflict;
        step = "sender-mapping";
        HANDLE existing = OpenFileMappingA(FILE_MAP_READ, FALSE, name);
        if (existing) { CloseHandle(existing); throw Conflict; }
        if (GetLastError() != ERROR_FILE_NOT_FOUND) throw Failed;
        step = "sender-name";
        if (!sdk.SetSenderName(name) || strcmp(name, sdk.GetName())) throw Conflict;
        step = "query-texture";
        if (FAILED(resource->QueryInterface(IID_PPV_ARGS(&source)))) throw Failed;
        step = "open-device";
        source->GetDevice(&device);
        if (!device || !sdk.OpenDirectX11(device.Get()) || !sdk.GetDX11Context()) throw Failed;
        D3D11_TEXTURE2D_DESC desc{};
        source->GetDesc(&desc);
        sourceFormat = desc.Format;
        step = "texture-format";
        if (desc.ArraySize != 1 || desc.SampleDesc.Count != 1 || desc.MipLevels != 1 ||
            (desc.Format != rgba && desc.Format != DXGI_FORMAT_R8G8B8A8_TYPELESS &&
             desc.Format != DXGI_FORMAT_R8G8B8A8_UNORM_SRGB)) throw Failed;
        desc.Format = rgba;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET;
        desc.MiscFlags = desc.CPUAccessFlags = 0;
        ComPtr<ID3D11RenderTargetView> view;
        const D3D11_QUERY_DESC query{D3D11_QUERY_EVENT, 0};
        step = "create-unorm";
        if (FAILED(device->CreateTexture2D(&desc, nullptr, &rgbaTexture))) throw Failed;
        step = "create-view";
        if (FAILED(device->CreateRenderTargetView(rgbaTexture.Get(), nullptr, &view))) throw Failed;
        step = "create-query";
        if (FAILED(device->CreateQuery(&query, &completion))) throw Failed;
        step = "create-mutex";
        if (!access.CreateAccessMutex(name)) throw Failed;
        const float black[4]{};
        sdk.GetDX11Context()->ClearRenderTargetView(view.Get(), black);
        // Registration can race after SetSenderName. Publish no model data until
        // the actual name, shared handle, registration, size and format all agree.
        transfer(false);
        step = "registered-name";
        if (strcmp(name, sdk.GetName()) || !listed(sdk, name)) throw Conflict;
        HANDLE shared = nullptr;
        unsigned width = 0, height = 0;
        DWORD format = 0;
        step = "read-registration";
        if (!sdk.GetSenderInfo(name, width, height, shared, format)) throw Failed;
        sharedWidth = width;
        sharedHeight = height;
        sharedFormat = format;
        handleMatches = sameSharedHandle(shared, sdk.GetSenderHandle());
        signExtended = handleMatches.load() && shared != sdk.GetSenderHandle();
        step = "check-registration";
        if (!handleMatches.load() || width != desc.Width || height != desc.Height ||
            format != rgba) throw Failed;
    }

    void transfer(bool modelFrame) {
        // Keep the recursive sender mutex past the SDK's flush until GPU completion.
        step = "access-mutex";
        if (!access.CheckAccess()) throw Failed;
        struct Unlock {
            spoutFrameCount& access;
            ~Unlock() { access.AllowAccess(); }
        } unlock{access};
        step = "send-texture";
        if (!sdk.SendTexture(rgbaTexture.Get())) throw Failed;
        step = "gpu-completion";
        auto context = sdk.GetDX11Context();
        context->End(completion.Get());
        context->Flush();
        const auto start = GetTickCount64();
        for (;;) {
            HRESULT hr = context->GetData(completion.Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if (hr == S_OK) break;
            if (FAILED(hr) || GetTickCount64() - start > 1000) throw Failed;
            Sleep(0);
        }
#ifdef RIGGINGLAB_ISOLATED
        if (modelFrame) recordTransfer();
#endif
    }

    void send() {
        sdk.GetDX11Context()->CopyResource(rgbaTexture.Get(), source.Get());
        transfer(true);
    }
};

// The caller is a single Unity main thread. The render thread consumes the
// configuration only on event 1, so late frame events cannot open a new sender.
std::atomic<int> status{Off};
std::atomic<bool> stopping{false};
char request[256]{};
ComPtr<ID3D11Resource> retained;
std::unique_ptr<Sender> sender;

void closeSender(Status result) {
    // A failed release stays terminal even if a stop was already queued.
    if (status.load() == ReleaseFailed || (sender && !sender->sdk.unregister())) {
        step = "unregister";
        result = ReleaseFailed;
    }
    sender.reset(); // Release the SDK's immediate context before the retained texture.
    retained.Reset();
    status.store(result);
}

void __stdcall render(int event) {
    try {
        if (event == 3) {
            closeSender(Off);
            stopping.store(false);
        } else if (event == 1 && status.load() == Starting) {
            sender = std::make_unique<Sender>();
            sender->open(request, retained.Get());
        } else if (event == 2 && sender && !stopping.load()) {
            sender->send();
            status.store(Active);
        }
    } catch (Status error) {
        closeSender(error);
    } catch (...) {
        closeSender(Failed);
    }
}
}

STAGE_API Event StageRenderEvent() { return render; }
STAGE_API int StageConfigure(const char* name, ID3D11Resource* source) {
    if (!name || !validStageName(name) || !source || stopping.load() ||
        status.load() == ReleaseFailed || status.load() > Off) return 0;
    strcpy_s(request, name);
    step = "configured";
    sourceFormat = sharedFormat = sharedWidth = sharedHeight = 0;
    handleMatches = signExtended = false;
    retained = source;
    status.store(Starting);
    return 1;
}
STAGE_API void StageStopping() { stopping.store(true); }
STAGE_API int StageStatus() { return stopping.load() ? Stopping : status.load(); }
#ifdef RIGGINGLAB_ISOLATED
STAGE_API int StageEnableTiming() {
    if (StageStatus() > Off) return 0;
    if (!times) times.reset(new (std::nothrow) long long[maxSamples]);
    return times != nullptr;
}
STAGE_API const long long* StageFrameTimes(int* count, int* lost, long long* frequency) {
    LARGE_INTEGER hz;
    if (StageStatus() > Off || !times || !QueryPerformanceFrequency(&hz)) return nullptr;
    *count = samples;
    *lost = dropped;
    *frequency = hz.QuadPart;
    return times.get();
}
#endif
STAGE_API const char* StageDiagnostic() {
    static thread_local char text[256];
    sprintf_s(text, "step=%s sourceDXGI=%u sharedDXGI=%u shared=%ux%u handleMatch=%d signExtended=%d",
              step.load(), sourceFormat.load(), sharedFormat.load(), sharedWidth.load(),
              sharedHeight.load(), static_cast<int>(handleMatches.load()), static_cast<int>(signExtended.load()));
    return text;
}

#ifdef STAGE_CPU_TEST
void fixtureTransfer() { recordTransfer(); }
bool registerFixture(const char* name) {
    sender = std::make_unique<Sender>();
    if (!sender->sdk.registerFixture(name)) return false;
    status.store(Active);
    return true;
}
#endif
