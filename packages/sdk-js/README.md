# Moonhub JS SDK

## Install

```
npm install @moonhub/sdk-js
```

## Usage

```ts
import { MoonhubClient } from '@moonhub/sdk-js';

const client = new MoonhubClient({ natsUrl: 'nats://localhost:4222', namespace: 'default' });
await client.connect();

// Register and start heartbeats
client.registerAgent({ id: 'agent.echo.001', name: 'echo-agent', caps: ['echo'] });
client.startHeartbeat('agent.echo.001', 10000);

// Publish a task
client.createTaskV1({
  id: crypto.randomUUID(),
  version: 'v1',
  type: 'echo',
  input: { text: 'hello' },
  replyTo: `reply.${crypto.randomUUID()}`,
  createdAt: new Date().toISOString(),
});

// Request with retry/backoff
const res = await client.requestWithRetry('memory.query.v1', {
  version: 'v1',
  namespace: 'default',
  text: 'hello',
  limit: 3,
}, { timeoutMs: 2000, retries: 2, backoffMs: 250 });

await client.close();
```

## API
- `new MoonhubClient({ natsUrl, namespace?, defaultRequestTimeoutMs? })`
- `connect()` / `close()`
- `publish(subject, payload)`
- `subscribe(subject, handler)`
- `request(subject, payload, timeoutMs?)`
- `requestWithRetry(subject, payload, { timeoutMs?, retries?, backoffMs? })`
- `registerAgent(payload)`
- `heartbeat(payload)`
- `startHeartbeat(agentId, intervalMs?, extras?)`
- `createTaskV1(payload)` 