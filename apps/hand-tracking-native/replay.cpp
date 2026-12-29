// W4 private load test. Deliberately built without camera.cpp or Media Foundation.
#define NOMINMAX
#include "live.hpp"
#include "preview.hpp"
#include "rtmw.hpp"
#include <Windows.h>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <numeric>
#include <stdexcept>
#include <thread>

namespace hand {
Id replayBeforeRun{}, replayAfterRun{}; // Written on the single inference thread.
}

namespace {
using namespace hand;
using namespace hand::live;
namespace fs = std::filesystem;

fs::path privatePath(const wchar_t* key, bool optional = false) {
    wchar_t text[32768];
    const DWORD n = GetEnvironmentVariableW(key, text, 32768);
    if (!n && optional) return {};
    if (!n || n >= 32768) throw std::runtime_error("Missing path");
    fs::path path(text);
    path.make_preferred();
    const fs::path root(LR"(C:\workspace\remie\private\hand-tracking\product)");
    auto relative = path.lexically_relative(root);
    auto it = relative.begin();
    if (it == relative.end()) throw std::runtime_error("Invalid path");
    auto area = *it++;
    if (it == relative.end()) throw std::runtime_error("Missing trial");
    auto trial = (*it++).wstring();
    const bool d = area == "D" && trial.size() == 32 &&
        trial.find_first_not_of(L"0123456789abcdefABCDEF") == std::wstring::npos;
    const bool synthetic = area == "A" && (trial == L"w4" ||
        (trial == L"w5" && relative.wstring().starts_with(LR"(A\w5\build\w4\)")));
    if (!d && !synthetic) throw std::runtime_error("Wrong trial");
    if (it == relative.end()) throw std::runtime_error("Missing file");
    for (; it != relative.end(); ++it) {
        auto part = it->wstring();
        if (part.empty() || part.back() == '.' || part.back() == ' ' ||
            part.find(L':') != std::wstring::npos) throw std::runtime_error("Invalid component");
    }
    for (auto folder = path.parent_path(); folder != folder.root_path(); folder = folder.parent_path()) {
        const DWORD attrs = GetFileAttributesW(folder.c_str());
        if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_REPARSE_POINT))
            throw std::runtime_error("Invalid directory");
    }
    return path;
}

void createOnce(const fs::path& path, const std::string& data) {
    HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) throw std::runtime_error("Cannot create report");
    DWORD written = 0;
    BOOL sent = WriteFile(file, data.data(), DWORD(data.size()), &written, nullptr);
    if (!CloseHandle(file) || !sent || written != data.size()) throw std::runtime_error("Report failed");
}

struct Duration {
    std::vector<Id> samples;
    std::string summary() {
        if (samples.empty()) return "null";
        std::sort(samples.begin(), samples.end());
        double mean = std::accumulate(samples.begin(), samples.end(), 0.0) / double(samples.size());
        return R"({"meanUs":)" + std::to_string(mean) + R"(,"p95Us":)" +
               std::to_string(samples[(95 * samples.size() - 1) / 100]) + "}";
    }
};

struct Stats {
    Id published{};
    Duration prepare, inference, decode;
    void record(Id begin, Id end) {
        prepare.samples.push_back(replayBeforeRun - begin);
        inference.samples.push_back(replayAfterRun - replayBeforeRun);
        decode.samples.push_back(end - replayAfterRun);
    }
    std::string json() {
        const auto count = inference.samples.size();
        return R"({"published":)" + std::to_string(published) +
               R"(,"inferred":)" + std::to_string(count) +
               R"(,"skipped":)" + std::to_string(published - count) +
               R"(,"preprocess":)" + prepare.summary() +
               R"(,"inference":)" + inference.summary() +
               R"(,"postprocess":)" + decode.summary() + "}\n";
    }
};

struct Timer {
    HANDLE handle = CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                                           TIMER_MODIFY_STATE | SYNCHRONIZE);
    ~Timer() { if (handle) CloseHandle(handle); }
    void until(Id deadline, std::stop_token stop) {
        while (!stop.stop_requested()) {
            const auto now = nowUs();
            if (now >= deadline) return;
            LARGE_INTEGER due;
            due.QuadPart = -10 * static_cast<LONGLONG>(std::min<Id>(10000, deadline - now));
            if (!handle || !SetWaitableTimer(handle, &due, 0, nullptr, nullptr, FALSE) ||
                WaitForSingleObject(handle, 1000) != WAIT_OBJECT_0) throw std::runtime_error("Timer");
        }
    }
};

