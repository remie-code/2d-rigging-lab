// Standalone W1 observation only. Never link this into the player.
#include <windows.h>
#include <cstdio>
#include <string>
#include <vector>

int wmain(int argc, wchar_t** argv) {
    if (argc != 3) return 1;
    const std::wstring name = argv[1];
    if (name.find(L"RiggingLab-Stage-test-") != 0 || name.size() > 81) return 2;
    const std::wstring key = name + L"_SpoutAccessMutex";
    LARGE_INTEGER hz;
    if (!QueryPerformanceFrequency(&hz)) return 3;
    struct Sample { long long ticks; bool acquired; };
    std::vector<Sample> samples;
    samples.reserve(32000);
    const auto start = GetTickCount64();
    HANDLE mutex = nullptr;
    timeBeginPeriod(1);
    while (GetTickCount64() - start < 60000) {
        Sleep(2);
        HANDLE mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, name.c_str());
        if (!mapping) {
            if (mutex) break;
            continue;
        }
        CloseHandle(mapping);
        if (!mutex) mutex = OpenMutexW(SYNCHRONIZE | MUTEX_MODIFY_STATE, FALSE, key.c_str());
        if (!mutex) continue;
        LARGE_INTEGER now;
        QueryPerformanceCounter(&now);
        DWORD result = WaitForSingleObject(mutex, 0);
        if ((result == WAIT_OBJECT_0 || result == WAIT_ABANDONED) && !ReleaseMutex(mutex)) return 4;
        if (result != WAIT_OBJECT_0 && result != WAIT_TIMEOUT) return 5;
        samples.push_back({now.QuadPart, result == WAIT_OBJECT_0});
    }
    timeEndPeriod(1);
    if (mutex) CloseHandle(mutex);
    FILE* file = nullptr;
    if (samples.empty() || _wfopen_s(&file, argv[2], L"wx")) return 6;
    std::fprintf(file, "qpcTicks,qpcFrequency,acquired\n");
    for (auto s : samples) std::fprintf(file, "%lld,%lld,%d\n", s.ticks, hz.QuadPart, s.acquired);
    return std::fclose(file) != 0;
}
