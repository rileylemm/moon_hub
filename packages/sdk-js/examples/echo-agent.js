import { MoonhubClient } from '../dist/index.js';

const NATS_URL = process.env.NATS_URL || 'nats://localhost:4222';
const AGENT_ID = process.env.AGENT_ID || 'agent.sdk.echo.001';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';

function nowIso() { return new Date().toISOString(); }

async function main() {
  const client = new MoonhubClient({ natsUrl: NATS_URL, namespace: NAMESPACE });
  await client.connect();

  client.registerAgent({ id: AGENT_ID, name: 'sdk-echo-agent', caps: ['echo'] });
  client.startHeartbeat(AGENT_ID, 10000);

  client.subscribe('task.create.v1', (task) => {
    try {
      if (!task || task.type !== 'echo') return;
      if (!task.replyTo) return;
      const result = {
        id: task.id,
        version: 'v1',
        taskType: 'echo',
        ok: true,
        output: task.input,
        error: null,
        agentId: AGENT_ID,
        namespace: NAMESPACE,
        correlationId: task.correlationId,
        elapsedMs: 1,
        respondedAt: nowIso(),
        logs: [{ level: 'info', message: 'processed', ts: nowIso() }],
      };
      client.publish(task.replyTo, result);
      // eslint-disable-next-line no-console
      console.log('Replied to', task.replyTo);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('handler error', e);
    }
  });

  // eslint-disable-next-line no-console
  console.log('SDK echo agent started.');
}

main().catch((e) => { console.error(e); process.exit(1); }); 