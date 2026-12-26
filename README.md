# PunchPeer

A new Uno Platform application for peer-to-peer field inspections and punch-list collaboration, created for UNO TANK. Inspectors and reviewers will exchange findings, annotations, and status updates through gRPC over WebRTC DataChannels.

## Local Docker workflow

The host needs only Docker. No host .NET SDK, Node, protobuf compiler, or Playwright installation is needed.

```sh
# Full local CI: NuGet smoke, native peer, Uno WASM, Playwright UI, and real WebRTC transport
docker build -f Dockerfile.ci --target transport-test -t punchpeer:ci .

# UI-only baseline (includes the NuGet smoke test)
docker build -f Dockerfile.ci --target test -t punchpeer:ui-ci .

# Build and run the app locally
docker build -f Dockerfile.ci --target run -t punchpeer:run .
docker run --rm -p 127.0.0.1:8080:8080 punchpeer:run

# Optional official Uno documentation MCP tool
docker build -f Dockerfile.ci --target uno-docs-tool -t punchpeer:uno-docs .
docker run --rm punchpeer:uno-docs
```

Open http://localhost:8080. No remote CI workflow is configured.

## Status

- Uno Platform 7.0.22 template, .NET 10 WebAssembly UI: local publish verified.
- Published `GrpcDc` 0.58.1 NuGet package: descriptor-driven finding upsert and revision acknowledgement passed in native memory-transport smoke test.
- Uno's public documentation MCP was queried for XAML accessibility and Playwright UI testing guidance. The Docker tool reproduces the query.
- Local punch-list add, resolve, and reopen flows pass in headless Chromium using Uno’s documented accessibility activation and keyboard actions. The separate transport E2E now passes real WebRTC RPCs from two isolated Chromium contexts into the native GrpcDc NuGet review peer, followed by reconnect and stale-revision checks. Wiring these verified transport calls into the Uno UI is the next milestone.
- WASM UI threading is not supported by the current Uno bootstrapper; the blocking native GrpcDc transport requires a verified nonblocking adapter or native peer boundary.

## Local CI evidence (2026-12-26)

- Local ARM64 Docker `test` target passed with GrpcDc 0.58.1, Uno 7.0.22, .NET 10 and Playwright 1.66.0.
- Native review peer: GrpcDc 0.58.1 package over a local framed SidecarTransport; browser uses grpc-dc 0.58.1 from npm and generated JS protobuf stubs. The WebRTC connection is real, not the in-memory smoke transport. Full transport CI passed: three opened RTCDataChannels, 18 inbound and 18 outbound frames, peer update, stale revision and reconnect.
- Initial browser test timed out because Uno Skia accessibility is opt-in; after activating the documented overlay, pointer clicks were intercepted by the canvas. Keyboard actions and explicit content/status assertions pass. No GitHub Actions runs were started.

## Design

The protobuf contract in `contracts/punch.proto` defines findings and revision acknowledgements. The current project is independent of the generated grpc-dc repositories; the published NuGet package is restored, never vendored. The transport test generates typed browser stubs from the same contract and drives an actual native peer via WebRTC. Next milestone: connect the Uno UI to the tested peer, add user-facing connection/reconnect state, and complete the contest demo.

Apache-2.0, matching [grpc-dc](https://github.com/browser-grpc/grpc-over-datachannels).
