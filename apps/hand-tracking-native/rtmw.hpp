#pragma once
#include "trial_stream.hpp"
#include <memory>

namespace hand {
class Estimator {
public:
    explicit Estimator(const wchar_t* modelPath);
    ~Estimator();
    Observation estimate(const trial::Frame& frame, Id generation);
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
} // namespace hand
