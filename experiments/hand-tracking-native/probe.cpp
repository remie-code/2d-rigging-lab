// Windows x64, W0 offline test only. Binary pipes carry the pinned model and public RGB frames.
#define NOMINMAX
#include <onnxruntime_cxx_api.h>
#include <dml_provider_factory.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <vector>

using Clock = std::chrono::steady_clock;
using Bytes = std::vector<unsigned char>;
constexpr int W = 192, H = 256, N = 133;
using Points = std::array<double, N * 3>;

int readSize(int limit) {
    int value;
    std::cin.read(reinterpret_cast<char*>(&value), sizeof(value));
    if (value < 1 || value > limit) throw std::runtime_error("Invalid size");
    return value;
}

Bytes readBytes(size_t length) {
    Bytes data(length);
    std::cin.read(reinterpret_cast<char*>(data.data()), length);
    return data;
}

template<class Buffer>
void writeBuffer(const Buffer& values) {
    std::cout.write(reinterpret_cast<const char*>(values.data()), values.size() * sizeof(values[0]));
}

struct Frame {
    int w = readSize(4096), h = readSize(4096);
    Bytes rgb = readBytes(w * h * 3);
    double scale = std::min(double(W) / w, double(H) / h) / 1.25;
    double dx = (W - w * scale) / 2, dy = (H - h * scale) / 2;

    int sample(int x, int y, int c) const {
        if (x < 0 || x >= w || y < 0 || y >= h) return 0;
        return rgb[(y * w + x) * 3 + c];
    }

    // Reproduce cv2.warpAffine's float32 transform, 10-bit coordinates,
    // 5-bit linear interpolation, zero border and uint8 rounding.
    void prepare(float* out) const {
        constexpr float mean[] = {123.675f, 116.28f, 103.53f};
        constexpr float stddev[] = {58.395f, 57.12f, 57.375f};
        const double inv = 1.0 / float(scale);
        const int offset = int(std::nearbyint(-float(dx) * inv * 1024));
        for (int j = 0; j < H; ++j) {
            int v = (int(std::nearbyint((j - double(float(dy))) * inv * 1024)) + 16) >> 5;
            int y = v >> 5, fy = v & 31;
            for (int i = 0; i < W; ++i) {
                int u = (offset + int(std::nearbyint(i * inv * 1024)) + 16) >> 5;
                int x = u >> 5, fx = u & 31;
                for (int c = 0; c < 3; ++c) {
                    int top = sample(x, y, c) * (32 - fx) + sample(x + 1, y, c) * fx;
                    int bottom = sample(x, y + 1, c) * (32 - fx) + sample(x + 1, y + 1, c) * fx;
                    int pixel = (top * (32 - fy) + bottom * fy + 512) >> 10;
                    out[(c * H + j) * W + i] = (pixel - mean[c]) / stddev[c];
                }
            }
        }
    }

    Points decode(const std::vector<Ort::Value>& result) const {
        Points points{};
        for (int axis = 0; axis < 2; ++axis) {
            const auto info = result[axis].GetTensorTypeAndShapeInfo();
            const int width = 2 * (axis ? H : W);
            if (info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT ||
                info.GetShape() != std::vector<int64_t>{1, N, width})
                throw std::runtime_error("Unexpected SimCC layout");
            const auto data = result[axis].GetTensorData<float>();
            for (int i = 0; i < N; ++i) {
                auto row = data + i * width;
                auto best = std::max_element(row, row + width);
                points[3 * i + axis] = ((best - row) / 2.0 - (axis ? dy : dx)) / scale;
                double& score = points[3 * i + 2];
                score = axis ? std::min(score, double(*best)) : *best;
                // score <= 0 denotes missing in the pipe, never an observation.
            }
        }
        return points;
    }
};

int main() try {
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    std::cin.exceptions(std::ios::badbit | std::ios::failbit);
    std::cout.exceptions(std::ios::badbit | std::ios::failbit);
    int device = readSize(64) - 1;
    auto model = readBytes(readSize(256 << 20));
    int count = readSize(12);
    if (count < 2) throw std::runtime_error("Expected benchmark frame");
    std::vector<Frame> frames(count);
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "rtmw");
    Ort::SessionOptions options;
    options.SetIntraOpNumThreads(4).AddConfigEntry("session.intra_op.allow_spinning", "0");
    options.DisableMemPattern().SetExecutionMode(ORT_SEQUENTIAL).EnableProfiling(L"native");
    const OrtDmlApi* dml = nullptr;
    Ort::ThrowOnError(Ort::GetApi().GetExecutionProviderApi(
        "DML", ORT_API_VERSION, reinterpret_cast<const void**>(&dml)));
    Ort::ThrowOnError(dml->SessionOptionsAppendExecutionProvider_DML(options, device));
    Ort::Session session(env, model.data(), model.size(), options);
    if (session.GetInputCount() != 1 || session.GetOutputCount() != 2)
        throw std::runtime_error("Unexpected input/output count");
    Ort::AllocatorWithDefaultOptions allocator;
    auto inputName = session.GetInputNameAllocated(0, allocator);
    auto xName = session.GetOutputNameAllocated(0, allocator);
    auto yName = session.GetOutputNameAllocated(1, allocator);
    const char* inputs[] = {inputName.get()};
    const char* outputs[] = {xName.get(), yName.get()};
    std::vector<float> buffer(3 * W * H);
    const int64_t shape[] = {1, 3, H, W};
    auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    auto input = Ort::Value::CreateTensor<float>(memory, buffer.data(), buffer.size(), shape, 4);
    auto infer = [&] { return session.Run(Ort::RunOptions{nullptr}, inputs, &input, 1, outputs, 2); };
    frames[0].prepare(buffer.data());
    infer();
    auto profile = session.EndProfilingAllocated(allocator);
    std::cerr << profile.get() << '\n';
    for (const auto& frame : frames) {
        frame.prepare(buffer.data());
        writeBuffer(buffer);
        writeBuffer(frame.decode(infer()));
    }
    // Frame 0 is black. Benchmark only frame 1 (the fixed 720p public fixture).
    for (int i = -10; i < 100; ++i) {
        const auto t0 = Clock::now();
        frames[1].prepare(buffer.data());
        const auto t1 = Clock::now();
        auto result = infer();
        const auto t2 = Clock::now();
        auto points = frames[1].decode(result);
        const auto t3 = Clock::now();
        if (i >= 0) {
            using Ms = std::chrono::duration<double, std::milli>;
            writeBuffer(std::array<double, 3>{Ms(t1-t0).count(), Ms(t2-t1).count(), Ms(t3-t2).count()});
            writeBuffer(points);
        }
    }
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
