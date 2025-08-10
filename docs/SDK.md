# Moonhub SDKs

Moonhub provides JavaScript and Python SDKs for interacting with the NATS bus and core subjects.

## Common Subjects
- `agent.register` (publish)
- `agent.heartbeat` (publish)
- `task.create.v1` (publish)
- `task.result.v1` (reply target)
- `memory.write.v1` (publish)
- `memory.query.v1` (request/reply)

## JavaScript SDK (@moonhub/sdk-js)

Install and build:
```
npm install
npm run --prefix packages/sdk-js build
```

Basic usage:
```ts
import { MoonhubClient } from '@moonhub/sdk-js';

const client = new MoonhubClient({ natsUrl: 'nats://localhost:4222', namespace: 'default' });
await client.connect();

// Register and heartbeat
client.registerAgent({ id: 'agent.echo.001', name: 'echo-agent', caps: ['echo'] });
client.startHeartbeat('agent.echo.001');

// Request with retry
const res = await client.requestWithRetry('memory.query.v1', {
  version: 'v1', namespace: 'default', text: 'hello', limit: 3
});

await client.close();
```

Examples:
- `packages/sdk-js/examples/echo-agent.js`
- `packages/sdk-js/examples/query.js`

## Python SDK (moonhub-sdk)

Install (local project environment):
```
pip install -e packages/sdk-py
```

Basic usage:
```python
from moonhub_sdk import MoonhubClient

client = MoonhubClient('nats://localhost:4222', 'default')
await client.connect()
await client.register_agent({ 'id': 'agent.echo.001', 'name': 'echo-agent', 'caps': ['echo'] })
await client.start_heartbeat('agent.echo.001')
res = await client.request_with_retry('memory.query.v1', { 'version': 'v1', 'namespace': 'default', 'text': 'hello', 'limit': 3 })
await client.close()
```

Examples:
- `packages/sdk-py/examples/query.py`

## Tips
- Always set a `namespace` (defaults to `default`).
- For request/reply flows, expect timeouts; use retries/backoff for robustness.
- Include `correlationId` when publishing tasks for traceability. 