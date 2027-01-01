// reader.hpp is the unmodified Phase 4 reader and self-test up to main,
// with only the isolated sender name replaced by receiver.ps1.
#include "reader.hpp"

static Pixels preview(const Pixels& src) {
    Pixels out(size_t(pitch) * height / 4);
    for (unsigned y = 0; y < height; y += 2) {
        for (unsigned x = 0; x < width; x += 2) {
            std::memcpy(out.data() + (size_t(y/2) * width/2 + x/2) * 4,
                        src.data() + size_t(y) * pitch + x * 4, 4);
        }
    }
    return out;
}

static void save(const std::vector<Pixels>& frames) {
    unsigned file = 0;
    for (const auto& pixels : frames) {
        auto path = "raw-" + std::to_string(++file) + ".rgba";
        Handle output(CreateFileA(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL, nullptr), CloseHandle);
        require(output.get() != INVALID_HANDLE_VALUE);
        DWORD written = 0;
        require(WriteFile(output.get(), pixels.data(), static_cast<DWORD>(pixels.size()), &written, nullptr)
                && written == pixels.size());
    }
}

int main(int argc, char** argv) try {
    Pixels data(size_t(pitch) * height), previous(data.size());
    if (argc == 2 && !strcmp(argv[1], "--test")) {
        selfTest();
        data[3] = data[data.size()-pitch-5] = 255;
        auto image = preview(data);
        require(image[3] == 255 && image.back() == 255 && image[7] == 0);
        return 0;
    }
    require(argc == 2 && !strcmp(argv[1], "--watch"));
    Reader reader;
    LARGE_INTEGER hz{};
    require(QueryPerformanceFrequency(&hz));
    std::cout << "{\"ready\":" << hz.QuadPart << "}" << std::endl;
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    std::string commands;
    std::vector<Pixels> frames;
    bool capture = false, sampled = false;
    const auto limit = GetTickCount64() + 140000;
    while (GetTickCount64() < limit) {
        DWORD available = 0;
        require(PeekNamedPipe(input, nullptr, 0, nullptr, &available, nullptr));
        if (available) {
            DWORD count = 0;
            char buf[128];
            require(ReadFile(input, buf, available > sizeof buf ? sizeof buf : available, &count, nullptr) && count);
            commands.append(buf, count);
            size_t end;
            while ((end = commands.find('\n')) != std::string::npos) {
                const auto line = commands.substr(0, end);
                commands.erase(0, end + 1);
                if (line == "quit") { save(frames); return 0; }
                require(line == "capture" && !capture);
                capture = true;
            }
            require(commands.size() <= 16);
        }
        Tick tick{};
        auto state = reader.poll(&data, tick);
        bool changed = false;
        unsigned file = 0;
        if (state == State::visible) {
            changed = sampled && std::memcmp(data.data(), previous.data(), data.size()) != 0;
            if (capture) {
                require(frames.size() < 1024);
                frames.push_back(preview(data));
                file = static_cast<unsigned>(frames.size());
                capture = false;
            }
            sampled = true;
            previous.swap(data);
        }
        std::cout << "{\"tick\":" << tick << ",\"connection\":" << reader.connection
            << ",\"state\":" << static_cast<unsigned>(state) << ",\"file\":" << file
            << ",\"changed\":" << (changed ? "true" : "false") << "}" << std::endl;
        require(std::cout.good());
        Sleep(8);
    }
    return 1;
} catch (...) {
    std::cerr << "Continuous read-only capture failed\n";
    return 1;
}
