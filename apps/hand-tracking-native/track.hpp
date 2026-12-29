#pragma once
#include "observation.hpp"

namespace hand {
class Track {
public:
    void update(Side& side, Id captureUs, unsigned width, unsigned height);
private:
    std::optional<Side> prior_;
    Id lastTime_ = 0;
    std::array<bool, 4> blocked_{};
};
} // namespace hand
