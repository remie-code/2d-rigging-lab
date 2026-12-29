#include "live.hpp"
#include "preview.hpp"
#include <iostream>
#include "track.hpp"
#include <chrono>
#include <stdexcept>
#include <thread>

namespace {
using namespace hand;
using namespace hand::live;
void check(bool test) {
    if (!test) throw std::runtime_error("Test failed");
}

Side detected(double x = 100) {
    Side side{};
    side.arm[0] = Point{x, 0, .8};
    side.hand.fill(Point{x, 100, .7});
    return side;
}

void tracking() {
    Track track;
    Side first = detected();
    for (int i = 0; i < 10; ++i) first.hand[i]->score = .69;
    for (int i = 0; i < 5; ++i) first.hand[i]->y = -1;
    track.update(first, 0, 640, 480);
    check(!first.held && first.lastDetectedUs == 0);
    Side next{};
    next.arm[0] = Point{102, 0, .6};
    track.update(next, 75000, 640, 480);
    check(next.held && next.lastDetectedUs == 0 && next.hand[0]->y == -1);
    check(next.arm[0]->x > 100 && next.arm[0]->x < 102);
    Side missing{};
    track.update(missing, 75001, 640, 480);
    check(!missing.held && !missing.hand[0] && !missing.lastDetectedUs);
    for (int test = 0; test < 3; ++test) {
        auto rejected = detected();
        if (test == 0) rejected.hand[20].reset();
        if (test == 1) for (int i = 0; i < 11; ++i) rejected.hand[i]->score = .69;
        if (test == 2) for (int i = 0; i < 6; ++i) rejected.hand[i]->y = 480;
        track.update(rejected, 100000 + test, 640, 480);
        check(!rejected.lastDetectedUs && !rejected.hand[0]);
    }
    Side fresh = detected();
    track.update(fresh, 200000, 640, 480);
    Side jump = detected(400);
    track.update(jump, 230000, 640, 480);
    check(jump.held && jump.arm[0]->x == 100);
    Side confirmed = detected(400);
    track.update(confirmed, 260000, 640, 480);
    check(!confirmed.held && confirmed.arm[0]->x > 100 && confirmed.hand[0]->x > 100);
    Side afterPause = detected(200);
    track.update(afterPause, 460001, 640, 480);
    check(afterPause.hand[0]->x == 200);
}

void queueAndColor() {
    const std::uint8_t padded[] = {3,2,1,0,9,9, 6,5,4,0};
    auto first = rgb32(1, 0, 1, 2, 6, padded);
    auto second = rgb32(2, 1, 1, 2, -6, padded);
    check(first.rgb == std::vector<std::uint8_t>{1,2,3,4,5,6});
    check(second.rgb == std::vector<std::uint8_t>{4,5,6,1,2,3});
    for (int stride : {0, 2, 7, -7}) {
        try { rgb32(1, 0, 1, 2, stride, padded); }
        catch (const std::invalid_argument&) { continue; }
        check(false);
    }
    Latest latest;
    latest.publish(first);
    latest.publish(second);
    check(latest.take(0)->seq == 2 && !latest.take(1));
    latest.publish(first);
    check(!latest.take(33333) && latest.take(33334)->seq == 1);
    latest.publish(second);
    latest.lost();
    latest.publish(first);
    check(latest.failed() && !latest.take(70000));
}
} // namespace

int main(int argc, char** argv) try {
    if (argc == 1) {
        tracking();
        queueAndColor();
        return 0;
    }
    if (std::string(argv[1]) == "clock") {
        std::cout << nowUs() << std::endl;
        return 0;
    }
    return supervise([&](Control& control) {
        const std::string mode = argv[1];
        control.progress = nowUs();
        control.output("ready\n");
        if (mode == "preview") {
            Preview preview(control);
            for (Id i = 1; !control.stop; ++i) {
                Frame frame{i, nowUs(), 1280, 720, {}};
                frame.rgb.resize(1280 * 720 * 3, 128);
                preview.offer(std::move(frame));
                control.output(std::to_string(i) + (control.previewSince ? " on\n" : " off\n"));
                control.progress = nowUs();
                std::this_thread::sleep_for(std::chrono::milliseconds(30));
            }
            return 0;
        }
        if (mode == "blocked") control.output(std::string(1 << 20, 'x'));
        if (mode == "driver") std::this_thread::sleep_for(std::chrono::seconds(8));
        while (!control.stop) std::this_thread::sleep_for(std::chrono::milliseconds(2));
        return 0;
    });
} catch (...) {
    return 1;
}
