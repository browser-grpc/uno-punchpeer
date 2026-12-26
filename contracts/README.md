# PunchPeer protobuf schemas

Two separate contracts are kept in source control:

| Schema | Purpose | Generated output |
| --- | --- | --- |
| `punch.proto` | Browser/native RPCs: optimistic finding writes, read/list, accepted revision history | Descriptor set for the published GrpcDc NuGet runtime and typed matching browser stubs |
| `journal.proto` | Durable local Git event/checkpoint metadata | C# protobuf bindings using Google's pinned runtime |

Both are compiled in `Dockerfile.ci`, not copied from a generated library repository. `event.pb` is a versioned accepted change; `checkpoint.pb` is a sparse sorted workspace state. JPEG evidence is a raw Git blob, not an inline base64 value in either persistence message. The Git workspace branch and blobs are local user data, not source-control artifacts to upload to this repository.

## Evolution rules

- Keep stable protobuf field numbers and meanings. Add new fields using unused tags; reserve removed tags and names rather than recycling them. Keep optional additions backward-compatible when possible.
- RPC clients and the native service are built together in the prototype. Rebuild both if changing wire semantics (for example, optimistic base revision). Do not change the published grpc-dc package merely to change an application contract.
- Durable events/checkpoints carry `schema_version`. Additive changes keep a compatible version only if older data can be unambiguously interpreted; incompatible changes require an explicit migration and new version. Unknown or inconsistent journal versions fail visibly rather than starting a blank workspace.
- Maintain tests for replay from genesis, sparse checkpoint plus tail, exact evidence recovery, stale-write rejection, no commit on idempotent replay, and genuine browser RPC interoperability. History responses report accepted journal commits only.
