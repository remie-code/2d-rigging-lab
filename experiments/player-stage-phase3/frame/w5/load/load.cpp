#include "gpu.h"

static ULONGLONG count(FILETIME time) {
    return (ULONGLONG(time.dwHighDateTime) << 32) | time.dwLowDateTime;
}

int main(int argc, char** argv) try {
    if (argc < 4 || argc % 2 != 0) return 1;
    const std::string mode = argv[1];
    if (mode != "cpu" && mode != "gpu") return 1;
    std::vector<Target> targets;
    for (int i = 2; i < argc; i += 2) {
        DWORD pid = std::stoul(argv[i]);
        HANDLE handle = OpenProcess(PROCESS_QUERY_INFORMATION | SYNCHRONIZE, FALSE, pid);
        if (!handle) throw std::runtime_error("Cannot open PID " + std::to_string(pid));
        targets.push_back({pid, argv[i+1], handle});
    }
    targets.push_back({GetCurrentProcessId(), "monitor", GetCurrentProcess()});
    const auto nodes = mode == "gpu" ? gpuNodes() : std::vector<Node>{};
    LARGE_INTEGER freq{};
    QueryPerformanceFrequency(&freq);
    auto sample = [&] {
        LARGE_INTEGER now{};
        FILETIME utc{};
        QueryPerformanceCounter(&now);
        GetSystemTimePreciseAsFileTime(&utc);
        std::ostringstream csv;
        for (const auto& target : targets) {
            FILETIME created{}, ended{}, kernel{}, user{};
            PROCESS_MEMORY_COUNTERS_EX mem{};
            if (WaitForSingleObject(target.process, 0) != WAIT_TIMEOUT ||
                !GetProcessTimes(target.process, &created, &ended, &kernel, &user) ||
                !GetProcessMemoryInfo(target.process, reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&mem), sizeof(mem)))
                throw std::runtime_error("Incomplete PID " + std::to_string(target.pid));
            csv << now.QuadPart << ',' << freq.QuadPart << ',' << count(utc)/10000 - 11644473600000ULL
                << ',' << target.pid << ',' << target.role << ',' << count(kernel) + count(user)
                << ',' << mem.WorkingSetSize << ',' << mem.PrivateUsage << ',' << gpuTimes(target, nodes) << '\n';
        }
        std::cout << csv.str() << std::flush;
    };
    std::cout << "tick,frequency,utcMs,pid,role,cpu100ns,workingSetBytes,privateBytes,gpu100ns\n";
    sample();
    HANDLE stop = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!stop) throw std::runtime_error("Cannot create stop event");
    std::thread([stop] { std::cin.get(); SetEvent(stop); }).detach();
    while (WaitForSingleObject(stop, 1000) == WAIT_TIMEOUT) sample();
    sample();
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << std::endl;
    return 1;
}
