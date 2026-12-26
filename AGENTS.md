# PunchPeer development workflow

- Build, test, tool and run via `Dockerfile.ci`; Docker is the only host prerequisite.
- Keep generated grpc-dc repositories untouched. Use the published `GrpcDc` NuGet runtime for the native peer and matching published browser package/stubs without vendoring.
- Preserve original failure evidence and push small, traceable commits with tested results. Keep main green. Local CI only; do not create or trigger GitHub Actions unless John explicitly requests it.
- Full gate: `docker build -f Dockerfile.ci --target transport-test -t punchpeer:ci .`
- Use synthetic photos/findings for CI and demo captures. No public exposure, third-party submission or real field data by default.
- Keep PWA service-worker app-shell cache separate from IndexedDB findings/outbox. Tests must cover offline reload and real DataChannel reconnect.

- Keep RPC and versioned Git/protobuf journal schemas in `contracts/`; generate bindings through Docker. A journal workspace is user data, never application source: no remotes/push, no ref rewrites, one accepted event per commit, sparse checkpoints and content-addressed photos. Preserve legacy data and require an explicit migration.
