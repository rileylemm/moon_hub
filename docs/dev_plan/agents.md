# Moonhub Agents Development Plan

This plan specifies six initial agents: Web Fetcher, File Watcher, Git Repo Ingester, Search Agent, Chat Agent, and Health Agent. Each section lists goals, subjects/contracts, high-level flow, configuration, and acceptance criteria. All agents follow the same base conventions:
- Register on boot (`agent.register`), send periodic heartbeats (`agent.heartbeat`)
- Respect `namespace` (default `default`)
- Prefer `task.create.v1` with `type` to trigger work; reply to provided `replyTo` with `task.result.v1`
- Use Memory via `memory.write.v1` and `memory.query.v1`

---

## 1) Web Fetcher Agent
- Goal: Given a URL, fetch the page, extract readable text+title, store in Memory, and optionally return a preview.

- Task types
  - Request: `task.create.v1` with `type: "web.fetch"`, `input: { url: string, save?: boolean (default true) }`
  - Reply: `task.result.v1` (ok/error) with `output: { url, title?, text?, bytes?, savedId? }`

- Flow
  1. On `web.fetch`, download URL with timeout (e.g., 10s)
  2. Extract text (readability-style or Markdown fallback)
  3. If `save`, publish `memory.write.v1` with `{ id, text, meta: { url, title, fetchedAt } }`
  4. Reply to `replyTo` with summary/ids

- Config
  - `FETCH_TIMEOUT_MS` (default 10000)
  - `USER_AGENT` (default simple UA)

- Acceptance
  - Given a valid URL, agent replies within timeout and writes a Memory doc when `save: true`
  - Handles non-HTML by storing bytes length in `output.bytes` and a short message

---

## 2) File Watcher Agent
- Goal: Watch a local folder; on new/changed files, parse text and store to Memory with metadata.

- Events & tasks
  - Internal: filesystem events (create/update)
  - Optional Request: `task.create.v1` with `type: "fs.rescan"`, `input: { path?: string }` to force a rescan
  - Reply: `task.result.v1` with `output: { ingested: number }`

- Flow
  1. Watch configured directory (recursive)
  2. On file create/update: parse text (txt/md/pdf via light extractors initially), compute a stable id (e.g., hash)
  3. Publish `memory.write.v1` with `{ id, text, meta: { path, size, mtime } }`
  4. On `fs.rescan`, enumerate and ingest

- Config
  - `WATCH_PATH` (required)
  - `POLL_INTERVAL_MS` (fallback if native watchers not available)

- Acceptance
  - Creating a `.md` or `.txt` file results in a Memory write within a few seconds with correct metadata

---

## 3) Git Repo Ingester Agent
- Goal: Clone/pull a repo, extract key docs (README, docs/), and store to Memory for search.

- Task types
  - Request: `task.create.v1` with `type: "git.ingest"`, `input: { repo: string, branch?: string, paths?: string[] }`
  - Reply: `task.result.v1` with `output: { repo, branch, filesIngested: number }`

- Flow
  1. Clone or pull repo to local cache (per namespace)
  2. Walk target paths (default README, docs/, *.md, *.txt)
  3. For each file, publish `memory.write.v1` with `{ id: repo:path, text, meta: { repo, path, branch } }`
  4. Reply with counts

- Config
  - `GIT_CACHE_DIR` (default `/data/git_cache`)
  - `MAX_FILE_MB` (skip giant files)

- Acceptance
  - Ingests README and docs; Memory shows documents with `meta.repo` and `meta.path`

---

## 4) Search Agent
- Goal: Provide a clean search interface over Memory via NATS tasks; supports text queries now, vector queries optional.

- Task types
  - Request: `task.create.v1` with `type: "memory.search"`, `input: { text?: string, vector?: number[], limit?: number }`
  - Reply: `task.result.v1` with `output: { results: Array<{ id, score, text?, meta? }> }`

- Flow
  1. On `memory.search`, map to `memory.query.v1` request/reply (pass-through) with `version: "v1"`
  2. Return normalized results to the caller

- Config
  - None required (uses existing Memory service)

- Acceptance
  - Given prior writes, a `memory.search` with `text` returns relevant docs in `results`

---

## 5) Chat Agent (MVP)
- Goal: Simple chat façade that pairs user input to tasks. Phase 1: Echo/search router; Phase 2+: LLM.

- Task types
  - Request: `task.create.v1` with `type: "chat.ask"`, `input: { text: string, mode?: "echo" | "search" }`
  - Reply: `task.result.v1` with `output: { text?: string, results?: any[] }`

- Flow (MVP)
  1. If `mode: "echo"`, return the same text
  2. If `mode: "search"`, forward to Search Agent (above) and format results
  3. Later: integrate LLM to decide tools and compose responses

- Config
  - None for MVP

- Acceptance
  - `chat.ask` with `mode: "echo"` returns the input
  - `chat.ask` with `mode: "search"` returns a non-empty `results` array when Memory has data

---

## 6) Health Agent
- Goal: Monitor `agent.heartbeat` and alert when agents go silent.

- Subjects
  - Subscribes: `agent.heartbeat`
  - Publishes: `task.dead.v1` (or `agent.alert`) with `{ id, cause: "heartbeat.missed", missedForMs }`

- Flow
  1. Track last_seen per agent id
  2. Periodically check for gaps beyond threshold (e.g., 30s or configurable)
  3. Publish alert with details; optional Memory write for audit

- Config
  - `HEARTBEAT_MAX_AGE_MS` (default 30000)

- Acceptance
  - When the demo agent (or any agent) stops heartbeating, an alert is published within configured threshold

---

## Cross-cutting
- Error handling: use `task.result.v1.error` with `code`, `message`, and optional `details`
- Timeouts: respect `timeoutMs` where applicable; publish `task.dead.v1` if a requested downstream action times out
- Observability: include `correlationId` through replies and logs; minimal timing logs for fetch/ingest durations
- Security: avoid executing untrusted code; limit network/disk scope; enforce size/time limits on fetch/ingest

## Implementation order (suggested)
1) Search Agent (thin wrapper over Memory)
2) Web Fetcher (HTTP + readability)
3) File Watcher (notes ingestion)
4) Git Repo Ingester (docs ingestion)
5) Health Agent (monitoring)
6) Chat Agent (router, then LLM later)

## Acceptance demo checklist
- Fetch a URL → stored in Memory → Search Agent finds it
- Drop a `.md` file into watched folder → appears in Memory → searchable
- Ingest a repo → `docs/` files searchable
- Health Agent alerts when the demo agent is stopped
- Chat Agent returns echo and search results based on mode 