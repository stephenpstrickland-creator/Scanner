// swift-tools-version:5.7
// Unit tests for the app's pure logic (ios/Engine): `cd ios && swift test` on a Mac or in GitHub Actions.
// The app itself is built from project.yml; this package only exists for the tests.
import PackageDescription

let package = Package(
    name: "ScannerEngine",
    platforms: [.macOS(.v12)],
    targets: [
        .target(name: "ScannerEngine", path: "Engine"),
        .testTarget(name: "ScannerEngineTests", dependencies: ["ScannerEngine"], path: "EngineTests"),
    ]
)
