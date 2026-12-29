#pragma once
#include "live.hpp"
#include <thread>

namespace hand::live {
// One in-flight image at most. No queued capture while the preview pipe is blocked.
class Preview {
public:
    explicit Preview(Control& control);
    ~Preview();
    void offer(Frame&& frame);
private:
    void write();
    Control& control_;
    std::mutex mutex_;
    std::condition_variable ready_;
    bool closing_ = false;
    bool busy_ = false;
    Id nextUs_ = 0;
    std::optional<Frame> image_;
    std::thread writer_;
};
} // namespace hand::live
