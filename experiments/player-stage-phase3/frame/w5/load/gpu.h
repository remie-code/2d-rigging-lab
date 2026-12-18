#pragma once
#include <windows.h>
#include <psapi.h>
#include <d3dkmthk.h>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

struct Target { DWORD pid; std::string role; HANDLE process; };
struct Node { LUID adapter; ULONG index; };

// Enumerate adapters once, never enumerate processes or query per-system load.
static std::vector<Node> gpuNodes() {
    D3DKMT_ENUMADAPTERS adapters{};
    if (D3DKMTEnumAdapters(&adapters) < 0) return {};
    std::vector<Node> result;
    bool complete = true;
    for (ULONG i = 0; i < adapters.NumAdapters; ++i) {
        const auto& adapter = adapters.Adapters[i];
        D3DKMT_QUERYSTATISTICS stats{};
        stats.Type = D3DKMT_QUERYSTATISTICS_ADAPTER;
        stats.AdapterLuid = adapter.AdapterLuid;
        if (D3DKMTQueryStatistics(&stats) < 0) complete = false;
        else for (ULONG n = 0; n < stats.QueryResult.AdapterInformation.NodeCount; ++n)
            result.push_back({adapter.AdapterLuid, n});
        D3DKMT_CLOSEADAPTER close{adapter.hAdapter};
        if (D3DKMTCloseAdapter(&close) < 0) complete = false;
    }
    if (!complete) result.clear();
    return result;
}

static std::string gpuTimes(const Target& target, const std::vector<Node>& nodes) {
    std::ostringstream times;
    for (const Node& node : nodes) {
        D3DKMT_QUERYSTATISTICS stats{};
        stats.Type = D3DKMT_QUERYSTATISTICS_PROCESS_NODE;
        stats.AdapterLuid = node.adapter;
        stats.hProcess = target.process;
        stats.QueryProcessNode.NodeId = node.index;
        if (D3DKMTQueryStatistics(&stats) < 0) return {};
        auto time = stats.QueryResult.ProcessNodeInformation.RunningTime.QuadPart;
        if (time < 0) return {};
        if (times.tellp() > 0) times << '|';
        times << time;
    }
    return times.str();
}
