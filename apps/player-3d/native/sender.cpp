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
std::atomic<const char*> cleanup{"none"};
std::atomic<DWORD> waitResult{0}, waitError{0};
std::atomic<unsigned> frames{0};
std::atomic<ULONGLONG> mutexMs{0}, sendMs{0}, gpuMs{0};
std::atomic<HRESULT> gpuResult{S_OK}, removedReason{S_OK};
std::atomic<unsigned> sourceFormat{0}, sharedFormat{0}, sharedWidth{0}, sharedHeight{0};
std::atomic<bool> handleMatches{false};
std::atomic<bool> signExtended{false};
std::atomic<ULONGLONG> pendingSince{0};
std::atomic<const char*> pendingPhase{"idle"};

long long ticks() {
    LARGE_INTEGER now{};
    QueryPerformanceCounter(&now);
    return now.QuadPart;
}

// Only the render callback publishes these transitions. The Unity main thread
// drains them even during stop. No I/O or heap allocation on the render thread.
struct WaitEvent {
    const char* outcome;
    const char* phase;
    ULONGLONG elapsed;
    unsigned sent;
};
constexpr unsigned capacity = 16;
WaitEvent events[capacity]{};
std::atomic<unsigned> written{0}, readIndex{0}, missed{0};
void publish(const char* outcome, const char* phase, ULONGLONG elapsed) {
    const auto index = written.load();
    if (index - readIndex.load() >= capacity) { ++missed; return; }
    events[index % capacity] = {outcome, phase, elapsed, frames.load()};
    written.store(index + 1);
}

#ifdef RIGGINGLAB_ISOLATED
// A single render thread writes these; the main thread reads only after release.
constexpr int maxSamples = 131072;
std::unique_ptr<long long[]> times, waits, threads, sequences;
int inputSequence = 0;
int samples = 0, dropped = 0;
void recordTransfer(long long start = 0) {
    if (!times) return;
    const auto now = ticks();
    if (samples >= maxSamples || !now) { ++dropped; return; }
    times[samples] = now;
    waits[samples] = now - start;
    sequences[samples] = inputSequence;
    threads[samples++] = GetCurrentThreadId();
}
unsigned testValue(const char* key, unsigned fallback) {
    char value[16]{};
    auto size = GetEnvironmentVariableA(key, value, sizeof value);
    return size && size < sizeof value ? strtoul(value, nullptr, 10) : fallback;
}
struct Injection {
    unsigned duration = testValue("STAGE_TEST_GPU_WAIT_MS", 0);
    unsigned first = testValue("STAGE_TEST_GPU_WAIT_FRAME", 60);
    unsigned count = testValue("STAGE_TEST_GPU_WAIT_COUNT", 1);
    bool beforeShare = false, deviceError = false;
    Injection() {
        char phase[16]{};
        const auto size = GetEnvironmentVariableA("STAGE_TEST_GPU_WAIT_PHASE", phase, sizeof phase);
        beforeShare = size == 7 && !strcmp(phase, "private");
        deviceError = size == 6 && !strcmp(phase, "device");
    }
    bool selected() const { return frames.load() + 1 - first < count; }
    bool pending(bool privateCopy, ULONGLONG elapsed) const {
        return privateCopy == beforeShare && elapsed < duration && selected();
    }
};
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
        cleanup = "lock";
        if (!list.held) return false;
        cleanup = "lookup";
        if (!sendernames.GetSenderInfo(m_SenderName, width, height, handle, format)) return false;
        cleanup = "handle";
        if (!sameSharedHandle(handle, m_dxShareHandle)) return false;
        cleanup = "release";
        if (!sendernames.ReleaseSenderName(m_SenderName)) return false;
        cleanup = "ok";
        return true;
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

struct Access : spoutFrameCount {
    bool release() { return m_hAccessMutex && ReleaseMutex(m_hAccessMutex); }
};

