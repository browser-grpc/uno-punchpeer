# PunchPeer development evidence

All milestones below were verified with local Docker builds on 2026-12-26 (Linux ARM64 containers on a Mac). No GitHub Actions workflow is configured.

| Milestone | Evidence |
|---|---|
| Public repo and Apache-2.0 license | [Initialization](https://github.com/browser-grpc/uno-punchpeer/commit/79e62e2eb866ed11ee3becd6dd1fbc984907c35c), [license](https://github.com/browser-grpc/uno-punchpeer/commit/1d0049df9979899ed4f79260458b0144f365e8e2) |
| Docker-only build, published GrpcDc 0.58.1 NuGet package, Uno WASM UI | [Baseline](https://github.com/browser-grpc/uno-punchpeer/commit/ba08f2b093ee6bf7b9079bcec5d0120dfff7782b) |
| Local Chromium Playwright UI test | [Green test and rationale](https://github.com/browser-grpc/uno-punchpeer/commit/e0d1f19923f5711373701b3b7db6b924ff52f782) |
| Real WebRTC to native GrpcDc reviewer | [Transport E2E](https://github.com/browser-grpc/uno-punchpeer/commit/79e55bbcadf8b0357e25ea34bdb7c76c68af55a7) |
| Integrated Uno UI, offline reload and IndexedDB recovery | [Offline PWA E2E](https://github.com/browser-grpc/uno-punchpeer/commit/2c4e98b4ed316dbc20b2377a00bf417abcabeb19) |

## Uno MCP usage

The Dockerized `uno-docs-tool` successfully called the official Uno documentation MCP (server `uno-docs-mcp`, version 1.5.1, tool `uno_platform_docs_search`) for accessibility and UI-testing guidance. We used the documented Skia accessibility overlay to drive the real Uno UI using Playwright keyboard actions. The actual first test timed out because accessibility is opt-in, then pointer actions were intercepted by the canvas; corrected semantic keyboard tests pass. The published Uno PWA service worker caches the app shell and JavaScript bridge; IndexedDB separately holds the browser findings and outbox.

## Scope and next gates

- Real local browser-to-native WebRTC verified; the browser uses the matching published JS runtime and generated stubs, while the review peer dispatches through GrpcDc NuGet. The current prototype's native review peer is in-memory. It is not a production deployment or a claim of arbitrary Internet reachability.
- Offline reload and reconnect verified with isolated Chromium browser contexts and synthetic data. Physical iPhone/iPad and remote UDP/TURN coverage are not yet established.
- Photo evidence/defect annotation now passes the actual two-viewport Uno UI test: synthetic PNG, compressed JPEG, mark, transfer, receiver image decode, resolution, offline reload, and resync. The first photo attempt surfaced Uno's unimplemented DataWriter.DetachStream; memory-backed stream decoding and an evidence-ready assertion fixed it. Responsive visual polish is now verified: actual desktop (1024×900) and phone (390×844) Chromium contexts, layout geometry assertions, pointer-based marking through the Skia canvas, three RTCDataChannels and 63 inbound/61 outbound frames. The app has an original icon, splash and manifest. Screenshots are produced in the local transport-test image under `/artifacts`. No physical-device or hosted-network result is implied.

## UNO TANK

[Official rules](https://platform.uno/blog/uno-tank-5000-usd-in-prizes-and-topped-up-ai-credits-to-build-your-dream-app/). First-screen evidence, collage, 90-second app-only video and progress check-ins are preparation milestones. The suggested latest start date is January 15, 2027; final submission is due January 20, 2027 at 10:59 PM Central. No submission or approval is implied by this project record.

## Cache readiness and precise defect location

The verified rendering test locates the synthetic photo in the actual Skia canvas, then checks stored normalized coordinates (758, 630 for target 760, 630). Uno's accessibility bounds lagged the actual image after layout changes; using the rendered pixels avoids that false assertion. `Offline ready` now waits for static assets, including fonts, after service-worker activation. A complete rebuild passed (native peer, UI smoke, actual transport and full two-browser offline gate; 3 channels, 60/58 frame directions).

## Opt-in HTTPS E2E preparation

The local `tunnel-test` image built successfully with cloudflared 2026.12.1, full normal transport CI and access-guard predicate tests. The runtime starts a temporary cookie-guarded HTTPS tunnel only when explicitly run, with synthetic records. Public HTTPS E2E itself remains unverified; no public tunnel was launched as part of this build.

## Reproducible app-only demo

Local `demo-capture` image built; isolated UI CI and recorded UI journey passed. Actual 50.84-second 1414×900 H.264 silent footage was decoded and visually reviewed at seven points, showing the initial connected UI, photo marking, synchronization, resolution, offline reload and pending draft, and final synchronized list. No staged or simulated network state; synthetic data only. The source and capture workflow are committed, while video and screenshots remain review artifacts.

## Guarded HTTPS runtime diagnosis

Approved temporary tunnel runs used only synthetic state. The first image lacked the OS CA store; providing the standard CA bundle corrected TLS verification without bypassing certificate checks. Cloudflare allocated a tunnel and verified unauthenticated HTTP rejection plus authenticated HTTPS access. The first browser run exceeded Playwright's 30-second DOM navigation timeout during cold WASM delivery; the next local build uses a commit-based navigation and explicit application readiness bounds. Full external-origin browser E2E is still pending. The tunnel is cleaned up on exit; no URL or cookie is recorded here.

## HTTPS attempt result

The updated tunnel image and all isolated Docker CI checks passed. After the successful guarded HTTPS origin check and initial cold-browser timeout, two more allocation requests timed out at Cloudflare's Quick Tunnel API before any peer opened. The full external HTTPS UI journey is therefore **not green yet**. The temporary test containers were verified stopped. No host network settings changed, TLS verification remained enabled, and no production or private workspace was exposed. Retry only the opt-in target when Cloudflare allocation is available again.

## Durable native review workspace (2026-12-26)

Full Mac mini ARM64 Docker transport CI passed. In the expanded transport gate, two browser peers exchange a JPEG and normalized defect marker through the native GrpcDc 0.58.1 NuGet runtime. After closing both peers and terminating the native process, a fresh native process opens the same isolated snapshot and a fresh browser asserts identical photo, marker, resolved state and revision (4 RTCDataChannels, 21/21 frame directions); a stale revision is rejected. The normal two-Uno-UI offline/reconnect gate also passed (3 channels, 69/69 frames). Runtime defaults to a local disk snapshot, with optional Docker volume for container persistence. No public deployment, remote CI, or Cloudflare account changes.

## Optimistic offline conflict resolution (2026-12-26)

Full local Docker gate passed after adding an explicit protobuf base revision and accepted ACK. Native transport test verifies stale/future-revision jumps are rejected, exact replay is idempotent and restart recovers the latest evidence (4 channels, 27/27 frames). The existing responsive Uno photo/offline/reconnect test remains green (3 channels, 63/63 frames). The new independent two-inspector conflict E2E initially advanced prematurely because the asynchronous IndexedDB predicate was treated as truthy before its result resolved. Corrected it to explicitly await each read and assert exact base, status, revision, pending and conflict fields before proceeding. Full conflict E2E passed with 5 channels, 90/82 frames; a fresh-container repeat passed with 5 channels, 93/88 frames. Both conflicts were rejected by the actual native peer; the first survives offline reload and 'Keep my change' converges; the second accepts 'Use reviewer version' without overwriting the reviewer's state. No hosted deployment or remote CI.

## Git/protobuf journal (2026-12-26)

Full local Docker CI passed. Replaced the per-edit JSON snapshot with a local bare Git workspace branch, versioned protobuf `event.pb`, raw content-addressed JPEG blob, and sparse `checkpoint.pb` (default interval 100; test interval 2). Git's compare-and-swap ref update commits before ACK; stale/conflicting updates and exact replay do not advance the branch. CI checked commits 1 and 3 length/event-only structure, commit 2 checkpoint, photo OID deduplication, restart recovery of the exact JPEG/marker/state from checkpoint plus event replay, append/checkpoint on commit 4, no remotes, and Git fsck. Four real RTCDataChannels, 30/30 frame directions; responsive offline/photo gate 3 channels, 75/73 frames; concurrent-conflict gate 5 channels, 93/85 frames. Native server records are never pushed to GitHub. Existing JSON snapshot files are not overwritten or migrated automatically. No Cloudflare login or public deployment.

## Both sparse replay paths (2026-12-26)

The journal E2E now kills the native process after event 1, before a checkpoint exists, and recovers from genesis in a fresh browser. It then commits events 2 and 3, kills the process again and recovers from checkpoint 2 plus event 3. Appends event 4, asserts unchanged photo OID, no rejected/replayed-event commits, no remotes and Git fsck. Five channels across three native processes, 36/36 frames; regular UI (72/71) and conflict (90/85) gates also passed. Full local Docker image green.

## Inspector-visible Git history (2026-12-26)

Added the typed History RPC and inline Uno revision-history card. Full local CI passed on the mini. The 5-channel transport test compared the four actual streamed history OIDs (including base revisions/status) to the local branch, with genesis replay, checkpoint replay, append and Git fsck (39 inbound/42 outbound frames). The 3-channel full Uno photo/PWA journey now exercises a disposable **Git-backed** runtime and verifies both accepted revisions plus the actual commit ID label (78/82 frames); synthetic screenshot visually reviewed. The 5-channel conflict test also uses a Git journal and asserts six commits for six accepted writes, with conflicts and reviewer-version discard not generating events (96/89 frames). Added schema evolution guidance. No data journal was pushed, no external CI or public deployment.

## Updated Git-backed contest media (2026-12-26)

The local demo target rebuilt and passed. In the recording, an extra real offline conflict was detected and explicitly rebased after the normal create/resolve/reload/resync and streamed Git history walkthrough. The complete synchronized app-only cut is 73.08s, 1414×900 H.264, silent; verified decoded frames show exact evidence, history, conflict and final synchronization. The Docker collage script produced 1478×1864 PNG from four unchanged synthetic app screenshots; visual review complete. No submission or public exposure.

## Feature freeze and visual QA (2026-12-26)

The contest prototype's core features are complete: photo evidence/annotation, actual WebRTC RPCs, offline PWA/IndexedDB, optimistic conflict handling, Git/protobuf persistence and streamed revision history. The latest 73-second demo/collage and local Docker suite are verified. An optional offline typography experiment added the font manifest to the readiness cache but the phone headline still wrapped differently after offline reload (44px online vs 75px offline), with no observed failed font HTTP requests. The unverified experiment was reverted locally; the green image was restored. This is cosmetic and does not affect offline evidence or synchronization. Full external HTTPS E2E still awaits the already-scheduled retry; no public deployment or contest submission yet.

## Failure-mode E2E (2026-12-26)

Full local Docker transport gate green after adding a fourth browser test. In a new synthetic Git repo the test creates its own `workspace.lock`, forces an RPC commit failure, verifies the exact branch head/count and other browser's original revision are unchanged, and confirms the failed edit remains pending in IndexedDB. It removes only its own fixture lock, abruptly SIGKILLs its own native child while a second inspector is connected, verifies outage detection, creates and reloads a local draft offline, starts a new native peer on the same journal and verifies both browsers fully synchronized. Exactly three accepted Git commits and Git fsck pass. The existing real browser transport, responsive/photo/history and conflict gates also pass. Final local image `369ddeb40552`; no host process or real workspace was affected.

## Default sparse checkpoint and larger workspace E2E

Local Docker CI green with an additional bounded fixture: 120 distinct findings, 130 accepted WebRTC RPC writes, complete server-stream list with exact status/evidence/revision, default checkpoint only at event 100, same raw JPEG object referenced in 13 event trees, restart recovers checkpoint plus 30 later events byte-for-byte at application level, no extra commits and Git fsck succeeds. Observed fixture elapsed 14,301 ms locally (not a production performance benchmark). Existing transport, responsive/photo/history, conflict and forced failure/recovery gates remain green. No remote or user data.

## Mobile WebKit compatibility (2026-12-26)

Mac mini has Xcode 27.3 and existing iOS 18.4/18.5 runtimes. A dedicated synthetic iPhone 16 Pro iOS 18.5 Simulator was created, but CoreSimulator failed to start its launch session both via normal and headless boot. Local loopback Docker server responded HTTP 200; it was stopped and the dedicated simulator left shut down. Real iOS Simulator Safari remains unverified. As a separate gate, local opt-in Docker runtime installed official Playwright WebKit 27.2 (v2405, Debian ARM64) and passed the full two-browser Git-backed Uno UI/PWA/RTC journey using desktop and mobile-emulated WebKit (3 channels; 87 inbound/82 outbound frames; marker 755,626). Chromium local suite is still green. No public exposure or production/private data; do not conflate the Linux browser engine with real iOS.

## Actual iOS Simulator offline and guarded HTTPS follow-up (2026-12-26)

A fresh isolated iPhone 16 Pro / iOS 18.5 simulator booted using a temporary internal device set. Against the synthetic Docker runtime bound to loopback, actual Safari rendered the responsive Uno WASM app, accepted native keyboard input, imported a generated image using the native Photos picker, and placed the marker with a touch at the defect. Saving produced one open, pending finding. The entire app server container was stopped and loopback HTTP confirmed unreachable. Safari reloaded the PWA, retaining the title, location, image, marker and pending outbox; it then resolved the finding offline, and a second reload with the server still down retained the resolved status and marked image. This verifies actual iOS offline behavior, not just mobile emulation. iOS peer reconnection remains open: a prior loopback attempt timed out at ICE nomination; Docker's TCP listener was present but the mapped UDP port had no observed host listener. Android Emulator remains unverified. No existing simulator devices were modified.

The single additional guarded HTTPS retry used the latest `tunnel-test` image. The unauthenticated and authenticated access checks passed, the two remote-origin browser UIs connected and synchronized through actual DataChannels (two channels; 753 incoming and 747 outgoing frames), the normalized marker was 758,630, and the finding was resolved with zero pending. Both Chromium service-worker registration attempts received HTTP 403 from the guarded origin, preventing offline readiness and timing out after 120 seconds. This is a verified partial HTTPS pass, not a full external E2E pass. The temporary tunnel container exited; no public deployment, real data, credentials, or relaxed access guard. Next investigate the guarded service-worker credential flow in an isolated synthetic test before another separately authorized external run.

## Isolated trusted HTTPS worker regression (2026-12-26)

The local `guard-local-test` target uses the unchanged test-only cookie guard, a minimal synthetic worker, and an ephemeral local CA trusted only in the disposable Chromium container; TLS validation remains enabled, with no host trust changes. Run `docker build -f Dockerfile.ci --target guard-local-test -t punchpeer:guard-local-ci .` then `docker run --rm --network none punchpeer:guard-local-ci`. Verified: unauthenticated page and worker both return 403; authenticated navigation and browser-managed worker script fetch both return 200 with the same Secure/HttpOnly/Lax cookie; the worker controls the cached document, and it reloads after the TLS origin is stopped. Request diagnostics contain only path, worker-script marker, authorization outcome and status, never cookie values. This isolates a working local baseline; it does not reproduce or resolve the external Cloudflare 403. Next compare worker-script origin request outcomes against the edge response in a separately authorized synthetic guarded run. No tunnel was opened, no new public exposure or production data.

## Dedicated external mobile device sets (2026-12-26)

Both real simulator targets now boot from the external device-storage volume. A dedicated iOS 18.5 iPhone 16 Pro loads the existing synthetic Docker runtime over loopback and displays the full Uno screen and Offline ready. The dedicated Android 35 ARM64 emulator uses the already-installed Google Play system image, a new isolated AVD, and an ADB reverse to the synthetic server at device localhost. Bundled Chrome 124.0.6367.219 reaches a secure context, installs and controls the page with the service worker, and creates the Uno canvas, but the screen remains blank. A second boot using the supported software GPU mode also reproduces the white screen; WebGL/WebGL2 and IndexedDB APIs are present, but the browser console reports `Error synchronizing filesystem from IndexDB: DataError: Failed to read large IndexedDB value`. There was also a browser-process SIGKILL in the first run; its cause is unverified. This is an unresolved Android UI compatibility failure, not an offline/photo or transport pass. Next isolate the filesystem bootstrap failure and compare a current Android browser in the dedicated test profile. The existing iOS and Android device sets were not altered; no Google account was added, no external deployment was opened, and the test server, temporary ADB forwarding, and both dedicated external devices were stopped after verification. The app build remained the verified local Docker image.

## Actual Android camera and offline validation (2026-12-26)

Compared the same verified Docker runtime on the dedicated external Android 35 ARM64 emulator with a separate [official Chromium continuous build](https://www.chromium.org/getting-involved/download-chromium/) (Android_Arm64 revision 1782577, 162.0.8242.0, archive integrity verified against Google's object metadata). The bundled Chrome 124 remained a known blank-screen failure; the comparison used a fresh browser profile and origin, so it does not isolate browser version as the sole cause. The newer build renders the full Uno app and reaches Offline ready. Actual Android keyboard input created a synthetic finding. The Android native camera capture opened after one-time permission, recorded the emulator-generated scene (not a physical camera), and returned the photo. A touch placed the marker on the chimney in the synthetic picture. Saving produced one finding, one open, one pending. With the entire local Docker origin stopped (HTTP 000), a real Chromium menu reload retained the finding, marked photo, and pending state. Resolving offline and reloading again retained the marked image and resolved state (one finding, zero open, one pending). Offline font fallback to monospace remains a cosmetic issue, not evidence loss. This is an actual Android emulator offline/camera pass, not merely desktop mobile emulation, but does not prove current stable Chrome or Android WebRTC synchronization. No external network deployment, sign-in, or other simulator devices were involved; temporary test service and forwarding removed and emulator stopped. The separate Chromium test browser and official build are kept on external storage for repeatability.
