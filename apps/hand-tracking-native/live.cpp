#define NOMINMAX
#include "live.hpp"
#include <Windows.h>
#include <chrono>
#include <stdexcept>
#include <thread>

namespace hand::live {
Id nowUs() {
    static const Id frequency = [] {
        LARGE_INTEGER value;
        QueryPerformanceFrequency(&value);
        return Id(value.QuadPart);
    }();
    LARGE_INTEGER counter;
    QueryPerformanceCounter(&counter);
    const Id ticks = counter.QuadPart;
    return (ticks / frequency) * 1000000 + (ticks % frequency) * 1000000 / frequency;
}

Frame rgb32(Id seq, Id stamp, unsigned width, unsigned height, int stride,
            std::span<const std::uint8_t> bytes) {
    validateFrame(seq, stamp, width, height);
    const auto pitch = static_cast<size_t>(std::abs(static_cast<long long>(stride)));
    if (pitch < 4 * width || bytes.size() < pitch * (height - 1) + width * 4 ||
        size_t(width) * height > 4096 * 2160) throw std::invalid_argument("Invalid RGB32 layout");
    Frame frame{seq, stamp, width, height, {}};
    frame.rgb.resize(size_t(width) * height * 3);
    auto out = frame.rgb.data();
    for (unsigned y = 0; y < height; ++y) {
        auto pixel = bytes.data() + pitch * (stride < 0 ? height - 1 - y : y);
        for (unsigned x = 0; x < width; ++x, pixel += 4) {
            *out++ = pixel[2];
            *out++ = pixel[1];
            *out++ = pixel[0];
        }
    }
    return frame;
}

void Latest::publish(Frame frame) {
    std::lock_guard lock(mutex_);
    if (!lost_) pending_ = std::move(frame);
    ready_.notify_one();
}

void Latest::lost() {
    std::lock_guard lock(mutex_);
    lost_ = true;
    pending_.reset();
    ready_.notify_one();
}

bool Latest::failed() {
    std::lock_guard lock(mutex_);
    return lost_;
}

std::optional<Frame> Latest::take(Id now) {
    std::lock_guard lock(mutex_);
    if (!pending_ || now < nextUs_) return std::nullopt;
    nextUs_ = now + 33334; // No catch-up bursts after a slow inference.
    auto value = std::move(pending_);
    pending_.reset();
    return value;
}

void Latest::wait() {
    std::unique_lock lock(mutex_);
    ready_.wait_for(lock, std::chrono::milliseconds(5));
}

void Control::output(const std::string& line) {
    DWORD written = 0;
    if (!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), line.data(), DWORD(line.size()), &written, nullptr)
        || written != line.size()) throw std::runtime_error("Output unavailable");
}

namespace {
bool stopping(HANDLE input, Control& control) {
    DWORD available = 0;
    if (!PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr)) return true;
    if (!available) return false;
    char commands[128];
    DWORD count = 0;
    if (!ReadFile(input, commands, (std::min)(available, DWORD(sizeof(commands))), &count, nullptr))
        return true;
    for (DWORD i = 0; i < count; ++i) {
        if (commands[i] == 'P') control.previewSince = nowUs();
        else if (commands[i] == 'p') control.previewSince = 0;
        else return true;
    }
    return false;
}
}

int supervise(const std::function<int(Control&)>& run) {
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    if (GetFileType(input) != FILE_TYPE_PIPE ||
        GetFileType(GetStdHandle(STD_OUTPUT_HANDLE)) != FILE_TYPE_PIPE) return 2;
    Control control;
    if (stopping(input, control)) return 0;
    int result = 1;
    const Id start = nowUs();
    std::thread worker([&] {
        try { result = run(control); }
        catch (...) { result = 1; }
    });
    HANDLE thread = worker.native_handle();
    Id stoppingAt = 0;
    int failure = 0;
    while (WaitForSingleObject(thread, 10) == WAIT_TIMEOUT) {
        const Id now = nowUs(), progress = control.progress.load();
        if (!stoppingAt) {
            if (progress ? now > progress + 2000000 : now > start + 30000000)
                failure = 5;
            if (!failure && !stopping(input, control)) continue;
            stoppingAt = now;
            control.previewSince = 0;
            control.stop = true;
        }
        CancelSynchronousIo(thread);
        // Emergency exit for an unresponsive in-process driver. This is a dedicated
        // disposable process. Never terminate the parent or another process.
        if (now > stoppingAt + 1500000) TerminateProcess(GetCurrentProcess(), 6);
    }
    worker.join();
    return stoppingAt ? failure : result;
}
} // namespace hand::live
