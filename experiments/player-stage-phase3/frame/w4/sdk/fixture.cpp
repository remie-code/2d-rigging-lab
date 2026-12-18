// Exercise the actual CheckedSender, without exporting test hooks from the product.
#define main unusedSenderMain
#include "sender.cpp"
#undef main
#include <cstring>
#include <iostream>
#include <set>
#include <stdexcept>
#include <string>
#include <thread>

#define REQUIRE(expr) do { if (!(expr)) throw std::runtime_error(#expr); } while (0)
using Names = std::set<std::string>;

// Simulate the state immediately after SDK registration. The initialized flag
// and unchanged dimensions/format keep CheckSender on its device-free path.
struct CpuSender : CheckedSender {
    explicit CpuSender(const std::string& name, bool mismatch = false) {
        strcpy_s(m_SenderName, name.c_str());
        m_Width = 16;
        m_Height = 8;
        m_dwFormat = DXGI_FORMAT_R8G8B8A8_UNORM;
        m_dxShareHandle = ULongToHandle(0x8000007bU);
        HANDLE registered = mismatch ? LongToHandle(123) : m_dxShareHandle;
        REQUIRE(sendernames.CreateSender(m_SenderName, m_Width, m_Height, registered, m_dwFormat));
        REQUIRE(name == m_SenderName);
        m_bSpoutInitialized = true;
    }
};

static void absent(const std::string& name) {
    REQUIRE(!OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str()) && GetLastError() == ERROR_FILE_NOT_FOUND);
}

// The worker exits while holding the raw mutex. A new thread, not the original
// SDK caller, must be able to acquire it after the rejected operation.
template<class Operation>
static void abandoned(const std::string& name, Operation attempt) {
    HANDLE mutex = OpenMutexA(SYNCHRONIZE | MUTEX_MODIFY_STATE, FALSE, name.c_str());
    REQUIRE(mutex);
    DWORD result = WAIT_FAILED;
    std::thread([&] { result = WaitForSingleObject(mutex, 500); }).join();
    REQUIRE(result == WAIT_OBJECT_0);
    REQUIRE(!attempt());
    std::thread([&] {
        result = WaitForSingleObject(mutex, 500);
        if (result == WAIT_OBJECT_0) ReleaseMutex(mutex);
    }).join();
    REQUIRE(result == WAIT_OBJECT_0);
    CloseHandle(mutex);
}

static void step(const char* state) {
    std::cout << state << std::endl;
    std::string command;
    REQUIRE(std::getline(std::cin, command) && command == "next");
}

static void snapshot(spoutSenderNames& registry, const std::string& name, LiveInspection& original) {
    original.mapping.reset(OpenFileMappingA(FILE_MAP_READ, FALSE, name.c_str()));
    REQUIRE(original.mapping && registry.getSharedInfo(name.c_str(), &original.info));
}

static void refuseRecovery(const std::string& name, LiveInspection& original, const char* reason) {
    try { recover(name, original); }
    catch (const std::runtime_error& e) {
        REQUIRE(std::string(e.what()) == std::string("Spout recovery ") + reason);
        std::cout << "CPU refused: " << e.what() << std::endl;
        return;
    }
    throw std::runtime_error("Expected recovery refusal");
}

static void checkReducedLimit(const std::string& name, int occupied, int capacity) {
    struct Reader : RecoveryList {
        explicit Reader(int limit) { m_MaxSenders = limit; } // Instance only. Never call SetMaxSenders.
    } reader(occupied - 1);
    REQUIRE(reader.slots);
    const std::string before(reader.slots, size_t(capacity) * SpoutMaxSenderNameLen);
    char* end = nullptr;
    bool rejected = false;
    try { reader.findSlot(name, end); }
    catch (const std::runtime_error& e) {
        REQUIRE(!std::strcmp(e.what(), "Spout recovery invalid list"));
        rejected = true;
    }
    REQUIRE(rejected && end == reader.slots + (occupied - 1) * SpoutMaxSenderNameLen);
    REQUIRE(*end && !std::memcmp(reader.slots, before.data(), before.size()));
    std::cout << "PASS reduced limit " << occupied << " entries, reader limit " << occupied - 1
              << ", unchanged list bytes " << before.size() << std::endl;
}

