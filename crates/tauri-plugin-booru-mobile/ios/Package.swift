// swift-tools-version:5.3

import PackageDescription

let package = Package(
  name: "tauri-plugin-booru-mobile",
  platforms: [
    .macOS(.v11),
    .iOS(.v15),
  ],
  products: [
    .library(
      name: "tauri-plugin-booru-mobile",
      type: .static,
      targets: ["tauri-plugin-booru-mobile"]
    )
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "tauri-plugin-booru-mobile",
      dependencies: [
        .byName(name: "Tauri")
      ],
      path: "Sources"
    )
  ]
)
