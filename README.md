# PunchPeer

A new Uno Platform application for peer-to-peer field inspections and punch-list collaboration, created for UNO TANK. Inspectors and reviewers will exchange findings, annotations, and status updates through gRPC over WebRTC DataChannels.

## Local Docker workflow

The host needs only Docker. No host .NET SDK, Node, protobuf compiler, or Playwright installation is needed.

```sh
# Local CI; restores and tests the published GrpcDc NuGet package, builds Uno WASM, and runs Playwright
docker build -f Dockerfile.ci --target test -t punchpeer:ci .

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
- Local punch-list add/resolve UI is implemented. Playwright validation and real WebRTC peer integration are in progress. The current smoke test does **not** claim DataChannel or reconnect coverage.
- WASM UI threading is not supported by the current Uno bootstrapper; the blocking native GrpcDc transport requires a verified nonblocking adapter or native peer boundary.

## Design

The protobuf contract in `contracts/punch.proto` defines findings and revision acknowledgements. The current project is independent of the generated grpc-dc repositories; the published NuGet package is restored, never vendored. Next milestone: typed generation, a real DataChannel connection and two-peer Playwright interoperability.

Apache-2.0, matching [grpc-dc](https://github.com/browser-grpc/grpc-over-datachannels).
