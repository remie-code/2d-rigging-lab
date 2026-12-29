#include "trial_stream.hpp"

#include <fcntl.h>
#include <io.h>
#include <iostream>
#include <limits>
#include <sstream>
#include <stdexcept>

namespace {
using namespace hand;
void check(bool condition) {
    if (!condition) throw std::runtime_error("Contract test failed");
}

template<class Test>
void rejects(Test test) {
    try {
        test();
    } catch (const std::invalid_argument&) {
        return;
    }
    throw std::runtime_error("Invalid observation accepted");
}

Observation fixture() {
    Observation obs{1, 2, 1000000, 25000, 640, 480, {}, {}};
    for (auto* side : {&obs.left, &obs.right}) {
        const double x = side == &obs.left ? 430 : 210;
        side->held = side == &obs.right;
        side->lastDetectedUs = side->held ? 966667 : obs.captureUs;
        side->arm = {Point{x, 245, .9}, Point{x + 25, 285, .9}, Point{x, 170, .9}};
        side->hand[0] = side->arm[2];
        for (int i = 0; i < 20; ++i)
            side->hand[i + 1] = Point{x - 20 + 10 * (i / 4), 154.0 - 12 * (i % 4), .9};
    }
    return obs;
}

void invalidCases() {
    rejects([] { Encoder invalid(0); });
    rejects([] { Encoder invalid(maxSafeInteger + 1); });
    Encoder encoder(1);
    auto invalid = [&](auto change) {
        auto obs = fixture();
        change(obs);
        rejects([&] { encoder.line(obs); });
    };
    invalid([](auto& o) { o.seq = 0; });
    invalid([](auto& o) { o.generation = 2; });
    invalid([](auto& o) { o.seq = maxSafeInteger + 1; });
    invalid([](auto& o) { o.captureUs = maxSafeInteger + 1; });
    invalid([](auto& o) { o.ageUs = maxSafeInteger + 1; });
    invalid([](auto& o) { o.width = 0; });
    invalid([](auto& o) { o.height = maxDimension + 1; });
    invalid([](auto& o) { o.right.lastDetectedUs = o.captureUs; });
    invalid([](auto& o) { o.right.lastDetectedUs = o.captureUs + 1; });
    invalid([](auto& o) { o.right.lastDetectedUs.reset(); });
    invalid([](auto& o) { o.left.lastDetectedUs = o.captureUs - 1; });
    invalid([](auto& o) { o.left.lastDetectedUs.reset(); });
    invalid([](auto& o) { o.left.hand = {}; });
    invalid([](auto& o) { o.right = {}; o.right.held = true; });
    for (double value : {std::numeric_limits<double>::infinity(),
                         std::numeric_limits<double>::quiet_NaN(), -1000001., 1000001.}) {
        invalid([=](auto& o) { o.left.arm[0]->x = value; });
        invalid([=](auto& o) { o.right.hand[20]->y = value; });
        invalid([=](auto& o) { o.right.hand[0]->score = value; });
    }
    invalid([](auto& o) { o.left.arm[2]->score = 0; });
    invalid([](auto& o) { o.left.hand[0]->score = -0.01; });
    auto obs = fixture();
    std::cout << encoder.line(obs); // Invalid attempts above must not consume seq.
    rejects([&] { encoder.line(obs); });
    obs.seq = 1;
    rejects([&] { encoder.line(obs); });
    obs = {1, 3, 999999, 0, 1, 1, {}, {}};
    rejects([&] { encoder.line(obs); });
    obs.captureUs = 1000000;
    std::cout << encoder.line(obs); // Equal capture time allowed on the product wire.
}

void partial() {
    Encoder encoder(maxSafeInteger);
    Observation obs{maxSafeInteger, 1, 0, maxSafeInteger, maxDimension, 1, {}, {}};
    obs.right.hand[20] = Point{-1e6, 1e6, 1e6};
    obs.right.lastDetectedUs = 0;
    std::cout << encoder.line(obs);
    obs.seq = maxSafeInteger;
    obs.captureUs = maxSafeInteger;
    obs.right.held = true;
    std::cout << encoder.line(obs);
}

void rgbOrder() {
    const char input[] = "\1\0\0\0\0\0\0\0" "\0\0\0\0\0\0\0\0"
                         "\2\0\0\0" "\2\0\0\0" "\1\2\3\4\5\6\7\10\11\12\13\14";
    std::istringstream stream(std::string(input, sizeof(input) - 1));
    trial::Reader reader;
    const auto frame = reader.next(stream);
    check(frame && frame->width == 2 && frame->height == 2);
    check(frame->rgb == std::vector<std::uint8_t>{1,2,3,4,5,6,7,8,9,10,11,12});
    check(!reader.next(stream));
    // The oversized header must be rejected before attempting to read its payload.
    std::string huge(input, 24);
    huge[16] = 0;
    huge[17] = 16; // 4096
    huge[20] = 113;
    huge[21] = 8; // 2161
    std::istringstream invalid(huge);
    rejects([&] { trial::Reader{}.next(invalid); });
}
} // namespace

int main() try {
    check(_setmode(_fileno(stdout), _O_BINARY) != -1);
    invalidCases();
    partial();
    rgbOrder();
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
