# PunchPeer contest demo plan

## The problem

A field inspector spots a defect in an area with unreliable connectivity. The review team needs the exact location and evidence, not another disconnected text message. PunchPeer's promise is simple: capture evidence now, keep the work when connectivity disappears, and close the loop when it returns.

## 90-second app-only walkthrough

Record actual running Uno WASM instances in a desktop and a phone-sized browser, with synthetic site evidence. Use a fresh workspace; don't imply that a physical handset, arbitrary Internet peer, or production deployment has been verified.

| Time | Action | Proof on screen |
| --- | --- | --- |
| 0–10s | Open the inspector and reviewer views, connect both | Connected • WebRTC; Offline ready |
| 10–30s | Enter "Loose handrail", "Level 2 stairwell"; import evidence and mark the defect | Visible photo and precise marker |
| 30–42s | Add the finding; switch to the reviewer | Same photo, marker and finding on second device |
| 42–52s | Resolve on reviewer; switch to inspector | Resolved status arrives without re-entry |
| 52–72s | Force inspector offline; add "Unmarked panel", reload | Offline draft survives reload; pending indicator |
| 72–87s | Reconnect; switch to reviewer | New finding appears, pending returns to zero |
| 87–90s | Finish on the synced punch list | Actual app UI, not a slide |

The test fixture is generated solely for demonstration; no real construction incident or personal photo is represented. Capture screenshots before and after the offline transition. The focused story is more compelling than several disconnected features. Keep the video app-only, not an architecture slide deck.

## Engineering evidence

- Uno Platform 7.0.22, .NET 10 WASM, published GrpcDc 0.58.1 NuGet review peer.
- Real WebRTC DataChannels, matching published browser library, typed protobuf contract, native RPC dispatch.
- Uno-generated service worker and IndexedDB-backed drafts/outbox; offline reload and synchronization tested locally.
- Separate Playwright contexts at 1024×900 and 390×844. Pointer test measures the rendered photo, then verifies persisted normalized coordinates.
- Local Docker target `transport-test` runs the complete gate. No GitHub Actions runs or public deployment claimed.

## Submission preparation (not submitted)

See the [official UNO TANK rules](https://platform.uno/blog/uno-tank-5000-usd-in-prizes-and-topped-up-ai-credits-to-build-your-dream-app/). Prepare the first-screen evidence, screen collage and app-only video; track weekly progress in this repository. Confirm the entrant's Uno account email and the Own Agent + Uno MCP route before contacting the organizers. Do not publish a live unauthenticated demo or share links outside the project without approval.

The application is a functional prototype, not a production construction-record system. Browser-to-native WebRTC is verified in Docker; physical devices and external ICE/TURN are still separate validation gates.

## Recorded walkthrough

Docker `demo-capture` now executes the real verified two-browser test and saves a synchronized side-by-side app-only MP4. The first run passed and yielded 50.84 seconds, 1414×900, H.264, silent. Decoded frame review confirms the actual new finding, exact marker and photo on both peers, resolution, offline reload, pending local draft, and eventual zero-pending synchronization. This is a first review cut, not a contest submission. See the README for reproduction.

The latest app includes the real Git-backed revision history card. The Docker capture journey now opens it after synchronization and shows the accepted revisions and short commit IDs; the prior 50.84-second review cut remains a previous milestone until a new capture is verified.

## Updated review cut (2026-12-26)

73.08 seconds, 1414×900 H.264, silent, from the actual Git-backed two-browser journey. The recording now includes the marked evidence photo, resolution, offline reload, pending draft, resync, real accepted Git history and a competing offline edit resolved explicitly with `Keep my change`. Decoded frame review confirmed the history panel, pending conflict and subsequent convergence. The companion 1478×1864 four-view screen collage contains unchanged desktop/mobile, history and conflict screenshots separated by neutral margins. Both are synthetic review artifacts, not submissions. The Docker-based capture workflow reproduces the video and collage and checks that the complete journey fits the contest's 90-second limit.
