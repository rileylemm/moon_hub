import { connect } from 'nats';

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const AGENT_ID = process.env.AGENT_ID || 'agent.echo.001';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';

function nowIso() {
  return new Date().toISOString();
}

async function main() {
  const nc = await connect({ servers: NATS_URL });

  // Register
  nc.publish('agent.register', Buffer.from(JSON.stringify({
    id: AGENT_ID,
    name: 'echo-agent',
    version: '0.1.0',
    caps: ['echo'],
    namespace: NAMESPACE,
    registeredAt: nowIso(),
  })));

  // Heartbeats
  setInterval(() => {
    nc.publish('agent.heartbeat', Buffer.from(JSON.stringify({
      id: AGENT_ID,
      last_seen: nowIso(),
      health: 'ok',
      namespace: NAMESPACE,
    })));
  }, 10000);

  // Tasks
  nc.subscribe('task.create.v1', {
    callback: async (_err, msg) => {
      try {
        const task = JSON.parse(new TextDecoder().decode(msg.data));
        if (task.type !== 'echo') return;
        const replyTo = task.replyTo;
        if (!replyTo) return;
        console.log('received task', task.id, task.type);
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
          logs: [{ level: 'info', message: 'processed', ts: nowIso() }]
        };
        nc.publish(replyTo, Buffer.from(JSON.stringify(result)));
        console.log('replied to', replyTo);
      } catch (e) { console.error('task error', e?.message || e); }
    }
  });

  console.log('Demo agent started');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
}); 