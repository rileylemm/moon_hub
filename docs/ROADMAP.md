## Moonhub Roadmap

### A) Guiding principles
- Local-first, evented, plugin-by-default.
- Simple contracts, stable versions.
- Boring infra now; swap later when pain appears.
- Observability early (even minimal traces/metrics/logs).

### B) Milestones with acceptance criteria

#### Phase 0: Scaffolding & Contracts (Days 1–2)
- [ ] JSON Schemas created:
  - [x] `v1/task.create.json`
  - [x] `v1/task.result.json`
  - [x] `v1/agent.register.json`
  - [x] `v1/agent.heartbeat.json`
- [x] `packages/contracts` exists with generated TypeScript types (manual generation acceptable initially).
- [ ] Traefik config stub and `docker-compose.yml` stub documented as TODOs (no running code yet).
- [x] `.env.example` variables listed: `POSTGRES_URL`, `QDRANT_URL`, `NATS_URL`, `REGISTRY_URL`, `MEMORY_URL`, `ORCHESTRATOR_URL`, `TRAEFIK_DOMAIN`, `UI_URL`, `MOONHUB_NAMESPACE`.

Acceptance
- [x] Example `task.create.v1` and `task.result.v1` payloads validate against their schemas.
- [x] Naming conventions and subject rules are documented and unambiguous.

#### Phase 1: Core services & SDKs (Week 1)
Registry (FastAPI)
- [x] Subscribes to: `agent.register`, `agent.heartbeat`.
- [x] Postgres table `agents(id pk, name, version, caps jsonb, last_seen timestamptz, namespace text)`.
- [x] HTTP: `GET /agents`, `GET /health`.

Memory (FastAPI)
- [x] HTTP: `POST /memory/upsert`, `POST /memory/query`.
- [x] NATS: `memory.write.v1` (fire-and-forget), `memory.query.v1` (request/reply).
- [x] Storage: Postgres table `docs(namespace, id, meta jsonb, text)`; Qdrant collection per namespace (vectors supplied by caller; embeddings TODO).

SDKs
- [x] JS and Python clients: `publish`, `subscribe`, `request`, `registerAgent`/`register_agent`, `heartbeat`, `createTask`/`create_task`.

Acceptance
- [x] `docker compose up` starts NATS + services; `GET /agents` returns an empty list and updates after a test `agent.register`.
- [x] Request/reply round-trip works for `memory.query.v1` with stubbed vectors within a defined timeout.

#### Phase 2: Orchestrator & Demo Agent (Week 2)
Orchestrator (FastAPI)
- [x] `POST /tasks` publishes `task.create.v1` with a `replyTo` subject.
- [x] Keeps an in-memory map of recent results; `POST /tasks` can optionally wait with timeout for a result on `replyTo`.
- [x] Publish dead-letter `task.dead.v1` on timeout with `cause`, `namespace`, `correlationId`.
- [ ] Await publish/flush to NATS and return clear timeout error shape when `wait` expires.
- [x] `GET /tasks/:id` returns latest known result (if cached).

Demo Agent (Node)
- [x] Capabilities: `["echo"]`.
- [x] On boot: emits `agent.register`; emits `agent.heartbeat` periodically.
- [x] Subscribes `task.create.v1`, filters `type === "echo"`, replies to `replyTo` with `task.result.v1`.
- [x] Emits structured logs for received tasks and replies.

Agents
- [x] Search Agent: handles `memory.search` → maps to `memory.query.v1`, returns normalized results.
- [x] Web Fetcher Agent: handles `web.fetch` → fetches URL, stores to Memory, replies with preview.
- [x] File Watcher Agent: watches a folder, ingests `.md/.txt` to Memory.
- [x] Git Repo Ingester Agent: clones/pulls and ingests README/docs to Memory.
- [ ] Health Agent: monitors `agent.heartbeat`, alerts on missed heartbeats (implemented, not yet tested).

