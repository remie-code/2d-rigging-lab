#include <SpoutDX.h>
#include <cstdio>
#include <cstring>
#include <set>
#include <string>
#include <string_view>
#include <thread>

// Compiled only by -CpuTest, with two per-build random registry keys.
bool validStageName(std::string_view name);
bool sameSharedHandle(HANDLE registered, HANDLE original);
bool registerFixture(const char* name);
bool fixturePending(const char* name, bool shared);
void fixtureResult(HRESULT);
void fixtureTransfer();
extern "C" {
    int StageEnableTiming();
    const long long* StageFrameTimes(int*, int*, long long*);
    const long long* StageGpuWaitTicks();
    const long long* StageRenderThreads();
    int StageConfigure(const char*, ID3D11Resource*);
    int StageStatus();
    const char* StageDiagnostic();
    const char* StageTakeWaitEvent();
    void StageStopping();
    using Event = void (__stdcall *)(int);
    Event StageRenderEvent();
}
#define REQUIRE(expr) do { if (!(expr)) { std::fprintf(stderr, "Failed: %s\n", #expr); return 1; } } while (0)

struct Registry : spoutSenderNames {
    Registry() { m_MaxSenders = 3; } // SetMaxSenders would write the user's registry.
    bool lock() { return m_senderNames.Lock() != nullptr; }
    void unlock() { m_senderNames.Unlock(); }
    bool create(char* name) { return CreateSender(name, 64, 48, LongToHandle(123), 28); }
    bool active(const char* name) {
        char selected[256]{};
        return GetActiveSender(selected) && !strcmp(selected, name);
    }
    std::string activeMutex() { return std::string(m_activeSender.Name()) + "_mutex"; }
    bool selected(const char* name) {
        char selected[256]{};
        return getActiveSenderName(selected) && !strcmp(selected, name);
    }
};

// Leave the mutex owned by an exited thread. Test the retry from a third
// thread because the original waiter could recursively acquire a leaked lock.
template<class TryLock>
bool abandoned(const std::string& name, TryLock tryLock) {
    HANDLE mutex = OpenMutexA(SYNCHRONIZE | MUTEX_MODIFY_STATE, FALSE, name.c_str());
    if (!mutex) return false;
    bool held = false, retried = false;
    std::thread owner([&] { held = WaitForSingleObject(mutex, 500) == WAIT_OBJECT_0; });
    owner.join();
    bool rejected = held && !tryLock();
    std::thread retry([&] {
        retried = WaitForSingleObject(mutex, 500) == WAIT_OBJECT_0;
        if (retried) ReleaseMutex(mutex);
    });
    retry.join();
    CloseHandle(mutex);
    return rejected && retried;
}

