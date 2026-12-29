#pragma once
#include "trial_stream.hpp"
#include <atomic>
#include <condition_variable>
#include <functional>
#include <mutex>
#include <span>

namespace hand::live {
using Frame = trial::Frame;
Id nowUs();
Frame rgb32(Id seq, Id stamp, unsigned width, unsigned height, int stride,
            std::span<const std::uint8_t> bytes);

class Latest {
public:
    void publish(Frame frame);
    void lost();
    bool failed();
    std::optional<Frame> take(Id now);
    void wait();
private:
    std::mutex mutex_;
    std::condition_variable ready_;
    std::optional<Frame> pending_;
    Id nextUs_ = 0;
    bool lost_ = false;
};

// Run blocking work on one thread. Keep a bounded cancellation path independent
// of driver, inference and stdout progress.
struct Control {
    std::atomic<bool> stop{false};
    std::atomic<Id> progress{0};
    std::atomic<Id> previewSince{0};
    void output(const std::string& line);
};
int supervise(const std::function<int(Control&)>& run);
} // namespace hand::live