Memory enhancements
- [x] Text-only search fallback (Postgres LIKE or FTS) when no vector provided.
- [x] Validate and enforce consistent vector dimension per namespace/collection.
- [ ] Optional upsert dedupe key (e.g., `meta.sourceId`) and TTL policy.

UI (Next.js)
- [x] Page `/`: lists live agents (from Registry) and a small form to send an Echo task and display the result.

Acceptance
- [x] From the UI, submit an Echo task and see the response; the agent shows online (heartbeat within 30s).
- [x] `POST /tasks?wait=true` returns an echo result with `ok: true` within the timeout.
- [ ] On forced timeout, a record appears on `task.dead.v1` and is visible via a temporary endpoint.

#### Phase 3: DX, Observability, Resilience (Week 3)
DX
- [ ] Makefile targets: `up`, `down`, `logs`, `psql`, `sh-registry`, `sh-ui`, `gen-contracts`.
- [ ] Moonhub CLI (spec only, not implemented): `moonhub agents`, `moonhub task create`, `moonhub plugins add`.
- [x] SDKs: `request` supports timeout, retries, and backoff (JS/Python).
- [x] SDK docs and runnable examples (JS/Python).

Observability
- [ ] Minimal OpenTelemetry stubs in services (collector optional; stdout exporter acceptable).
- [ ] Optional Prometheus endpoints via FastAPI metrics.
- [ ] Propagate `correlationId` across hops and expose as trace/log attribute.

Resilience
- [ ] Dead-letter subject `task.dead.v1` and a simple viewer in the UI (spec + placeholder).

Acceptance
- [ ] Traces emit to stdout with spans across bus hops; dead letters visible via a temporary endpoint or UI section.

### C) Conventions & interfaces (normative)

Message versioning
- Use `version` field in every message payload (`"v1"`).
- Never break v1; add v2 when contracts must change. Services must reject unknown versions with a clear error message.

Subject naming and scoping
- Pattern: `<domain>.<action>.<version?>` with dots, lowercase.
  - Examples: `task.create.v1`, `task.result.v1`, `memory.query.v1`.
  - Unversioned operational events: `agent.register`, `agent.heartbeat`, `log.info|warn|error`.
- Reply subjects:
  - Orchestrator/UI generates `reply.<uuid>` (unique per request).
  - Agents must publish responses to the provided `replyTo`.
- Namespaces:
  - Include `namespace` field in payloads; services default to `default` if absent.

Agent manifest (registration payload proposal)
- Fields: `id` (string), `name` (string), `version` (semver), `caps` (array of strings), `namespace` (string), `health` (string enum), `env` (object of string→string), `meta` (object).
- Heartbeat carries `id`, `last_seen`, `health`, and optionally `stats` (CPU/mem/tasks).

Env var canon (services & plugins)
- `NATS_URL` (e.g., `nats://nats:4222`)
- `POSTGRES_URL` (e.g., `postgresql://postgres:pass@postgres:5432/mh`)
- `QDRANT_URL` (e.g., `http://qdrant:6333`)
- `REGISTRY_URL`, `MEMORY_URL`, `ORCHESTRATOR_URL`, `UI_URL`
- `TRAEFIK_DOMAIN` (default `localhost`)
- `MOONHUB_NAMESPACE` (default `default`)
- `LOG_LEVEL` (default `info`)
- Optional per-service: `PORT`, `HOST`, `OTEL_EXPORTER_OTLP_ENDPOINT`

Error model for `task.result.v1`
- `ok`: boolean
- `error` (nullable):
  - `code`: machine-readable string (e.g., `agent.timeout`, `validation.failed`)
  - `message`: human-readable description
  - `details`: object (free-form)

### D) Testing strategy

Contract tests
- Validate example payloads against JSON Schemas using AJV (JS) or `jsonschema` (Python).
- Reject unknown `version` or missing required fields.

Integration smoke
- Publish `task.create.v1` to NATS; a simulated agent subscribes and replies `task.result.v1` to `replyTo`; orchestrator receives within timeout.

