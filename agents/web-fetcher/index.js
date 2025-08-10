import { connect } from 'nats';
import { request } from 'undici';

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';
const AGENT_ID = process.env.AGENT_ID || 'agent.web.fetcher.001';
const FETCH_TIMEOUT_MS = parseInt(process.env.FETCH_TIMEOUT_MS || '10000', 10);
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://ollama:11434';
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text';

function nowIso() { return new Date().toISOString(); }

async function fetchText(url) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await request(url, { signal: controller.signal, headers: { 'user-agent': 'moonhub/0.1' } });
    const ct = res.headers['content-type'] || '';
    const body = await res.body.text();
    if (!ct.includes('text') && !ct.includes('html')) {
      return { title: undefined, text: undefined, bytes: body?.length || 0 };
    }
    // naive title extraction
    const title = (body.match(/<title>([^<]+)<\/title>/i) || [])[1];
    const text = body.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { title, text, bytes: body?.length || 0 };
  } finally {
    clearTimeout(t);
  }
}

async function embed(text) {
  try {
    const res = await request(`${OLLAMA_URL}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: OLLAMA_EMBED_MODEL, input: text })
    });
    const data = await res.body.json();
    const vec = data?.embedding || data?.data?.[0]?.embedding;
    if (Array.isArray(vec)) return vec;
  } catch {}
  return undefined;
}

async function main() {
  const nc = await connect({ servers: NATS_URL });

  // Register
  nc.publish('agent.register', Buffer.from(JSON.stringify({
    id: AGENT_ID,
    name: 'web-fetcher',
    version: '0.1.0',
    caps: ['web.fetch'],
    namespace: NAMESPACE,
    registeredAt: nowIso(),
  })));
  setInterval(() => {
    nc.publish('agent.heartbeat', Buffer.from(JSON.stringify({ id: AGENT_ID, last_seen: nowIso(), health: 'ok', namespace: NAMESPACE })));
  }, 10000);

  // Handle web.fetch
  nc.subscribe('task.create.v1', {
    callback: async (_err, msg) => {
      let task;
      try { task = JSON.parse(new TextDecoder().decode(msg.data)); } catch { return; }
      if (!task || task.type !== 'web.fetch') return;
      const replyTo = task.replyTo;
      if (!replyTo) return;
      const url = task.input?.url;
      const save = task.input?.save ?? true;
      if (!url) return;

      try {
        const { title, text, bytes } = await fetchText(url);
        let savedId = null;
        if (save && text) {
          const id = `url:${Buffer.from(url).toString('base64url')}`;
          const vector = await embed(text.slice(0, 4000));
          const payload = { version: 'v1', namespace: NAMESPACE, id, text, meta: { url, title, fetchedAt: nowIso() }, vector };
          nc.publish('memory.write.v1', Buffer.from(JSON.stringify(payload)));
          savedId = id;
        }
        const out = {
          id: task.id,
          version: 'v1',
          taskType: 'web.fetch',
          ok: true,
          output: { url, title, text: text?.slice(0, 5000), bytes, savedId },
          error: null,
          agentId: AGENT_ID,
          namespace: NAMESPACE,
          correlationId: task.correlationId,
          elapsedMs: 1,
          respondedAt: nowIso(),
          logs: [{ level: 'info', message: 'fetched', ts: nowIso() }],
        };
        nc.publish(replyTo, Buffer.from(JSON.stringify(out)));
      } catch (e) {
        const out = {
          id: task.id,
          version: 'v1',
          taskType: 'web.fetch',
          ok: false,
          output: null,
          error: { code: 'fetch.failed', message: e?.message || 'failed' },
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

  console.log('Web Fetcher agent started');
}

main().catch((e) => { console.error(e); process.exit(1); }); 