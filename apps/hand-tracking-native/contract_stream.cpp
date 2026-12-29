// W1 protocol test double. No inference and no device access.
#include "trial_stream.hpp"

#include <fcntl.h>
#include <io.h>
#include <iostream>

int main() try {
    if (_setmode(_fileno(stdin), _O_BINARY) == -1 ||
        _setmode(_fileno(stdout), _O_BINARY) == -1) return 1;
    hand::trial::Reader reader;
    hand::Encoder encoder(1);
    std::cout.exceptions(std::ios::badbit | std::ios::failbit);
    while (const auto frame = reader.next(std::cin)) {
        const hand::Observation missing{1, frame->seq, frame->captureUs, 0,
                                        frame->width, frame->height, {}, {}};
        std::cout << encoder.line(missing) << std::flush;
    }
    return 0;
} catch (const std::exception&) {
    std::cerr << "Trial input or output failed\n";
    return 1;
}