struct Sender {
#ifdef RIGGINGLAB_ISOLATED
    Injection injection;
#endif
    enum Phase { Idle, Private, Shared } phase = Idle;
    DWORD owner = 0;
    ULONGLONG started = 0, transferStart = 0;
    long long waitStart = 0, budget = 0;
    bool retryStop = false, reported = false;
    const char* delayedPhase = nullptr;
#ifdef STAGE_CPU_TEST
    HRESULT simulated = S_OK;
#endif
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11Texture2D> source, rgbaTexture;
    ComPtr<ID3D11Query> completion;
    Access access;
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
        const auto beforeWait = GetTickCount64();
        const bool acquired = access.CheckAccess();
        const auto beforeSend = GetTickCount64();
        mutexMs = beforeSend - beforeWait;
        sendMs = gpuMs = 0;
        if (!acquired) throw Failed;
        struct Unlock {
            spoutFrameCount& access;
            ~Unlock() { access.AllowAccess(); }
        } unlock{access};
        step = "send-texture";
        const bool sent = sdk.SendTexture(rgbaTexture.Get());
        sendMs = GetTickCount64() - beforeSend;
        if (!sent) throw Failed;
        step = "gpu-completion";
        auto context = sdk.GetDX11Context();
        context->End(completion.Get());
        context->Flush();
        const auto start = GetTickCount64();
#ifdef RIGGINGLAB_ISOLATED
        const auto waitStart = ticks();
#endif
        for (;;) {
            HRESULT hr = context->GetData(completion.Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
#ifdef RIGGINGLAB_ISOLATED
            if (modelFrame && hr == S_OK && injection.pending(false, GetTickCount64() - start)) hr = S_FALSE;
#endif
            if (hr == S_OK) break;
            const auto elapsed = GetTickCount64() - start;
            if (FAILED(hr) || elapsed > 1000) {
                gpuMs = elapsed;
                gpuResult = hr;
                if (!FAILED(hr)) step = "gpu-timeout";
                throw Failed;
            }
            Sleep(0);
        }
        if (modelFrame) ++frames;
#ifdef RIGGINGLAB_ISOLATED
        if (modelFrame) recordTransfer(waitStart);
#endif
    }

    // A single completion query covers both copies in command order. The
    // private-only boundary is used exclusively for an isolated test.
    void mark(Phase next) {
        step = next == Private ? "gpu-private" : "gpu-shared";
        auto context = sdk.GetDX11Context();
        context->End(completion.Get());
        context->Flush();
        started = GetTickCount64();
        if (phase == Idle) {
            transferStart = started;
            waitStart = ticks();
        }
        phase = next;
    }

    void reportDelay(ULONGLONG elapsed) {
        if (reported || elapsed < 1000) return;
        reported = true;
        delayedPhase = phase == Private ? "private" : "shared";
        publish("delayed", delayedPhase, elapsed);
    }

    void finish(const char* outcome) {
        if (reported) publish(outcome, delayedPhase, GetTickCount64() - transferStart);
        reported = false;
        phase = Idle;
        if (pendingSince.load()) {
            pendingSince = 0;
            pendingPhase = "idle";
        }
    }

    void unlock() {
        if (!owner) return;
        if (owner != GetCurrentThreadId() || !access.release()) {
            step = "access-release";
            throw ReleaseFailed;
        }
        owner = 0;
    }

    bool ready(long long deadline) {
        const bool initial = deadline != 0;
        for (;;) {
#ifdef STAGE_CPU_TEST
            HRESULT hr = simulated;
#else
            HRESULT hr = sdk.GetDX11Context()->GetData(completion.Get(), nullptr, 0,
                                                     D3D11_ASYNC_GETDATA_DONOTFLUSH);
#endif
#ifdef RIGGINGLAB_ISOLATED
            const auto elapsed = GetTickCount64() - started;
            if (hr == S_OK && injection.pending(phase == Private, elapsed)) hr = S_FALSE;
            if (hr == S_OK && injection.deviceError && injection.selected()) hr = DXGI_ERROR_DEVICE_REMOVED;
#endif
            if (!initial || hr != S_FALSE) reportDelay(GetTickCount64() - transferStart);
            if (hr == S_OK) return true;
            if (hr != S_FALSE) {
                gpuMs = GetTickCount64() - transferStart;
                gpuResult = hr;
                throw Failed;
            }
            if (!initial || ticks() >= deadline) {
                pendingPhase = phase == Private ? "private" : "shared";
                pendingSince = transferStart;
                return false;
            }
            Sleep(0);
        }
    }

