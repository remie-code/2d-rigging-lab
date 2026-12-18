#include "gpu.h"
#include <pdh.h>
#include <pdhmsg.h>
#include <iomanip>
#include <cmath>

struct Engine {
    Node node;
    PDH_HCOUNTER counter;
    size_t index;
    bool read(double& percent) const {
        PDH_FMT_COUNTERVALUE value{};
        if (PdhGetFormattedCounterValue(counter, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100, nullptr, &value) ||
            (value.CStatus != PDH_CSTATUS_VALID_DATA && value.CStatus != PDH_CSTATUS_NEW_DATA)) return false;
        percent = value.doubleValue;
        return std::isfinite(percent) && percent >= 0;
    }
};

// Only the explicit Unity PID, and only the exact 3D engine checked in calibration.
int main(int argc, char** argv) try {
    if (argc != 2) return 1;
    const DWORD pid = std::stoul(argv[1]);
    const Target unity{pid, "unity", OpenProcess(PROCESS_QUERY_INFORMATION | SYNCHRONIZE, FALSE, pid)};
    PDH_HQUERY query{};
    if (!unity.process || PdhOpenQueryW(nullptr, 0, &query)) throw std::runtime_error("Cannot open Unity or PDH");
    std::vector<Engine> engines;
    const auto nodes = gpuNodes();
    size_t adapter = 0;
    for (const auto& node : nodes) {
        if (node.index != 0) continue;
        wchar_t path[256];
        swprintf_s(path, L"\\GPU Engine(pid_%lu_luid_0x%08x_0x%08x_phys_0_eng_0_engtype_3D)\\Utilization Percentage",
                   pid, unsigned(node.adapter.HighPart), unsigned(node.adapter.LowPart));
        PDH_HCOUNTER handle{};
        if (!PdhAddEnglishCounterW(query, path, 0, &handle))
            engines.push_back({node, handle, adapter});
        ++adapter;
    }
    if (engines.empty() || PdhCollectQueryData(query)) throw std::runtime_error("Missing Unity 3D counters");
    Sleep(1000);
    if (PdhCollectQueryData(query)) throw std::runtime_error("Missing Unity engine sample");
    const Engine* selected = nullptr;
    for (const auto& engine : engines) {
        double percent{};
        if (!engine.read(percent) || percent == 0) continue;
        if (selected) throw std::runtime_error("Ambiguous Unity 3D engine");
        selected = &engine;
    }
    if (!selected) throw std::runtime_error("No active Unity 3D engine");

    LARGE_INTEGER frequency{};
    QueryPerformanceFrequency(&frequency);
    auto sample = [&](bool first) {
        if (WaitForSingleObject(unity.process, 0) != WAIT_TIMEOUT)
            throw std::runtime_error("Unity exited during measurement");
        double percent{};
        if (!first && (PdhCollectQueryData(query) || !selected->read(percent)))
            throw std::runtime_error("Lost Unity 3D counter");
        LARGE_INTEGER tick{};
        QueryPerformanceCounter(&tick);
        const std::string raw = gpuTimes(unity, {selected->node});
        if (raw.empty()) throw std::runtime_error("Lost Unity node running time");
        std::cout << tick.QuadPart << ',' << frequency.QuadPart << ',' << pid << ','
                  << selected->index << ',' << raw << ',';
        if (!first) std::cout << std::setprecision(12) << percent;
        std::cout << std::endl;
    };
    std::cout << "tick,frequency,pid,adapter,runningTime,pdhPct\n";
    sample(true);
    HANDLE stop = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!stop) throw std::runtime_error("Cannot create stop event");
    std::thread([stop] { std::cin.get(); SetEvent(stop); }).detach();
    while (WaitForSingleObject(stop, 1000) == WAIT_TIMEOUT) sample(false);
    Sleep(50); // Avoid the same PDH collection timestamp if stop follows a poll.
    sample(false);
    PdhCloseQuery(query);
    CloseHandle(unity.process);
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << std::endl;
    return 1;
}
