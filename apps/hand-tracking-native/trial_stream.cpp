#include "trial_stream.hpp"

#include <bit>
#include <cstring>
#include <stdexcept>

namespace hand::trial {
namespace {
template<class T>
T littleEndian(const char* input) {
    static_assert(std::endian::native == std::endian::little);
    T value;
    std::memcpy(&value, input, sizeof(value));
    return value;
}
} // namespace

std::optional<Frame> Reader::next(std::istream& input) {
    char header[24];
    if (!input.read(header, sizeof(header))) {
        if (input.eof() && !input.bad() && !input.gcount()) return std::nullopt;
        throw std::runtime_error("Incomplete trial header");
    }
    Frame frame{littleEndian<Id>(header), littleEndian<Id>(header + 8),
                littleEndian<std::uint32_t>(header + 16),
                littleEndian<std::uint32_t>(header + 20), {}};
    validateFrame(frame.seq, frame.captureUs, frame.width, frame.height);
    if (frame.seq <= seq_ || (seq_ && frame.captureUs <= captureUs_))
        throw std::invalid_argument("Out-of-order trial");
    const auto pixels = std::size_t(frame.width) * frame.height;
    if (pixels > 4096 * 2160) throw std::invalid_argument("Trial image too large");
    frame.rgb.resize(3 * pixels);
    if (!input.read(reinterpret_cast<char*>(frame.rgb.data()), frame.rgb.size()))
        throw std::runtime_error("Incomplete RGB frame");
    seq_ = frame.seq;
    captureUs_ = frame.captureUs;
    return frame;
}
} // namespace hand::trial
