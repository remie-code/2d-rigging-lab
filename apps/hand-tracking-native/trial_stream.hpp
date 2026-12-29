#pragma once

#include "observation.hpp"

#include <istream>
#include <vector>

namespace hand::trial {
struct Frame {
    Id seq, captureUs;
    std::uint32_t width, height;
    std::vector<std::uint8_t> rgb;
};

// Offline trials only. One instance per stream. A malformed frame aborts the trial.
class Reader {
public:
    std::optional<Frame> next(std::istream& input);
private:
    Id seq_ = 0;
    Id captureUs_ = 0;
};
} // namespace hand::trial
