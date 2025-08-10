import { connect } from 'nats';

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';
const AGENT_ID = process.env.AGENT_ID || 'agent.health.001';
const HEARTBEAT_MAX_AGE_MS = parseInt(process.env.HEARTBEAT_MAX_AGE_MS || '30000', 10);

function nowIso() { return new Date().toISOString(); }

async function main() {
  const nc = await connect({ servers: NATS_URL });

  // Register
  nc.publish('agent.register', Buffer.from(JSON.stringify({ id: AGENT_ID, name: 'health-agent', version: '0.1.0', caps: ['health.monitor'], namespace: NAMESPACE, registeredAt: nowIso() })));
  setInterval(() => nc.publish('agent.heartbeat', Buffer.from(JSON.stringify({ id: AGENT_ID, last_seen: nowIso(), health: 'ok', namespace: NAMESPACE }))), 10000);

  const lastSeen = new Map();

  // Track heartbeats
  nc.subscribe('agent.heartbeat', {
    callback: (_err, msg) => {
      try {
        const hb = JSON.parse(new TextDecoder().decode(msg.data));
        if (!hb?.id) return;
        lastSeen.set(hb.id, Date.now());
      } catch {}
    }
  });

  // Periodic check
  setInterval(() => {
    const now = Date.now();
    for (const [id, ts] of lastSeen.entries()) {
      const age = now - ts;
      if (age > HEARTBEAT_MAX_AGE_MS) {
        const dead = { id, cause: 'heartbeat.missed', missedForMs: age, namespace: NAMESPACE, publishedAt: nowIso() };
        nc.publish('task.dead.v1', Buffer.from(JSON.stringify(dead)));
      }
    }
  }, Math.max(5000, Math.floor(HEARTBEAT_MAX_AGE_MS / 3)));

  console.log('Health agent started');
}

main().catch((e) => { console.error(e); process.exit(1); }); 