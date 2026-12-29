#include "rtmw.hpp"
#include <fcntl.h>
#include <io.h>
#include <iostream>

int wmain(int argc, wchar_t** argv) try {
    if (argc != 2 || _setmode(_fileno(stdin), _O_BINARY) == -1 ||
        _setmode(_fileno(stdout), _O_BINARY) == -1) return 1;
    hand::Estimator estimator(argv[1]);
    hand::trial::Reader reader;
    hand::Encoder encoder(1);
    std::cout.exceptions(std::ios::badbit | std::ios::failbit);
    while (const auto frame = reader.next(std::cin))
        std::cout << encoder.line(estimator.estimate(*frame, 1)) << std::flush;
    return 0;
} catch (const std::exception&) {
    std::cerr << "RTMW trial failed\n";
    return 1;
}
