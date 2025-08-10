## Moonhub

### Elevator pitch
Moonhub is a local-first, plugin-based agent ecosystem framework built around one bus, one memory, and one gateway. It lets small, composable services and plugins talk over a single event bus, persist facts and vectors in a shared memory, and expose HTTP endpoints behind a local wildcard gateway. The result is an evented, pluggable system you can develop fully on your laptop and later lift to a homelab or VPS without changing core contracts. “One bus, one memory, one gateway” means: NATS (+JetStream) for all messaging, Postgres+Qdrant for all persistence, and Traefik for host-based routing on *.localhost.

### Architecture at a glance
```
                   ┌───────────────────────────┐
                   │        Traefik            │
                   │  (*.localhost router)     │
                   └────────────┬──────────────┘
                                │
        ui.localhost            │            registry.localhost
    ┌──────────────────┐        │        ┌───────────────────┐
    │       UI         │        │        │     Registry      │
    │    (Next.js)     │◀──────HTTP──────│    (FastAPI)      │
    └──────────────────┘        │        └───────────────────┘
                                │
  orchestrator.localhost        │          memory.localhost
    ┌──────────────────┐        │        ┌───────────────────┐
    │  Orchestrator    │        │        │      Memory       │
    │    (FastAPI)     │◀──────HTTP──────│     (FastAPI)     │
    └───────▲──────────┘        │        └─────────┬─────────┘
            │                   │                  │
            │                   │                  │
            │                   │                  │
            │             ┌─────┴─────┐      ┌─────┴──────────┐
            │             │    NATS   │      │  Postgres +     │
            └────────────▶│ (+JetStream)     │    Qdrant       │
     task.create.v1       │  (message bus)    │  (memory)       │
     task.result.v1       └───────────┬──────┘  (facts+vectors) │
   agent.register/heartbeat           │                         │
                                      │                         │
                              ┌───────┴────────┐
                              │    Plugins      │
                              │  (containers)   │
                              │  JS / Python    │
                              └─────────────────┘
```

- Data flow highlights:
  - task.create.v1 → agent consumes → task.result.v1 (reply to `replyTo` subject)
  - agent boot → agent.register (once) → periodic agent.heartbeat
  - memory.write.v1 (fire-and-forget) → Memory persists; memory.query.v1 (request/reply) → Memory responds

### Tech stack & rationale
- **NATS (+JetStream) over Kafka**: tiny footprint, simple subjects, great request/reply ergonomics, durable streams when needed; Kafka is overkill for local-first MVP.
- **Postgres + Qdrant**: relational facts in Postgres; fast ANN search in Qdrant. If vectors are small/low-volume, pgvector-only is acceptable; Qdrant enables scale and per-namespace collections.
- **FastAPI + Next.js**: great DX and typing; easy hot-reload and OpenAPI for service contracts; React/Next for quick UI iteration.
- **Traefik**: host-based routing on `*.localhost` for a clean dev surface (`ui.localhost`, `registry.localhost`, etc.).
- **Local-first**: everything runs on a single Docker network with sane defaults; later migration to homelab/VPS keeps the same contracts.

### Contracts (v1) quick reference
- Canonical subjects:
  - agent.register
  - agent.heartbeat
  - task.create.v1
  - task.update.v1
  - task.result.v1
  - memory.write.v1
  - memory.query.v1
  - log.info | log.warn | log.error

- task.create.v1 (JSON, validated by JSON Schema in v1; Protobuf later):
```json
{
  "id": "7e3f2e2a-1b0f-4f36-b4e2-2e4a0e1a2a11",
  "version": "v1",
  "type": "echo",
  "input": { "text": "hello world" },
  "replyTo": "reply.7e3f2e2a-1b0f-4f36-b4e2-2e4a0e1a2a11",
  "priority": "normal",
  "namespace": "default",
  "correlationId": "c-12345",
  "timeoutMs": 15000,
  "createdAt": "2025-01-01T12:00:00Z",
  "metadata": { "requestedBy": "ui" }
}
```

- task.result.v1 (JSON):
```json
{
  "id": "7e3f2e2a-1b0f-4f36-b4e2-2e4a0e1a2a11",
  "version": "v1",
  "taskType": "echo",
  "ok": true,
  "output": { "text": "hello world" },
  "error": null,
  "agentId": "agent.echo.001",
  "namespace": "default",
  "correlationId": "c-12345",
  "elapsedMs": 12,
  "respondedAt": "2025-01-01T12:00:00Z",
  "logs": [
    { "level": "info", "message": "processed", "ts": "2025-01-01T12:00:00Z" }
  ]
}
```

- Versioning: never break v1; introduce v2+ for changes that aren’t backward compatible. Services must reject unknown versions with a clear error.

### Repository layout (planned)
```
moonhub/
  README.md
  docs/
    ROADMAP.md
  packages/
    contracts/          # JSON Schemas + generated TS types
    sdk-js/             # NATS/HTTP SDK for Node/Browser
    sdk-py/             # NATS/HTTP SDK for Python
  services/
    registry/           # FastAPI: agent register/heartbeat + list
    memory/             # FastAPI: upsert/query; NATS bindings
    orchestrator/       # FastAPI: /tasks → task.create.v1
  apps/
    ui/                 # Next.js: agents list + echo form
  agents/
    demo-agent/         # Node demo agent (echo)
  traefik/              # Router config for *.localhost
  docker-compose.yml    # Local stack (NATS, Traefik, services, DBs)
  Makefile              # DX targets
  .env.example          # Required env vars
```
These folders are placeholders for upcoming work; only documentation exists now.

### Dev workflow (high level)
- Single Docker network with named services: `nats`, `registry`, `memory`, `orchestrator`, `ui`, `postgres`, `qdrant`, `traefik`.
- Traefik host routing:
  - `ui.localhost` → UI (Next.js)
  - `registry.localhost` → Registry (FastAPI)
  - `memory.localhost` → Memory (FastAPI)
  - `orchestrator.localhost` → Orchestrator (FastAPI)
- Services discover each other by Docker service names; all SDKs publish/subscribe via `NATS_URL`.
- Hot reload: mount code into containers; restart on change via uvicorn/next dev.
- Optional remote access: put the network behind Tailscale/WireGuard for homelab/VPS without changing contracts.
- Non-goals for v0: no auth, no Protobuf, no Kubernetes; keep it simple and local.

### Roadmap pointer
See `docs/ROADMAP.md` for the plan and acceptance criteria. Phase 1 goals: bring up Registry, Memory, and SDKs so a test `agent.register` appears in the Registry, and `memory.query.v1` request/reply round-trips with stubbed vectors.

### License & contributions
- License: MIT (planned).
- Contributions welcome: open issues/PRs; issue templates and CI checks will follow as services land.
