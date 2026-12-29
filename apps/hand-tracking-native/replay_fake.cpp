// Linked only into replay-test.exe. No camera, GPU, model, or ORT.
#include "rtmw.hpp"
#include "live.hpp"
#include <chrono>
#include <thread>

namespace hand {
extern Id replayBeforeRun, replayAfterRun;
struct Estimator::Impl {};
Estimator::Estimator(const wchar_t*) {}
Estimator::~Estimator() = default;
Observation Estimator::estimate(const trial::Frame& f, Id generation) {
    replayBeforeRun = live::nowUs();
    std::this_thread::sleep_for(std::chrono::milliseconds(45));
    replayAfterRun = live::nowUs();
    Observation obs{generation, f.seq, f.captureUs, 0, f.width, f.height, {}, {}};
    obs.left.arm[0] = Point{double(f.rgb.at(0)), 0, 1};
    return obs;
}
} // namespace hand
