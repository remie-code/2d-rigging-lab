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
void fixtureTransfer();
extern "C" {
    int StageEnableTiming();
    const long long* StageFrameTimes(int*, int*, long long*);
    int StageConfigure(const char*, ID3D11Resource*);
    int StageStatus();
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

int main() {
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
    SpoutSharedMemory memory;
    std::string mapping = std::string(own) + "-test";
    REQUIRE(memory.Create(mapping.c_str(), 256) == SPOUT_CREATE_SUCCESS);
    REQUIRE(abandoned(mapping + "_mutex", [&] { return memory.Lock() != nullptr; }));
    REQUIRE(memory.Lock() != nullptr);
    memory.Unlock();
    spoutFrameCount access;
    REQUIRE(access.CreateAccessMutex(own));
    REQUIRE(abandoned(std::string(own) + "_SpoutAccessMutex", [&] { return access.CheckAccess(); }));
    REQUIRE(access.CheckAccess());
    access.AllowAccess();

    int samples = 0, lost = 0;
    long long hz = 0;
    fixtureTransfer();
    REQUIRE(StageFrameTimes(&samples, &lost, &hz) == nullptr);
    REQUIRE(StageEnableTiming());
    REQUIRE(StageFrameTimes(&samples, &lost, &hz) && samples == 0 && lost == 0 && hz > 0);
    for (int i = 0; i < 131075; ++i) fixtureTransfer();
    auto times = StageFrameTimes(&samples, &lost, &hz);
    REQUIRE(times && samples == 131072 && lost == 3 && times[samples - 1] > times[0]);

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
    StageStopping();
    REQUIRE(StageStatus() == 3);
    render(3);
    REQUIRE(StageStatus() == 0 && registry.active(peer));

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
