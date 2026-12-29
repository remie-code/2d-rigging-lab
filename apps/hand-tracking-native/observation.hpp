#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>

namespace hand {
using Id = std::uint64_t;
constexpr Id maxSafeInteger = (Id{1} << 53) - 1;
constexpr std::uint32_t maxDimension = 16384;

struct Point {
    double x, y, score;
};

struct Side {
    bool held = false; // Only fingers and hand root may be held. Arm is current.
    std::optional<Id> lastDetectedUs;
    std::array<std::optional<Point>, 3> arm;   // Shoulder, elbow, wrist
    std::array<std::optional<Point>, 21> hand; // Wrist, then thumb through little finger
};

struct Observation {
    Id generation, seq, captureUs, ageUs;
    std::uint32_t width, height;
    Side left, right; // Anatomical, unmirrored pixels
};

void validateFrame(Id seq, Id captureUs, std::uint32_t width, std::uint32_t height);

// One encoder per child generation. Failed validation never consumes a sequence number.
class Encoder {
public:
    explicit Encoder(Id generation);
    std::string line(const Observation& observation);
private:
    const Id generation_;
    Id seq_ = 0;
    Id captureUs_ = 0;
};
} // namespace hand
