# PunchPeer

An offline-ready Uno Platform application for field inspections and punch-list collaboration, created for UNO TANK. Inspectors and reviewers exchange findings, marked photo evidence, and status updates through gRPC over WebRTC DataChannels, with explicit conflict resolution and a Git-backed revision history.

![PunchPeer first screen, synthetic inspection data](docs/contest/first-screen.png)

## UNO TANK materials

- [Screen collage (v3)](https://github.com/browser-grpc/uno-punchpeer/blob/e9f58f27d21788a34d0840ef724547ae05f31625/docs/contest/punchpeer-screen-collage-v3.png) — synthetic inspection screens.
- [App-only demo video (v3, 86.08 seconds, MP4)](https://raw.githubusercontent.com/browser-grpc/uno-punchpeer/e9f58f27d21788a34d0840ef724547ae05f31625/docs/contest/punchpeer-demo-v3.mp4) — includes the offline conflict-resolution journey and the actual iOS/Android simulator review.

Both use synthetic data; there is no hosted live demo.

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
- Initial browser test timed out because Uno Skia accessibility is opt-in; after activating the documented overlay, pointer clicks were intercepted by the canvas. Keyboard actions and explicit content/status assertions pass. Responsive gate passed with three opened channels, 63 inbound and 61 outbound frames. No GitHub Actions runs were started.

## Design

The protobuf contract in `contracts/punch.proto` defines findings and revision acknowledgements. The current project is independent of the generated grpc-dc repositories; the published NuGet package is restored, never vendored. The transport test generates typed browser stubs from the same contract and drives an actual native peer via WebRTC. Photo capture/import and single defect marker are implemented. Images are browser-canvas encoded as bounded 40,000-character JPEG payloads, without original metadata; the marker uses normalized coordinates. The verified responsive UI uses desktop side-by-side cards and a stacked phone layout, plus original app branding, icon and splash. The Playwright contexts explicitly use 1024×900 and 390×844 viewports; geometry assertions check the layouts. The test imports a synthetic photo, marks it with an actual canvas pointer click, receives and decodes it on the phone-sized browser, resolves it and retains it through offline reload. A keyboard-accessible center-marker option remains available. The contest demo is recorded and the optional HTTPS test remains separate. Current demo is a local unauthenticated workspace; browser findings and outbox are durable in IndexedDB. The native review peer uses a local Git/protobuf event journal; the recording and isolated UI gate use fresh disposable Git-backed synthetic workspaces. No production deployment or Internet exposure is implied.

Apache-2.0, matching [grpc-dc](https://github.com/browser-grpc/grpc-over-datachannels).

See [development evidence](docs/PROGRESS.md) for dated verification and remaining scope.

## Offline readiness and demo

The app now checks the actual Uno static cache, including fonts, bridge and manifest, before reporting `Offline ready`. The strengthened CI verifies cached fonts and normalized persisted marker coordinates (758, 630 versus target 760, 630). Full local suite passed: three WebRTC channels, 60 inbound and 58 outbound frames in the two-UI gate. See [90-second demo plan](docs/DEMO.md).

## Optional guarded HTTPS E2E

The separate `tunnel-test` image is opt-in and does not launch a tunnel during any build. It uses Cloudflare's official `cloudflared` 2026.12.1 image. In the runtime test, a fresh random access cookie gates all HTTP requests (including signaling and app assets); the test validates rejection of unauthenticated HTTP and uses only a new synthetic workspace. The tunnel process is stopped in cleanup. Never use this target for real findings or credentials.

```sh
docker build -f Dockerfile.ci --target tunnel-test -t punchpeer:tunnel-ci .
# Explicitly starts a temporary publicly routed, access-guarded HTTPS origin:
docker run --rm punchpeer:tunnel-ci
```

The image build and unchanged isolated transport suite passed locally, including access-guard predicate checks. The guarded public HTTPS runtime has been exercised: unauthenticated access rejected and authenticated access permitted through the temporary TLS origin. Full guarded browser E2E subsequently passed with authenticated worker asset requests, real WebRTC, marked photo evidence, offline reload, conflict-free reconnect, and Git history. The post-relay-integration local HTTPS regression also passed (three channels, 60 inbound/62 outbound frames). TLS verification stays enabled with the CA bundle from the pinned official cloudflared image. Cloudflare transports HTTP/signaling, not browser WebRTC UDP; both test browsers and peer are in the same container. This is not a remote-ICE/TURN proof. See [Cloudflare Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

## Reproducible demo capture (earlier private review)

```sh
docker build -f Dockerfile.ci --target demo-capture -t punchpeer:demo-capture .
docker create --name punchpeer-demo punchpeer:demo-capture
docker start -a punchpeer-demo
docker cp punchpeer-demo:/artifacts/demo/. ./demo-artifacts
docker rm punchpeer-demo
```

The target records both actual Uno browser UIs during the same full E2E journey. FFmpeg trims startup and aligns the two recordings by their timestamps into one app-only silent H.264 MP4; the standalone screenshots are captured after the journey. The updated recording passed with the Git history and actual competing offline edit/explicit reconciliation, producing a 73.08-second 1414×900 app-only video. The Docker capture workflow also creates a 1478×1864 four-screen collage using the unchanged screenshots. The recording verifies the complete journey fits inside the 90-second limit; it does not silently truncate the ending. This earlier 73.08-second capture and its collage were private review artifacts. The public v3 contest materials linked above are a separate approved cut, including actual mobile simulator evidence. Both use synthetic data; no hosted demo.

## Durable native reviewer: Git as the event log

The local `run` target defaults to a bare repository at `/data/workspace.git`. Use a dedicated Docker volume to retain it across container replacement:

```sh
docker build -f Dockerfile.ci --target run -t punchpeer:run .
docker run --rm -p 127.0.0.1:8080:8080 -v punchpeer-review:/data punchpeer:run
```

- `refs/heads/workspace` is a linear commit chain, one accepted event per commit. Exact replays and conflicts do **not** create commits. `event.pb` encodes the versioned finding metadata and optimistic base revision from `contracts/journal.proto`. The JPEG is a raw Git blob, referenced by object ID and retained as `photo.jpg` in the event tree. Repeated status edits reuse the same object rather than embedding another base64 photo.
- `checkpoint.pb` exists only at the checkpoint boundary; default **100 accepted events**, configurable via `PUNCHPEER_CHECKPOINT_INTERVAL` (1–10,000). Restart recovers from the newest checkpoint, replays following events and reconstructs evidence blobs. With a constant interval of 100, at most 99 subsequent event payloads need replay; Git commit metadata is traversed to locate the checkpoint. CI intentionally uses interval 2.
- Blob and commit objects are written before Git's compare-and-swap `update-ref` advances the branch, and only then is in-memory state published and the RPC acknowledged. The process configures Git's committed-object/ref fsync setting. Only one writer process should use each repository; no remotes or pushes of findings. This verifies process-restart recovery, not a power-loss or adversarial multi-writer guarantee.
- The native Docker build runs `protoc --csharp_out` for the versioned persistence schema and restores the official Google.Protobuf 3.37.1 runtime. The RPC schema remains `contracts/punch.proto`, with the published GrpcDc NuGet peer and browser runtime unchanged.
- `PUNCHPEER_REPOSITORY` overrides the local bare repository path. The prior JSON workspace format is not silently migrated or deleted: if a legacy workspace is detected before opening a new Git journal, startup fails with a clear message. Use a fresh synthetic workspace for this prototype or arrange an explicit migration.

The transport gate opens five real browser WebRTC channels across three native peer processes. It first restarts after event 1 (before any checkpoint), then restarts after event 3 (checkpoint 2 plus later event replay); exact evidence and status survive both. It verifies sparse checkpoints, identical JPEG object IDs across revisions, rejection of stale writes without commits, a fourth event/checkpoint after restart, no remotes, and `git fsck --full`.

See [Git atomic update-ref documentation](https://git-scm.com/docs/git-update-ref) and [Google.Protobuf](https://www.nuget.org/packages/Google.Protobuf/3.37.1).

## Concurrent offline edits

The protobuf finding now carries `base_revision`, and the native ACK explicitly reports whether the update was accepted. The native peer checks the base against its current revision and requires exactly the next revision, while accepting exact idempotent replay. When a disconnected inspector reconnects after a conflicting reviewer edit, the Uno app preserves the unmerged local change in IndexedDB. A conflict card shows the current reviewer version and provides two choices: **Use reviewer version** or **Keep my change** (a new optimistic edit). The app does not automatically overwrite either version. The local CI drives two independent browser UIs through both resolution choices, including a real offline reload that retains the unmerged edit, and checks their persisted final revision. This is a protocol change within the prototype; rebuild the browser and native peer together.

## Inspector-visible Git audit history

`History` is a read-only protobuf server-streaming RPC. It takes a finding ID and bounded limit and returns actual accepted journal events, their base and resulting revisions, status, and full Git commit object IDs. The Uno reviewer opens a revision history card to inspect the sequence, with a short commit ID linking the visible workflow to native journal evidence. The UI can refresh over WebRTC while connected; it does not modify the branch. The full two-UI and conflict gates now use disposable Git-backed workspaces rather than an in-memory reviewer, and the transport test compares returned commit IDs with the actual Git branch. The conflict test asserts exactly six branch commits for its six accepted mutations; rejected writes and discarding a local edit do not add events. See [schema evolution guidance](contracts/README.md).

## Failure-mode end-to-end coverage

The `transport-test` target includes a separate resilience gate on a disposable Git workspace. A synthetic ref lock forces the native Git update-ref commit to fail after writing objects but before publishing the branch. The actual Uno inspector retains the pending local edit and disconnects, the other inspector sees the original revision, and the branch head and event count are unchanged. Then the test abruptly terminates only its own native peer process while the second browser is connected. That inspector detects the outage, reloads offline, creates and reloads a durable draft, reconnects to a fresh native process on the same Git journal, and both inspectors converge. Exactly three accepted commits remain and Git fsck passes. This is a local deterministic failure-boundary and abrupt process-outage test, not a physical power-loss guarantee.

The bounded larger-workspace E2E performs 130 accepted writes over real browser DataChannels (120 findings plus ten updates), checks a complete streamed list, exactly one checkpoint at the normal 100th event, a single JPEG object shared by thirteen event trees, and restarts into a fresh browser to verify the exact checkpoint-plus-30-event-tail state. Git integrity also passes. The fixture is a correctness test, not a production throughput benchmark.

## Opt-in WebKit engine E2E

```sh
docker build -f Dockerfile.ci --target webkit-test -t punchpeer:webkit-ci .
docker run --rm punchpeer:webkit-ci
```

The isolated runtime installs Playwright's official WebKit Linux ARM64 browser/dependencies inside the temporary test container, not on the host. The same two-UI journey runs with a desktop WebKit context and a 390×844 mobile-emulated iPhone user agent, touch and mobile mode. The local Mac mini run passed WebKit 27.2 (Playwright 1.66.0, browser revision 2405), including actual WebRTC channels to the Git-backed native NuGet peer, photo import and marker, offline reload and durable draft, reconnect, and streamed history. Persisted marker 755/626 against target 760/630; 3 channels, 87/82 frames. The usual Chromium gate also passed. This is Safari-engine compatibility, not a booted iOS Simulator or physical iPhone test. See [Playwright browser guidance](https://playwright.dev/docs/browsers).


## Local synthetic TURN/TCP mobile demonstration

For environments that expose Docker host TCP but not UDP (including the tested Colima SSH port forwarder), the optional synthetic runner reuses the upstream pinned `dc-relay` paired rendezvous adapter. It exercises the same GrpcDc NuGet peer and npm browser API; it does not introduce a custom transport or expose real workspace data.

```sh
docker build -f Dockerfile.ci --target paired-relay-run -t punchpeer:relay-demo .
docker run --rm --name punchpeer-relay-demo \\
  -p 127.0.0.1:18082:8080 -p 127.0.0.1:3478:3478/tcp \\
  punchpeer:relay-demo
```

Open http://127.0.0.1:18082 and select **Connect review peer**. The app tries a direct rendezvous channel first, then reports **Connected • WebRTC via TURN** if the paired relay is used. The runner refuses legacy or existing persistent workspaces and creates a temporary synthetic journal. Don't publish its ports beyond loopback, mount real data, or treat it as a production authentication boundary. Stop it after the demo.

Verified on a booted iPhone 16 Pro Safari (iOS 18.5) and Android API 35 Chromium 162: iOS created a synthetic photo finding with a defect marker; Android received the evidence and resolved it; iOS received the resolution live. Both showed zero pending changes. Git contained exactly two accepted events, the same JPEG object in both commits, and passed integrity checks. This is actual simulator-to-native-reviewer transport through a local TURN/TCP relay, not a physical-device or public deployment test. The normal Docker CI and local trusted HTTPS E2E remain green.