int main(int argc, char** argv) try {
    REQUIRE(argc == 3);
    const std::string mode = argv[1], id = argv[2];
    REQUIRE(mode == "cpu" || mode == "gpu");
    REQUIRE(id.size() == 32 && id.find_first_not_of("0123456789abcdef") == std::string::npos);
    const auto list = "W4FrameList" + id, active = "W4FrameActive" + id;
    const auto prefix = "RiggingLab-Stage-test-" + id + "-" + mode;
    const auto peer = prefix + "-peer", target = prefix + "-target";
    for (const auto& key : {list, active, peer, target}) absent(key);
    spoutSenderNames registry;
    const int capacity = registry.GetMaxSenders();
    REQUIRE(capacity >= 3 && capacity <= 1024);
    Names expected;
    auto verify = [&] {
        Names actual;
        REQUIRE(registry.GetSenderNames(&actual) && actual == expected);
        if (expected.count(peer)) {
            SpoutSharedMemory selection;
            REQUIRE(selection.Open(active.c_str()));
            const char* current = selection.Lock();
            REQUIRE(current && !std::strcmp(current, peer.c_str()));
            selection.Unlock();
            SharedTextureInfo info{};
            REQUIRE(registry.getSharedInfo(peer.c_str(), &info) && info.shareHandle == 123);
        }
    };
    auto create = [&](const std::string& name) {
        char copy[256]{};
        strcpy_s(copy, name.c_str());
        bool ok = registry.CreateSender(copy, 16, 8, LongToHandle(123), 28);
        REQUIRE(copy == name);
        return ok;
    };
    auto addName = [&](const std::string& name) {
        absent(name);
        char copy[256]{};
        strcpy_s(copy, name.c_str());
        REQUIRE(registry.RegisterSenderName(copy, false) && copy == name);
        expected.insert(name);
    };
    auto release = [&](const std::string& name) {
        verify();
        REQUIRE(expected.erase(name) && registry.ReleaseSenderName(name.c_str()));
    };
    verify();
    REQUIRE(create(peer));
    expected.insert(peer);
    verify();
    if (mode == "cpu") {
        spoutFrameCount upload;
        REQUIRE(upload.CreateAccessMutex(target.c_str()));
        abandoned(target + "_SpoutAccessMutex", [&] { return upload.CheckAccess(); });
        abandoned(list + "_mutex", [&] { Names names; return registry.GetSenderNames(&names); });
        verify();
        addName(target);
        bool staleRejected = false;
        try { inspect(target, false); }
        catch (const std::runtime_error& e) {
            staleRejected = !std::strcmp(e.what(), "Missing or inaccessible Spout sender information");
        }
        REQUIRE(staleRejected);
        char duplicate[256]{};
        strcpy_s(duplicate, peer.c_str());
        REQUIRE(!registry.RegisterSenderName(duplicate, false));
        release(target); // Also verifies the unreadable list-only entry survived.
    }
    for (int i = 1; i < capacity; ++i) addName(prefix + "-" + std::to_string(i));
    verify();
    if (mode == "cpu") REQUIRE(!create(target));
    else step("full");
    absent(target);
    for (int i = 1; i < capacity; ++i) release(prefix + "-" + std::to_string(i));
    {
        SpoutSharedMemory orphan;
        REQUIRE(orphan.Create(target.c_str(), sizeof(SharedTextureInfo)) == SPOUT_CREATE_SUCCESS);
        if (mode == "cpu") REQUIRE(!create(target));
        else step("orphan");
        verify();
        const auto info = reinterpret_cast<SharedTextureInfo*>(orphan.Lock());
        REQUIRE(info && !info->shareHandle && !info->width && !info->height);
        orphan.Unlock();
    }
    absent(target);
    if (mode == "cpu") {
        {
            CpuSender sender(target);
            sender.prepare(target, 16, 8); // High bit survives the 32-bit SDK round trip.
            REQUIRE(sender.unregister());
            absent(target);
            verify();
        }
        for (bool mismatch : {true, false}) {
            {
                CpuSender sender(target, mismatch);
                expected.insert(target);
                bool rejected = false;
                try { sender.prepare(target, 16, 8); }
                catch (const std::runtime_error& e) {
                    REQUIRE(!std::strcmp(e.what(), "Spout renamed or failed to register sender"));
                    rejected = true;
                }
                REQUIRE(rejected == mismatch);
                if (mismatch) REQUIRE(!sender.unregister());
                else {
                    SenderListGuard lock;
                    REQUIRE(lock.lock());
                    bool removed = true;
                    std::thread([&] { removed = sender.unregister(); }).join();
                    lock.unlock();
                    REQUIRE(!removed);
                }
                verify();
            }
            // Refusal must also survive the SDK destructor. Remove only the
            // simulated entry this fixture created, after checking the entire list.
            absent(target);
            release(target);
        }
        // A plain SDK instance going out of scope drops its mappings but leaves
        // the name behind, as on sudden process exit. The monitor has a reference.
        for (std::string scenario : {"live", "holder", "changed", "orphan"}) {
            {
                LiveInspection monitor;
                SpoutSharedMemory holder;
                {
                    spoutSenderNames owner;
                    char copy[256]{};
                    strcpy_s(copy, target.c_str());
                    REQUIRE(owner.CreateSender(copy, 16, 8, LongToHandle(456), 28) && copy == target);
                    expected.insert(target);
                    snapshot(registry, target, monitor);
                    if (scenario == "live") {
                        refuseRecovery(target, monitor, "mapping still in use");
                        verify();
                        SharedTextureInfo current{};
                        REQUIRE(registry.getSharedInfo(copy, &current) && current.shareHandle == 456);
                    }
                    if (scenario == "holder") REQUIRE(holder.Open(copy));
                    if (scenario == "changed") {
                        auto changed = monitor.info;
                        changed.shareHandle ^= 1;
                        REQUIRE(owner.setSharedInfo(copy, &changed));
                    }
                }
                verify();
                if (scenario == "orphan") {
                    const int occupied = std::min(4, capacity);
                    for (int i = 2; i < occupied; ++i) addName(prefix + "-zz" + std::to_string(i));
                    verify();
                    checkReducedLimit(target, occupied, capacity);
                    verify();
                    // A full list without a terminating empty slot, with the
                    // target in the middle, exercises compaction of later names.
                    for (int i = occupied; i < capacity; ++i) addName(prefix + "-zz" + std::to_string(i));
                    verify();
                    recover(target, monitor);
                    expected.erase(target);
                    verify();
                    for (int i = 2; i < capacity; ++i) release(prefix + "-zz" + std::to_string(i));
                } else if (scenario != "live") {
                    refuseRecovery(target, monitor, scenario == "holder"
                        ? "mapping still in use" : "cannot verify original mapping");
                    if (scenario == "holder") {
                        SharedTextureInfo current{};
                        REQUIRE(registry.getSharedInfo(target.c_str(), &current) && current.shareHandle == 456);
                    }
                }
                verify();
            }
            absent(target);
            if (expected.count(target)) release(target);
        }
        std::cout << "PASS CPU recovery live/holder/changed/orphan; abandoned upload/list, duplicate, full=" << capacity
                  << ", mapping rollback, peer selection, list-only, high-bit handle,"
                     " mismatched registration, release lock timeout" << std::endl;
    } else {
        addName(target);
        step("stale");
        absent(target);
        release(target);
        step("start");
        expected.insert(target);
        verify();
        SharedTextureInfo before{}, after{};
        REQUIRE(registry.getSharedInfo(target.c_str(), &before) && before.shareHandle);
        step("conflict");
        verify();
        REQUIRE(registry.getSharedInfo(target.c_str(), &after) && before.shareHandle == after.shareHandle);
        step("release");
        expected.erase(target);
        verify();
        absent(target);
        step("reacquire");
        expected.insert(target);
        verify();
        step("crash");
        expected.erase(target);
        verify();
        absent(target);
        step("recovered");
        expected.insert(target);
        verify();
        // This name and its mapping belong exclusively to this run's third child.
        REQUIRE(registry.getSharedInfo(target.c_str(), &after) && after.shareHandle);
        after.shareHandle ^= 1;
        REQUIRE(registry.setSharedInfo(target.c_str(), &after));
        step("mismatch");
        verify(); // The helper must refuse to unregister a different handle.
        absent(target);
        // Leave the mismatched entry intact. Use a separate test name for a
        // third-party reader which holds a reference past sender termination.
        const auto held = prefix + "-held";
        absent(held);
        step("reader");
        expected.insert(held);
        verify();
        {
            SpoutSharedMemory holder;
            REQUIRE(holder.Open(held.c_str()));
            REQUIRE(registry.getSharedInfo(held.c_str(), &before) && before.shareHandle);
            step("held");
            verify();
            REQUIRE(registry.getSharedInfo(held.c_str(), &after) && before.shareHandle == after.shareHandle);
        }
        absent(held);
        verify();
        // No cleanup of refused entries. The private mapping expires on exit.
    }
    if (mode == "cpu") release(peer);
    std::cout << "done" << std::endl;
    return 0;
} catch (const std::exception& error) {
    std::cerr << "SDK fixture failed: " << error.what() << std::endl;
    return 1;
}
