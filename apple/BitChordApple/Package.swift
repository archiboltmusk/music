// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "BitChordApple",
    platforms: [
        .macOS(.v15),
        .iOS(.v17),
        .watchOS(.v10)
    ],
    products: [
        .library(
            name: "BitChordCore",
            targets: ["BitChordCore"]
        ),
        .library(
            name: "BitChordAppleUI",
            targets: ["BitChordAppleUI"]
        ),
        .executable(
            name: "BitChordMac",
            targets: ["BitChordMac"]
        )
    ],
    dependencies: [
        .package(path: "../../native")
    ],
    targets: [
        .target(
            name: "BitChordCore",
            dependencies: [
                .product(name: "BitChordNative", package: "native")
            ]
        ),
        .target(
            name: "BitChordAppleUI",
            dependencies: ["BitChordCore"]
        ),
        .executableTarget(
            name: "BitChordMac",
            dependencies: ["BitChordCore", "BitChordAppleUI"]
        ),
        .testTarget(
            name: "BitChordCoreTests",
            dependencies: ["BitChordCore"]
        )
    ]
)
