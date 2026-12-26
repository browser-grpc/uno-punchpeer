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

Open http://localhost:8080 for the local UI. The full transport/peer test runs both browsers and the native peer inside Docker, where ICE candidates are reachable. A host/external browser needs a reachable UDP endpoint or TURN for real DataChannel connections; HTTP alone does not carry WebRTC traffic. No remote CI workflow is configured.

## Status

- Uno Platform 7.0.22 template, .NET 10 WebAssembly UI: local publish verified.
- Published `GrpcDc` 0.58.1 NuGet package: descriptor-driven finding upsert and revision acknowledgement passed in native memory-transport smoke test.
- Uno's public documentation MCP was queried for XAML accessibility and Playwright UI testing guidance. The Docker tool reproduces the query.
- Local punch-list add, resolve, and reopen flows pass in headless Chromium using Uno’s documented accessibility activation and keyboard actions. The separate transport E2E now passes real WebRTC RPCs from two isolated Chromium contexts into the native GrpcDc NuGet review peer, followed by reconnect and stale-revision checks. The Uno UI is now wired to those verified transport calls: two independent browser UIs create/resolve findings and synchronize through the native review peer. A real offline reload uses Uno’s PWA service worker and IndexedDB-backed outbox, preserving locally edited findings across reload and syncing on reconnect.
- WASM UI threading is not supported by the current Uno bootstrapper; the blocking native GrpcDc transport requires a verified nonblocking adapter or native peer boundary.

## Local CI evidence (2026-12-26)

- Local ARM64 Docker `test` target passed with GrpcDc 0.58.1, Uno 7.0.22, .NET 10 and Playwright 1.66.0.
- Native review peer: GrpcDc 0.58.1 package over a local framed SidecarTransport; browser uses grpc-dc 0.58.1 from npm and generated JS protobuf stubs. The WebRTC connection is real, not the in-memory smoke transport. Full transport CI passed: three opened RTCDataChannels, 18 inbound and 18 outbound frames, peer update, stale revision and reconnect.
- Full two-browser **Uno UI/PWA** E2E passed: create finding on first device, resolve on second, force browser offline, reload cached app, create a new offline draft, reload again to prove IndexedDB durability, reconnect and synchronize. Three RTCDataChannels; 63 inbound / 61 outbound opaque frames on the pre-photo baseline. Photo-enhanced gate also passed with 3 channels and 63 inbound / 60 outbound opaque frames. Uno’s own generated service worker and app manifest are used (not a competing worker). Test inputs are synthetic.
- Initial browser test timed out because Uno Skia accessibility is opt-in; after activating the documented overlay, pointer clicks were intercepted by the canvas. Keyboard actions and explicit content/status assertions pass. No GitHub Actions runs were started.

## Design

The protobuf contract in `contracts/punch.proto` defines findings and revision acknowledgements. The current project is independent of the generated grpc-dc repositories; the published NuGet package is restored, never vendored. The transport test generates typed browser stubs from the same contract and drives an actual native peer via WebRTC. Photo capture/import and single defect marker are implemented. Images are browser-canvas encoded as bounded 40,000-character JPEG payloads, without original metadata; the marker uses normalized coordinates. Full two-viewport E2E verifies importing/marking evidence on desktop, receiving and decoding it on a mobile-sized browser, resolving and retaining it through offline reload. Next milestone: responsive visual polish and contest demo. Current demo is a local unauthenticated workspace with an in-memory native review peer; browser findings and outbox are durable in IndexedDB. No production deployment or Internet exposure is implied.

Apache-2.0, matching [grpc-dc](https://github.com/browser-grpc/grpc-over-datachannels).

See [development evidence](docs/PROGRESS.md) for dated verification and remaining scope.