void feed(std::stop_token stop, Latest& latest, Stats& stats, const fs::path& path,
          const fs::path& originPath) {
    if ((GetFileAttributesW(path.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT) ||
        !fs::is_regular_file(path) || fs::hard_link_count(path) != 1)
        throw std::runtime_error("Invalid input");
    std::ifstream source(path, std::ios::binary);
    Timer timer;
    Id origin = 0;
    unsigned width = 0, height = 0;
    while (!stop.stop_requested()) {
        trial::Reader reader;
        Id previous = 0, interval = 33334, seq = 0;
        while (auto frame = reader.next(source)) {
            if (frame->seq != ++seq || (seq == 1 && frame->captureUs != 0))
                throw std::runtime_error("Invalid trial sequence");
            if (!origin) {
                width = frame->width;
                height = frame->height;
                origin = nowUs();
            }
            if (width != frame->width || height != frame->height)
                throw std::runtime_error("Changed dimensions");
            if (seq > 1) interval = frame->captureUs - previous;
            previous = frame->captureUs;
            timer.until(origin + previous, stop);
            if (stop.stop_requested()) return;
            frame->seq = ++stats.published;
            frame->captureUs = origin + previous;
            if (stats.published == 1) createOnce(originPath, std::to_string(origin) + "\n");
            latest.publish(std::move(*frame));
            if (stop.stop_requested()) return;
        }
        if (!seq) throw std::runtime_error("Empty trial");
        origin += previous + interval;
        source.clear();
        source.seekg(0);
    }
}

int replay(Control& control, Id generation, const wchar_t* model) {
    const auto path = privatePath(L"HAND_REPLAY_RGB");
    const auto originPath = privatePath(L"HAND_REPLAY_ORIGIN");
    const auto statsPath = privatePath(L"HAND_REPLAY_STATS", true);
    if (fs::exists(originPath) || (!statsPath.empty() && (fs::exists(statsPath) || statsPath == originPath)))
        return 4;
    Estimator estimator(model);
    Encoder encoder(generation);
    Preview preview(control);
    Latest latest;
    Stats stats;
    control.progress = nowUs();
    std::jthread producer([&](std::stop_token stop) {
        try { feed(stop, latest, stats, path, originPath); }
        catch (...) { latest.lost(); }
    });
    int result = 0;
    while (!control.stop && !latest.failed()) {
        auto frame = latest.take(nowUs());
        if (!frame) {
            latest.wait();
            continue;
        }
        try {
            const auto begin = nowUs();
            auto obs = estimator.estimate(*frame, generation);
            const auto end = nowUs();
            stats.record(begin, end);
            if (control.stop || latest.failed()) break;
            obs.ageUs = nowUs() - obs.captureUs;
            control.output(encoder.line(obs));
            control.progress = nowUs();
            preview.offer(std::move(*frame));
        } catch (...) {
            result = 3;
            break;
        }
    }
    producer.request_stop();
    producer.join();
    if (!statsPath.empty()) createOnce(statsPath, stats.json());
    return latest.failed() ? 4 : result;
}
} // namespace

int wmain(int argc, wchar_t** argv) try {
    if (argc == 2 && std::wstring_view(argv[1]) == L"--list") {
        std::cout << R"([{"id":"replay","name":"Replay"}])" << '\n';
        return 0;
    }
    if (argc != 5 || std::wstring_view(argv[1]) != L"--camera" ||
        std::wstring_view(argv[2]) != L"replay") return 2;
    Id generation = 0;
    for (auto c : std::wstring_view(argv[3])) {
        if (c < L'0' || c > L'9') return 2;
        generation = generation * 10 + (c - L'0');
        if (generation > maxSafeInteger) return 2;
    }
    if (!generation) return 2;
    return supervise([&](Control& control) { return replay(control, generation, argv[4]); });
} catch (...) {
    return 1;
}