Sandbox tests for plugin containers
- Timeouts per task; CPU/memory limits via container runtime; assert agent exits cleanly on SIGTERM.

Issue seeds (to be opened as GitHub issues)
- Generate TS types from JSON Schemas.
- Implement Registry NATS subscriptions.
- Implement Memory upsert/query HTTP + NATS request/reply.
- JS SDK: `request` with timeout and backoff.
- Python SDK: `register_agent` helper and heartbeat scheduler.
- Orchestrator `/tasks` with wait option.
- UI agents list + Echo form.
- Dead-letter handling and viewer spec.
- OTEL stdout exporter across services.

### E) Future evolution (deliberately open-ended)
- Protobuf + Schema Registry to replace JSON when multi-language scale/perf demands it.
- Temporal or saga orchestrator for long-running workflows.
- k3s/Nomad in homelab for self-healing and rolling updates.
- OpenTelemetry + Grafana dashboards, log aggregation.
- AuthN/Z: OIDC/JWT, OPA/OPAL, per-capability policies.
- Unified memory: pgvector-only vs dedicated ANN.
- AI-to-AI protocol: structured negotiation for tool & task planning.
- Plugin marketplace: signed images, capability discovery, version pinning.

### F) Risks & mitigations
- Vector DB bloat → enforce TTL and per-namespace collections; snapshot/backup policy.
- Contract drift → schema validation in CI; SDK version pinning; compatibility tests.
- Home server failures → UPS, automated backups, external healthchecks/alerts.

### G) Open questions
- Embeddings: local models vs API; batching and caching strategy.
- Multi-tenant isolation: namespaces + future auth; per-tenant JetStream streams?
- Cost/perf targets for homelab vs VPS: memory/CPU footprints, acceptable tail latencies.

### H) Appendices

Sample `.env.example` keys (values TBD)
```
NATS_URL=nats://nats:4222
POSTGRES_URL=postgresql://postgres:password@postgres:5432/moonhub
QDRANT_URL=http://qdrant:6333
REGISTRY_URL=http://registry.localhost
MEMORY_URL=http://memory.localhost
ORCHESTRATOR_URL=http://orchestrator.localhost
UI_URL=http://ui.localhost
TRAEFIK_DOMAIN=localhost
MOONHUB_NAMESPACE=default
LOG_LEVEL=info
```

Example payloads

- `agent.register`
```json
{
  "id": "agent.echo.001",
  "name": "echo-agent",
  "version": "0.1.0",
  "caps": ["echo"],
  "namespace": "default",
  "env": { "RUNTIME": "node" },
  "meta": { "author": "moonhub" },
  "registeredAt": "2025-01-01T12:00:00Z"
}
```

- `agent.heartbeat`
```json
{
  "id": "agent.echo.001",
  "last_seen": "2025-01-01T12:00:15Z",
  "health": "ok",
  "stats": { "tasksInFlight": 0 }
}
```

- `task.create.v1`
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

- `task.result.v1`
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

- `memory.write.v1`
```json
{
  "version": "v1",
  "namespace": "default",
  "id": "doc-123",
  "text": "hello world",
  "meta": { "source": "echo" },
  "vector": [0.12, -0.04, 0.33]
}
```

Proposed Make targets (intent only)
- `up`: start local stack (compose).
- `down`: stop and remove containers/volumes (safe defaults).
- `logs`: tail logs for all services/bus.
- `psql`: open a Postgres shell to the project DB.
- `sh-registry`, `sh-memory`, `sh-orchestrator`, `sh-ui`: shell into containers.
- `gen-contracts`: generate TS types from JSON Schemas.

Proposed Moonhub CLI (spec only)
- `moonhub agents list [--namespace default]`
- `moonhub task create --type echo --input '{"text":"hi"}' [--wait --timeout 10s]`
- `moonhub plugins add gh:user/repo[:tag]`
- Global flags: `--nats-url`, `--namespace`, `--output json|table`