    // After the first short poll, each render callback polls the outstanding
    // query just once. A resumed shared write always yields to the receiver.
    bool advance(bool stop) {
        if (owner && owner != GetCurrentThreadId()) {
            step = "access-owner";
            throw ReleaseFailed;
        }
        long long deadline = 0;
        if (phase == Idle) {
            if (stop) return true;
            if (!budget) {
                LARGE_INTEGER hz;
                if (!QueryPerformanceFrequency(&hz)) throw Failed;
                budget = hz.QuadPart * 16 / 1000; // About one frame at 60 Hz.
            }
            sdk.GetDX11Context()->CopyResource(rgbaTexture.Get(), source.Get());
#ifdef RIGGINGLAB_ISOLATED
            if (injection.beforeShare && injection.selected()) {
                mark(Private);
                deadline = waitStart + budget;
            }
#endif
        }
        if (phase == Private) {
            if (!ready(deadline)) return false;
            if (stop) { finish("stopped"); return true; }
        }
        if (phase != Shared) {
            step = "access-mutex";
            const auto beforeWait = GetTickCount64();
            const bool acquired = access.CheckAccess();
            const auto beforeSend = GetTickCount64();
            mutexMs = beforeSend - beforeWait;
            sendMs = gpuMs = 0;
            if (!acquired) throw Failed;
            owner = GetCurrentThreadId();
            step = "send-texture";
            const bool sent = sdk.SendTexture(rgbaTexture.Get());
            sendMs = GetTickCount64() - beforeSend;
            if (!sent) throw Failed;
            mark(Shared);
            deadline = ticks() + budget;
        }
        if (!ready(deadline)) return false;
        ++frames;
#ifdef RIGGINGLAB_ISOLATED
        recordTransfer(waitStart);
#endif
        unlock();
        finish(stop ? "stopped" : "recovered");
        return true;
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
    if (sender && sender->phase != Sender::Idle) sender->finish("failed");
    // A mutex cannot migrate to a different thread. Do not touch the D3D
    // context, unregister or claim release in this terminal state.
    if (sender && sender->owner) {
        if (sender->owner != GetCurrentThreadId() || !sender->access.release()) {
            cleanup = "ownership-unconfirmed";
            status.store(ReleaseFailed);
            stopping.store(false);
            return;
        }
        sender->owner = 0;
    }
    if (result < Off && sender && sender->device)
        removedReason = sender->device->GetDeviceRemovedReason();
    // A failed release stays terminal even if a stop was already queued.
    if (status.load() == ReleaseFailed || (sender && !sender->sdk.unregister())) {
        if (result == Off && status.load() != ReleaseFailed) step = "unregister";
        result = ReleaseFailed;
    }
    sender.reset(); // Release the SDK's immediate context before the retained texture.
    retained.Reset();
    status.store(result);
}

void __stdcall render(int event) {
    try {
#ifdef RIGGINGLAB_ISOLATED
        // Track the originating Unity render, not the callback that later
        // observes completion. No extra input is retained while waiting.
        if (event >= 1000) {
            if (sender && sender->phase == Sender::Idle) inputSequence = event - 1000;
            event = 2;
        }
#endif
        // A queued stop must not turn an unobserved error into a successful stop.
        if (status.load() < Off) { stopping.store(false); return; }
        if (event == 4 && (!sender || !sender->retryStop)) return;
        if ((event == 3 || event == 4) && stopping.load()) {
            if (sender && !sender->advance(true)) { sender->retryStop = true; return; }
            closeSender(Off);
            stopping.store(false);
        } else if (event == 1 && status.load() == Starting) {
            sender = std::make_unique<Sender>();
            sender->open(request, retained.Get());
        } else if (event == 2 && sender && !stopping.load()) {
            // Preserve the existing registration and first-frame startup deadlines.
#ifndef STAGE_WAIT_BASELINE
            if (status.load() == Active) {
                sender->advance(false);
                return;
            }
#endif
            sender->sdk.GetDX11Context()->CopyResource(sender->rgbaTexture.Get(), sender->source.Get());
            sender->transfer(true);
            status.store(Active);
        }
    } catch (Status error) {
        closeSender(error);
        stopping.store(false);
    } catch (...) {
        closeSender(Failed);
        stopping.store(false);
    }
}
}

