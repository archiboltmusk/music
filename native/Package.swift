// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "BitChordNative",
    platforms: [
        .macOS(.v14),
        .iOS(.v17),
        .watchOS(.v10)
    ],
    products: [
        .library(
            name: "BitChordNative",
            targets: ["BitChordNative"]
        )
    ],
    targets: [
        .target(
            name: "BitChordNative",
            path: ".",
            exclude: [
                "analyzer",
                "ffmpeg",
                "onnxruntime",
                "third_party/README.md"
            ],
            sources: [
                "loopmix/loop_mix_renderer.cpp",
                "capi/bitchord_core.cpp"
            ],
            publicHeadersPath: "capi/include",
            cxxSettings: [
                .headerSearchPath("."),
                .headerSearchPath("third_party"),
                .unsafeFlags(["-std=c++17"])
            ]
        )
    ],
    cxxLanguageStandard: .cxx17
)
