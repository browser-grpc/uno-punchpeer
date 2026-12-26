# PunchPeer

A new Uno Platform application for peer-to-peer field inspections and punch-list collaboration. The goal is to let inspectors and reviewers exchange findings, annotations and status updates with gRPC over WebRTC DataChannels.

## Engineering goals

- Uno Platform cross-platform C# UI; browser WebAssembly first.
- Consume the published `GrpcDc` NuGet package, not a vendored runtime.
- Protobuf contracts and genuine DataChannel transport.
- All build, test, tooling and app-run commands live in `Dockerfile.ci`. Host prerequisites: Docker only.
- Verify two independent peers with Playwright, including bidirectional updates and reconnect behavior.
- Keep the application independent of the generated grpc-dc repositories.

## Status

New UNO TANK contest project. Implementation and interoperability validation are in progress.
