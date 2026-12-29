#include "observation.hpp"

#include <charconv>
#include <cmath>
#include <stdexcept>

namespace hand {
namespace {
void require(bool valid) {
    if (!valid) throw std::invalid_argument("Invalid hand observation");
}

template<typename Number>
void number(std::string& json, Number value) {
    char text[64];
    const auto result = std::to_chars(text, text + sizeof(text), value);
    if (result.ec != std::errc{}) throw std::length_error("Number too long");
    json.append(text, result.ptr);
}

template<std::size_t Count>
void points(std::string& json, const std::array<std::optional<Point>, Count>& values) {
    json += '[';
    for (std::size_t i = 0; i < Count; ++i) {
        if (i) json += ',';
        const auto& point = values[i];
        if (!point) {
            json += "null";
            continue;
        }
        require(std::abs(point->x) <= 1e6 && std::abs(point->y) <= 1e6 &&
                point->score > 0 && point->score <= 1e6);
        json += R"({"x":)";
        number(json, point->x);
        json += R"(,"y":)";
        number(json, point->y);
        json += R"(,"score":)";
        number(json, point->score);
        json += '}';
    }
    json += ']';
}

void side(std::string& json, const Side& value, Id captureUs) {
    bool detected = false;
    for (const auto& p : value.hand) detected |= p.has_value();
    require(detected == value.lastDetectedUs.has_value());
    if (value.held) {
        require(detected && *value.lastDetectedUs < captureUs);
    } else if (detected) {
        require(*value.lastDetectedUs == captureUs);
    }
    json += R"({"held":)";
    json += value.held ? "true" : "false";
    json += R"(,"lastDetectedUs":)";
    if (detected) number(json, *value.lastDetectedUs);
    else json += "null";
    json += R"(,"arm":)";
    points(json, value.arm);
    json += R"(,"hand":)";
    points(json, value.hand);
    json += '}';
}
} // namespace

void validateFrame(Id seq, Id captureUs, std::uint32_t width, std::uint32_t height) {
    require(seq > 0 && seq <= maxSafeInteger && captureUs <= maxSafeInteger);
    require(width > 0 && width <= maxDimension && height > 0 && height <= maxDimension);
}

Encoder::Encoder(Id generation) : generation_(generation) {
    require(generation > 0 && generation <= maxSafeInteger);
}

std::string Encoder::line(const Observation& obs) {
    validateFrame(obs.seq, obs.captureUs, obs.width, obs.height);
    require(obs.generation == generation_ && obs.ageUs <= maxSafeInteger);
    require(obs.seq > seq_ && obs.captureUs >= captureUs_);
    std::string json = R"({"version":1,"generation":)";
    number(json, obs.generation);
    json += R"(,"seq":)";
    number(json, obs.seq);
    json += R"(,"captureUs":)";
    number(json, obs.captureUs);
    json += R"(,"ageUs":)";
    number(json, obs.ageUs);
    json += R"(,"width":)";
    number(json, obs.width);
    json += R"(,"height":)";
    number(json, obs.height);
    json += R"(,"left":)";
    side(json, obs.left, obs.captureUs);
    json += R"(,"right":)";
    side(json, obs.right, obs.captureUs);
    json += '}';
    if (json.size() > 16 * 1024) throw std::length_error("Observation too large");
    json += '\n';
    seq_ = obs.seq;
    captureUs_ = obs.captureUs;
    return json;
}
} // namespace hand