// Texture query fails without constructing a device or issuing graphics commands.
struct Resource : ID3D11Resource {
    ULONG refs = 1;
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID, void** value) override { *value = nullptr; return E_NOINTERFACE; }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override { return --refs; }
    void STDMETHODCALLTYPE GetDevice(ID3D11Device**) override {}
    HRESULT STDMETHODCALLTYPE GetPrivateData(REFGUID, UINT*, void*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE SetPrivateData(REFGUID, UINT, const void*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE SetPrivateDataInterface(REFGUID, const IUnknown*) override { return E_NOTIMPL; }
    void STDMETHODCALLTYPE GetType(D3D11_RESOURCE_DIMENSION*) override {}
    void STDMETHODCALLTYPE SetEvictionPriority(UINT) override {}
    UINT STDMETHODCALLTYPE GetEvictionPriority() override { return 0; }
};

int main(int argc, char** argv) {
    char peer[256]{}, own[256]{}, third[256]{}, full[256]{};
    const auto id = GetCurrentProcessId();
    sprintf_s(peer, "RiggingLab-Stage-test-%lu-peer", id);
    sprintf_s(own, "RiggingLab-Stage-test-%lu-own", id);
    sprintf_s(third, "RiggingLab-Stage-test-%lu-third", id);
    sprintf_s(full, "RiggingLab-Stage-test-%lu-full", id);
    REQUIRE(validStageName(own));
    REQUIRE(!validStageName("RiggingLab-Stage-main"));
    REQUIRE(!validStageName("RiggingLab-Stage-test-"));
    REQUIRE(!validStageName("RiggingLab-Stage-test-a/b"));
    REQUIRE(!validStageName("RiggingLab-Stage-test-" + std::string(60, 'x')));

    Registry registry;
    if (argc == 2 && !strcmp(argv[1], "owner")) {
        REQUIRE(registerFixture(own) && fixturePending(own, true));
        auto event = StageRenderEvent();
        std::thread wrongThread(event, 2);
        wrongThread.join();
        REQUIRE(StageStatus() == -3 && strstr(StageDiagnostic(), "step=access-owner"));
        REQUIRE(strstr(StageDiagnostic(), "cleanup=ownership-unconfirmed"));
        StageStopping();
        event(3);
        REQUIRE(StageStatus() == -3 && registry.FindSenderName(own));
        std::puts("PASS wrong owner cannot unlock, unregister, or report Off");
        return 0; // Terminal fixture, private registry discarded with this process.
    }
    SpoutSharedMemory memory;
    std::string mapping = std::string(own) + "-test";
    REQUIRE(memory.Create(mapping.c_str(), 256) == SPOUT_CREATE_SUCCESS);
    REQUIRE(abandoned(mapping + "_mutex", [&] { return memory.Lock() != nullptr; }));
    REQUIRE(memory.Lock() != nullptr);
    memory.Unlock();
    spoutFrameCount access;
    REQUIRE(access.CreateAccessMutex(own));
    REQUIRE(abandoned(std::string(own) + "_SpoutAccessMutex", [&] { return access.CheckAccess(); }));
    REQUIRE(strstr(StageDiagnostic(), "wait=0x00000080"));
    REQUIRE(access.CheckAccess());
    bool timedOut = false;
    std::thread waiter([&] { timedOut = !access.CheckAccess(); });
    waiter.join();
    access.AllowAccess();
    REQUIRE(timedOut && strstr(StageDiagnostic(), "wait=0x00000102"));

    int samples = 0, lost = 0;
    long long hz = 0;
    fixtureTransfer();
    REQUIRE(StageFrameTimes(&samples, &lost, &hz) == nullptr);
    REQUIRE(StageEnableTiming());
    REQUIRE(StageFrameTimes(&samples, &lost, &hz) && samples == 0 && lost == 0 && hz > 0);
    for (int i = 0; i < 131075; ++i) fixtureTransfer();
    auto times = StageFrameTimes(&samples, &lost, &hz);
    REQUIRE(times && samples == 131072 && lost == 3 && times[samples - 1] > times[0]);
    REQUIRE(StageGpuWaitTicks() && StageRenderThreads()[0] == GetCurrentThreadId());

    REQUIRE(registry.create(peer) && registry.active(peer));
    REQUIRE(!registry.RegisterSenderName(peer, false));
    REQUIRE(registry.FindSenderName(peer));
    Resource resource;
    auto render = StageRenderEvent();
    REQUIRE(StageStatus() == 0 && !StageConfigure(own, nullptr));
    REQUIRE(StageConfigure(peer, &resource) && StageStatus() == 1 && resource.refs == 2);
    render(1);
    REQUIRE(StageStatus() == -2 && resource.refs == 1 && registry.active(peer));
    // A crashed sender's entry without a mapping is still a conflict. Only
    // this fixture's owner removes it, then the name is reusable.
    REQUIRE(registry.RegisterSenderName(own, false));
    REQUIRE(StageConfigure(own, &resource));
    render(1);
    REQUIRE(StageStatus() == -2 && registry.FindSenderName(own) && registry.active(peer));
    REQUIRE(registry.ReleaseSenderName(own));
    REQUIRE(StageConfigure(own, &resource));
    render(1);
    render(2);
    REQUIRE(StageStatus() == -1 && resource.refs == 1 && registry.active(peer));
    REQUIRE(strstr(StageDiagnostic(), "step=query-texture") && strstr(StageDiagnostic(), "frames=0")
            && strstr(StageDiagnostic(), "wait=0x00000000"));
    StageStopping();
    REQUIRE(StageStatus() == 3);
    render(3);
    REQUIRE(StageStatus() == -1 && registry.active(peer) && !StageTakeWaitEvent());

    REQUIRE(registry.create(own) && registry.active(peer));
    REQUIRE(registry.create(third) && registry.active(peer));
    REQUIRE(!registry.create(full) && !registry.FindSenderName(full));
    REQUIRE(!OpenFileMappingA(FILE_MAP_READ, FALSE, full) && GetLastError() == ERROR_FILE_NOT_FOUND);
    REQUIRE(registry.ReleaseSenderName(third) && registry.active(peer));

    // Preexisting orphan mapping forces UpdateSender failure after successful registration.
    SpoutSharedMemory occupied;
    REQUIRE(occupied.Create(third, sizeof(SharedTextureInfo)) == SPOUT_CREATE_SUCCESS);
    REQUIRE(!registry.create(third));
    std::set<std::string> names;
    REQUIRE(registry.GetSenderNames(&names) && names.size() == 2 && names.count(peer) && names.count(own));
    REQUIRE(registry.active(peer));
    REQUIRE(registry.ReleaseSenderName(own) && registry.active(peer));

    // A failed selection read must not trigger the SDK's single-peer fallback.
    REQUIRE(registry.create(own) && registry.SetActiveSender(own));
    bool removed = false;
    REQUIRE(abandoned(registry.activeMutex(), [&] {
        removed = registry.ReleaseSenderName(own);
        return registry.selected(peer);
    }));
    REQUIRE(removed && registry.selected(own) && registry.SetActiveSender(peer));

    REQUIRE(registerFixture(own));
    REQUIRE(!StageFrameTimes(&samples, &lost, &hz));
    unsigned width = 0, height = 0;
    DWORD format = 0;
    HANDLE registered = nullptr;
    REQUIRE(registry.GetSenderInfo(own, width, height, registered, format));
    REQUIRE(registered != ULongToHandle(0x8000007bU));
    REQUIRE(registered == LongToHandle(HandleToLong(ULongToHandle(0x8000007bU))));
    REQUIRE(sameSharedHandle(registered, ULongToHandle(0x8000007bU)));
    REQUIRE(!sameSharedHandle(registered, ULongToHandle(0x8000007aU)));
    REQUIRE(!sameSharedHandle(nullptr, nullptr));
    REQUIRE(registry.active(peer) && registry.SetActiveSender(own) && registry.active(own));
    StageStopping();
    render(3);
    REQUIRE(StageStatus() == 0 && !registry.FindSenderName(own) && registry.active(peer));

    auto receiver = [&] {
        bool acquired = false;
        std::thread other([&] {
            acquired = access.CheckAccess();
            if (acquired) access.AllowAccess();
        });
        other.join();
        return acquired;
    };
    REQUIRE(registerFixture(own) && fixturePending(own, false));
    render(2);
    auto transition = [](const char* expected) {
        auto line = StageTakeWaitEvent();
        auto duration = line ? strstr(line, "waitMs=") : nullptr;
        return duration && strtoull(duration + 7, nullptr, 10) >= 10000 &&
               strstr(line, expected) && strstr(line, "missed=0");
    };
    REQUIRE(transition("gpuWait=delayed phase=private"));
    REQUIRE(strstr(StageDiagnostic(), "phase=private waitMs=10"));
    REQUIRE(StageStatus() == 2 && receiver() && !StageGpuWaitTicks() && !StageRenderThreads());
    StageStopping();
    render(3);
    REQUIRE(StageStatus() == 3 && registry.FindSenderName(own));
    fixtureResult(S_OK);
    render(4);
    REQUIRE(StageStatus() == 0 && !registry.FindSenderName(own));
    REQUIRE(transition("gpuWait=stopped phase=private") && !StageTakeWaitEvent());

    REQUIRE(registerFixture(own) && fixturePending(own, true));
    render(4); // A late stop retry must not touch a later registration.
    render(2);
    REQUIRE(transition("gpuWait=delayed phase=shared") && !StageTakeWaitEvent());
    render(1008);
    REQUIRE(!StageTakeWaitEvent());
    REQUIRE(StageStatus() == 2 && !receiver());
    fixtureResult(S_OK);
    render(2);
    REQUIRE(StageStatus() == 2 && receiver() && strstr(StageDiagnostic(), "frames=1 "));
    REQUIRE(transition("gpuWait=recovered phase=shared") && !StageTakeWaitEvent());
    REQUIRE(fixturePending(own, true));
    StageStopping();
    render(3);
    render(4);
    REQUIRE(StageStatus() == 3 && !receiver() && registry.FindSenderName(own));
    fixtureResult(S_OK);
    render(4);
    REQUIRE(StageStatus() == 0 && receiver() && !registry.FindSenderName(own));
    REQUIRE(transition("gpuWait=delayed phase=shared") && transition("gpuWait=stopped phase=shared"));

    REQUIRE(registerFixture(own) && fixturePending(own, true));
    fixtureResult(DXGI_ERROR_DEVICE_REMOVED);
    render(2);
    REQUIRE(StageStatus() == -1 && receiver() && !registry.FindSenderName(own));
    REQUIRE(strstr(StageDiagnostic(), "getData=0x887A0005"));
    StageStopping();
    render(3);
    REQUIRE(StageStatus() == -1 && strstr(StageDiagnostic(), "getData=0x887A0005"));
    REQUIRE(transition("gpuWait=delayed phase=shared") && transition("gpuWait=failed phase=shared"));
    REQUIRE(registerFixture(own) && fixturePending(own, true));
    StageStopping();
    render(3);
    fixtureResult(DXGI_ERROR_DEVICE_REMOVED);
    render(4);
    REQUIRE(StageStatus() == -1 && receiver() && !registry.FindSenderName(own));
    REQUIRE(transition("gpuWait=delayed phase=shared") && transition("gpuWait=failed phase=shared"));
    REQUIRE(!StageTakeWaitEvent());
    std::puts("PASS pending >10s, private/shared access, single wait transitions, stop retry, device error before/during stop");

    // Hold the list mutex on a different thread from the release callback.
    REQUIRE(registerFixture(own) && registry.lock());
    StageStopping();
    std::thread release(render, 3);
    release.join();
    registry.unlock();
    REQUIRE(StageStatus() == -3 && registry.FindSenderName(own) && registry.active(peer));
    StageStopping();
    render(3);
    REQUIRE(StageStatus() == -3 && !StageConfigure(own, &resource));
    REQUIRE(registry.ReleaseSenderName(own));
    REQUIRE(registry.ReleaseSenderName(peer));
    std::puts("PASS abandoned map and upload mutex, stale sender conflict and retry, QPC timing and overflow");
    std::puts("PASS names, render status/cleanup, conflict, full list, mapping rollback, active selection, sign extension, mismatched handle, release lock timeout");
}
