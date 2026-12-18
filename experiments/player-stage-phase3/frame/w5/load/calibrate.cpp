#include "gpu.h"
#include <pdh.h>
#include <pdhmsg.h>
#include <iomanip>

// Compare the two counters only for the supplied Unity process, outside the
// measurement window. Never open a wildcard GPU Engine counter.
int main(int argc, char** argv) {
    if (argc != 2) return 1;
    const DWORD pid = std::stoul(argv[1]);
    const Target unity{pid, "unity", OpenProcess(PROCESS_QUERY_INFORMATION | SYNCHRONIZE, FALSE, pid)};
    PDH_HQUERY query{};
    if (!unity.process || PdhOpenQueryW(nullptr, 0, &query)) return 2;
    struct Counter { Node node; PDH_HCOUNTER handle; std::string before; };
    std::vector<Counter> counters;
    for (const auto& node : gpuNodes()) {
        if (node.index != 0) continue;
        wchar_t path[256];
        swprintf_s(path, L"\\GPU Engine(pid_%lu_luid_0x%08x_0x%08x_phys_0_eng_0_engtype_3D)\\Utilization Percentage",
                   pid, unsigned(node.adapter.HighPart), unsigned(node.adapter.LowPart));
        PDH_HCOUNTER handle{};
        if (!PdhAddEnglishCounterW(query, path, 0, &handle))
            counters.push_back({node, handle, {}});
    }
    if (counters.empty() || PdhCollectQueryData(query)) return 3;
    LARGE_INTEGER start{}, end{}, frequency{};
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&start);
    for (auto& counter : counters) counter.before = gpuTimes(unity, {counter.node});
    Sleep(3000);
    if (WaitForSingleObject(unity.process, 0) != WAIT_TIMEOUT || PdhCollectQueryData(query)) return 4;
    QueryPerformanceCounter(&end);
    for (auto& counter : counters) {
        const auto after = gpuTimes(unity, {counter.node});
        PDH_FMT_COUNTERVALUE value{};
        if (counter.before.empty() || after.empty() ||
            PdhGetFormattedCounterValue(counter.handle, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100, nullptr, &value) ||
            (value.CStatus != PDH_CSTATUS_VALID_DATA && value.CStatus != PDH_CSTATUS_NEW_DATA)) continue;
        std::cout << start.QuadPart << ',' << end.QuadPart << ',' << frequency.QuadPart << ','
                  << counter.before << ',' << after << ',' << std::setprecision(12) << value.doubleValue << '\n';
    }
    PdhCloseQuery(query);
    CloseHandle(unity.process);
}
