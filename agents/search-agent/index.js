import { connect } from 'nats';

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';
const AGENT_ID = process.env.AGENT_ID || 'agent.search.001';

function nowIso() { return new Date().toISOString(); }

async function main() {
  const nc = await connect({ servers: NATS_URL });

  // Register
  nc.publish('agent.register', Buffer.from(JSON.stringify({
    id: AGENT_ID,
    name: 'search-agent',
    version: '0.1.0',
    caps: ['memory.search'],
    namespace: NAMESPACE,
    registeredAt: nowIso(),
  })));
  setInterval(() => {
    nc.publish('agent.heartbeat', Buffer.from(JSON.stringify({ id: AGENT_ID, last_seen: nowIso(), health: 'ok', namespace: NAMESPACE })));
  }, 10000);

  // Handle memory.search tasks
  nc.subscribe('task.create.v1', {
    callback: async (_err, msg) => {
      let task;
      try { task = JSON.parse(new TextDecoder().decode(msg.data)); } catch { return; }
      if (!task || task.type !== 'memory.search') return;
      const replyTo = task.replyTo;
      if (!replyTo) return;

      const queryReq = {
        version: 'v1',
        namespace: task.namespace || NAMESPACE,
        text: task.input?.text,
        vector: task.input?.vector,
        limit: task.input?.limit ?? 5,
      };

      try {
        const rep = await nc.request('memory.query.v1', Buffer.from(JSON.stringify(queryReq)), { timeout: 5000 });
        const data = JSON.parse(new TextDecoder().decode(rep.data));
        const out = {
          id: task.id,
          version: 'v1',
          taskType: 'memory.search',
          ok: true,
          output: { results: data.results || [] },
          error: null,
          agentId: AGENT_ID,
          namespace: NAMESPACE,
          correlationId: task.correlationId,
          elapsedMs: 1,
          respondedAt: nowIso(),
          logs: [{ level: 'info', message: 'searched', ts: nowIso() }],
        };
        nc.publish(replyTo, Buffer.from(JSON.stringify(out)));
      } catch (e) {
        const out = {
          id: task.id,
          version: 'v1',
          taskType: 'memory.search',
          ok: false,
          output: null,
          error: { code: 'search.failed', message: e?.message || 'failed' },
          agentId: AGENT_ID,
          namespace: NAMESPACE,
          correlationId: task.correlationId,
          elapsedMs: 0,
          respondedAt: nowIso(),
          logs: [{ level: 'error', message: 'failed', ts: nowIso() }],
        };
        nc.publish(replyTo, Buffer.from(JSON.stringify(out)));
      }
    }
  });

  console.log('Search agent started');
}

main().catch((e) => { console.error(e); process.exit(1); }); 