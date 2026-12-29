#define NOMINMAX
#include "rtmw.hpp"
#include "track.hpp"
#include <onnxruntime_cxx_api.h>
#include <dml_provider_factory.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <bcrypt.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <fstream>
#include <filesystem>
#include <string_view>

namespace hand {
namespace {
constexpr int W = 192, H = 256, N = 133;
using Points = std::array<double, N * 3>;

struct Image {
    int w, h;
    const std::vector<std::uint8_t>& rgb;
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
                if (!std::isfinite(*best)) throw std::runtime_error("Invalid SimCC result");
                points[3 * i + axis] = ((best - row) / 2.0 - (axis ? dy : dx)) / scale;
                double& score = points[3 * i + 2];
                score = axis ? std::min(score, double(*best)) : *best;
            }
        }
        return points;
    }
};


std::vector<unsigned char> verifiedModel(const wchar_t* path) {
    constexpr unsigned size = 128976616;
    constexpr std::array<unsigned char, 32> expected = {
        0x68,0xdb,0x32,0x6c,0x5c,0x6f,0x32,0x73,0x45,0x6f,0x80,0x3e,0xae,0x0f,0xaf,0x54,
        0x40,0x47,0x83,0x69,0xf2,0xc3,0xee,0x67,0x25,0x8d,0x2f,0x36,0x51,0x2e,0x8d,0x76};
    std::ifstream file(std::filesystem::path(path), std::ios::binary | std::ios::ate);
    if (!file || file.tellg() != std::streampos(size)) throw std::runtime_error("Missing model");
    std::vector<unsigned char> data(size);
    file.seekg(0);
    std::array<unsigned char, 32> hash{};
    if (!file.read(reinterpret_cast<char*>(data.data()), size) ||
        BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, data.data(), size, hash.data(), 32) ||
        hash != expected) throw std::runtime_error("Model mismatch");
    return data;
}

int adapter() {
    using Microsoft::WRL::ComPtr;
    ComPtr<IDXGIFactory1> factory;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) throw std::runtime_error("DXGI");
    int selected = -1;
    SIZE_T memory = 0;
    for (int i = 0; ; ++i) {
        ComPtr<IDXGIAdapter1> gpu;
        const HRESULT result = factory->EnumAdapters1(i, &gpu);
        if (result == DXGI_ERROR_NOT_FOUND) break;
        DXGI_ADAPTER_DESC1 desc{};
        if (FAILED(result) || FAILED(gpu->GetDesc1(&desc))) throw std::runtime_error("Adapter");
        if (!(desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) &&
            (selected < 0 || desc.DedicatedVideoMemory > memory)) {
            selected = i;
            memory = desc.DedicatedVideoMemory;
        }
    }
    if (selected < 0) throw std::runtime_error("No hardware adapter");
    return selected;
}

// Pinned ORT 1.22.0 logs its node placement at verbose level. Check it in memory,
// without persisting a profile or forwarding model and device details to stderr.
void ORT_API_CALL placement(void* state, OrtLoggingLevel, const char*, const char*,
                            const char*, const char* message) {
    if (std::string_view(message).find("placed on [DmlExecutionProvider]") != std::string_view::npos)
        static_cast<std::atomic_bool*>(state)->store(true);
}
} // namespace

struct Estimator::Impl {
    std::atomic_bool placed{false};
    Ort::Env env{ORT_LOGGING_LEVEL_VERBOSE, "hand", placement, &placed};
    Ort::Session session{nullptr};
    std::string inputName, xName, yName;
    std::vector<float> buffer = std::vector<float>(3 * W * H);
    Track left, right;

    explicit Impl(const wchar_t* path) {
        env.DisableTelemetryEvents();
        auto model = verifiedModel(path);
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(4).AddConfigEntry("session.intra_op.allow_spinning", "0");
        options.DisableMemPattern().SetExecutionMode(ORT_SEQUENTIAL).SetLogSeverityLevel(0);
        const OrtDmlApi* dml = nullptr;
        Ort::ThrowOnError(Ort::GetApi().GetExecutionProviderApi(
            "DML", ORT_API_VERSION, reinterpret_cast<const void**>(&dml)));
        Ort::ThrowOnError(dml->SessionOptionsAppendExecutionProvider_DML(options, adapter()));
        session = Ort::Session(env, model.data(), model.size(), options);
        if (!placed || session.GetInputCount() != 1 || session.GetOutputCount() != 2)
            throw std::runtime_error("DirectML placement or layout unavailable");
        Ort::AllocatorWithDefaultOptions allocator;
        inputName = session.GetInputNameAllocated(0, allocator).get();
        xName = session.GetOutputNameAllocated(0, allocator).get();
        yName = session.GetOutputNameAllocated(1, allocator).get();
    }

    Points run(const Image& image) {
        image.prepare(buffer.data());
        const char* inputs[] = {inputName.c_str()};
        const char* outputs[] = {xName.c_str(), yName.c_str()};
        const int64_t shape[] = {1, 3, H, W};
        auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
        auto input = Ort::Value::CreateTensor<float>(memory, buffer.data(), buffer.size(), shape, 4);
        return image.decode(session.Run(Ort::RunOptions{nullptr}, inputs, &input, 1, outputs, 2));
    }
};

Estimator::Estimator(const wchar_t* path) : impl_(std::make_unique<Impl>(path)) {}
Estimator::~Estimator() = default;

Observation Estimator::estimate(const trial::Frame& frame, Id generation) {
    const auto& [seq, stamp, width, height, rgb] = frame;
    validateFrame(seq, stamp, width, height);
    if (rgb.size() != size_t(width) * height * 3) throw std::invalid_argument("RGB layout");
    const auto points = impl_->run({int(width), int(height), rgb});
    auto point = [&](int i) -> std::optional<Point> {
        auto p = points.data() + 3 * i;
        if (p[2] <= 0) return std::nullopt;
        return Point{p[0], p[1], p[2]};
    };
    auto side = [&](int index, Track& track) {
        Side result;
        for (int i = 0; i < 3; ++i) result.arm[i] = point(5 + index + 2 * i);
        for (int i = 0; i < 21; ++i) result.hand[i] = point(91 + 21 * index + i);
        track.update(result, stamp, width, height);
        return result;
    };
    return {generation, seq, stamp, 0, width, height, side(0, impl_->left), side(1, impl_->right)};
}
} // namespace hand
