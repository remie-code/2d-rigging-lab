#include "track.hpp"
#include <algorithm>
#include <complex>
#include <stdexcept>

namespace hand {
namespace {
using XY = std::complex<double>;
XY xy(const std::optional<Point>& p) { return {p->x, p->y}; }
void movePoint(Point& p, XY pos) { p.x = pos.real(); p.y = pos.imag(); }

XY smooth(XY previous, XY value, double dt, double scale, double slow, double fast) {
    if (dt > .2) return value;
    if (dt <= 0) return previous;
    const double speed = std::abs(value - previous) / (scale * dt);
    const double mix = speed * speed / (1 + speed * speed);
    const double tau = fast + (slow - fast) * (1 - mix);
    return previous + (value - previous) * (-std::expm1(-dt / tau));
}

double palm(const Side& side) {
    XY bases{};
    for (int i : {5, 9, 13, 17}) bases += xy(side.hand[i]);
    return std::abs(bases / 4.0 - xy(side.hand[0]));
}

bool detected(const Side& side, unsigned width, unsigned height) {
    // With 21 valid points, median >= .70 iff at least 11 scores reach .70.
    int inside = 0, confident = 0;
    for (const auto& p : side.hand) {
        if (!p) return false;
        if (p->x >= 0 && p->x < width && p->y >= 0 && p->y < height) ++inside;
        if (p->score >= .70) ++confident;
    }
    return inside >= 16 && confident >= 11;
}
} // namespace

void Track::update(Side& side, Id stamp, unsigned width, unsigned height) {
    if (stamp < lastTime_) throw std::invalid_argument("Capture time reversed");
    const double dt = prior_ ? (stamp - lastTime_) / 1e6 : 0;
    lastTime_ = stamp;
    auto jumped = [&](int index, XY delta) {
        const bool block = 0 < dt && dt < .09 && std::abs(delta) > width * (.12 + dt * 2)
                           && !blocked_[index];
        blocked_[index] = block;
        return block;
    };
    constexpr double params[][3] = {{.40, .125, .026}, {.65, .10, .018}, {.80, .074, .012}};
    for (int i = 0; i < 3; ++i) {
        auto& p = side.arm[i];
        if (!prior_ || !p || !prior_->arm[i]) continue;
        const auto& old = prior_->arm[i];
        if (jumped(i, xy(p) - xy(old))) {
            p = old;
        } else {
            const auto [scale, slow, fast] = params[i];
            movePoint(*p, smooth(xy(old), xy(p), dt, width * scale, slow, fast));
        }
    }
    const bool history = prior_ && prior_->lastDetectedUs.has_value();
    bool present = detected(side, width, height);
    if (history && present && 0 < dt && dt < .09)
        present = !jumped(3, xy(side.hand[0]) - xy(prior_->hand[0]));
    side.held = false;
    if (present) {
        side.lastDetectedUs = stamp;
        if (history && dt <= .2) {
            const XY prev = xy(prior_->hand[0]), raw = xy(side.hand[0]);
            const XY wrist = smooth(prev, raw, dt, width * .8, .074, .012);
            const double radius = std::max({palm(side), palm(*prior_), width * .04});
            for (int i = 0; i < 21; ++i) {
                const double scale = radius * (i % 4 == 1 ? 3 : 4);
                const XY delta = smooth(xy(prior_->hand[i]) - prev, xy(side.hand[i]) - raw,
                                        dt, scale, .077, .013);
                movePoint(*side.hand[i], wrist + delta);
            }
        }
    } else if (history && stamp > *prior_->lastDetectedUs && stamp - *prior_->lastDetectedUs <= 75000) {
        side.hand = prior_->hand;
        side.lastDetectedUs = prior_->lastDetectedUs;
        side.held = true;
    } else {
        side.hand = {};
        side.lastDetectedUs.reset();
    }
    prior_ = side;
}
} // namespace hand