void StageWaitFailed(DWORD result, DWORD error) {
    waitResult = result;
    waitError = error;
}

STAGE_API Event StageRenderEvent() { return render; }
STAGE_API int StageConfigure(const char* name, ID3D11Resource* source) {
    if (!name || !validStageName(name) || !source || stopping.load() ||
        status.load() == ReleaseFailed || status.load() > Off) return 0;
    strcpy_s(request, name);
    step = "configured";
    cleanup = "none";
    waitResult = waitError = frames = 0;
    mutexMs = sendMs = gpuMs = 0;
    gpuResult = removedReason = S_OK;
    sourceFormat = sharedFormat = sharedWidth = sharedHeight = 0;
    handleMatches = signExtended = false;
    retained = source;
    status.store(Starting);
    return 1;
}
STAGE_API void StageStopping() { stopping.store(true); }
STAGE_API int StageStatus() { return stopping.load() ? Stopping : status.load(); }
STAGE_API const char* StageTakeWaitEvent() {
    static thread_local char text[192];
    const auto index = readIndex.load();
    if (index == written.load()) return nullptr;
    const auto e = events[index % capacity];
    readIndex.store(index + 1);
    sprintf_s(text, "gpuWait=%s phase=%s waitMs=%llu frames=%u missed=%u",
              e.outcome, e.phase, e.elapsed, e.sent, missed.exchange(0));
    return text;
}
#ifdef RIGGINGLAB_ISOLATED
STAGE_API int StageEnableTiming() {
    if (StageStatus() > Off) return 0;
    if (!waits) waits.reset(new (std::nothrow) long long[maxSamples]);
    if (!threads) threads.reset(new (std::nothrow) long long[maxSamples]);
    if (!sequences) sequences.reset(new (std::nothrow) long long[maxSamples]);
    if (!waits || !threads || !sequences) return 0;
    if (!times) times.reset(new (std::nothrow) long long[maxSamples]);
    return times != nullptr;
}
STAGE_API const long long* StageGpuWaitTicks() { return StageStatus() > Off ? nullptr : waits.get(); }
STAGE_API const long long* StageRenderThreads() { return StageStatus() > Off ? nullptr : threads.get(); }
STAGE_API const long long* StageSampleSequences() { return StageStatus() > Off ? nullptr : sequences.get(); }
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
    static thread_local char text[512];
    const auto since = pendingSince.load();
    sprintf_s(text, "step=%s sourceDXGI=%u sharedDXGI=%u shared=%ux%u handleMatch=%d signExtended=%d"
              " frames=%u mutexMs=%llu wait=0x%08lX win32=%lu sendMs=%llu gpuWaitOnFailureMs=%llu"
              " getData=0x%08lX deviceRemoved=0x%08lX cleanup=%s phase=%s waitMs=%llu",
              step.load(), sourceFormat.load(), sharedFormat.load(), sharedWidth.load(),
              sharedHeight.load(), static_cast<int>(handleMatches.load()), static_cast<int>(signExtended.load()),
              frames.load(), mutexMs.load(), waitResult.load(), waitError.load(), sendMs.load(), gpuMs.load(),
              static_cast<DWORD>(gpuResult.load()), static_cast<DWORD>(removedReason.load()), cleanup.load(),
              pendingPhase.load(), since ? GetTickCount64() - since : 0ULL);
    return text;
}

#ifdef STAGE_CPU_TEST
void fixtureTransfer() { recordTransfer(); }
bool fixturePending(const char* name, bool shared) {
    if (!sender || sender->phase != Sender::Idle) return false;
    if (shared) {
        if (!sender->access.CreateAccessMutex(name) || !sender->access.CheckAccess()) return false;
        sender->owner = GetCurrentThreadId();
    }
    sender->phase = shared ? Sender::Shared : Sender::Private;
    sender->simulated = S_FALSE;
    sender->waitStart = ticks();
    sender->started = sender->transferStart = GetTickCount64() - 10000;
    return true;
}
void fixtureResult(HRESULT result) { sender->simulated = result; }
bool registerFixture(const char* name) {
    sender = std::make_unique<Sender>();
    if (!sender->sdk.registerFixture(name)) return false;
    status.store(Active);
    return true;
}
#endif
