const { connect, StringCodec } = require('nats');

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';
const AGENT_ID = process.env.AGENT_ID || 'agent.chat.001';
const HEARTBEAT_INTERVAL_MS = parseInt(process.env.HEARTBEAT_INTERVAL_MS || '15000', 10);
const CHAT_TOP_K = parseInt(process.env.CHAT_TOP_K || '3', 10);

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://ollama:11434';
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text';
const OLLAMA_CHAT_MODEL = process.env.OLLAMA_CHAT_MODEL || 'llama3.1';

const sc = StringCodec();

function nowIso() { return new Date().toISOString(); }

async function httpJson(url, options) {
  const res = await fetch(url, options).catch(() => null);
  if (!res) return null;
  try { return await res.json(); } catch { return null; }
}

async function embed(text) {
  const data = await httpJson(`${OLLAMA_URL}/api/embeddings`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: OLLAMA_EMBED_MODEL, input: text })
  });
  const vec = data?.embedding || data?.data?.[0]?.embedding;
  return Array.isArray(vec) ? vec : undefined;
}

function cosineSim(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

async function generateAnswer(question, contexts) {
  const sys = "You are a helpful assistant. Use the provided CONTEXT to answer the QUESTION. If unsure, say you don't know.";
  const ctx = contexts.map((c, i) => `# Doc ${i + 1}\n${c.text}`).join('\n\n');
  const prompt = `CONTEXT:\n${ctx}\n\nQUESTION: ${question}\n\nAnswer:`;
  const data = await httpJson(`${OLLAMA_URL}/api/generate`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: OLLAMA_CHAT_MODEL, prompt: `${sys}\n\n${prompt}`, stream: false })
  });
  return data?.response || '';
}

async function main() {
  const nc = await connect({ servers: NATS_URL });
  console.log('Chat Agent connected to', NATS_URL);

  // Register agent
  const registerPayload = {
    id: AGENT_ID,
    name: 'chat-agent',
    version: '0.1.0',
    caps: ['chat.ask'],
    namespace: NAMESPACE,
    env: { RUNTIME: 'node' },
    meta: { author: 'moonhub' },
    registeredAt: nowIso(),
  };
  nc.publish('agent.register', sc.encode(JSON.stringify(registerPayload)));

  // Heartbeats
  setInterval(() => {
    const hb = { id: AGENT_ID, last_seen: nowIso(), health: 'ok', stats: {} };
    nc.publish('agent.heartbeat', sc.encode(JSON.stringify(hb)));
  }, HEARTBEAT_INTERVAL_MS).unref();

  // Handle chat tasks
  await nc.subscribe('task.create.v1', {
    callback: async (_err, msg) => {
      let task;
      try { task = JSON.parse(sc.decode(msg.data)); } catch { return; }
      try {
        if (!task || (task.type !== 'chat' && task.type !== 'chat.ask')) return;
        const replyTo = task.replyTo;
        if (!replyTo) return;
        const startedAt = Date.now();

        const namespace = task.namespace || NAMESPACE;
        const query = task.input?.query || task.input?.text || '';
        const topK = task.input?.topK || CHAT_TOP_K;

        let results = [];
        // First try vector search using query embedding
        let qvec = await embed(query);
        if (qvec && Array.isArray(qvec)) {
          try {
            const reqPayload = { version: 'v1', namespace, vector: qvec, limit: Math.max(5, topK) };
            const r = await nc.request('memory.query.v1', sc.encode(JSON.stringify(reqPayload)), { timeout: 5000 });
            const data = JSON.parse(sc.decode(r.data));
            results = Array.isArray(data?.results) ? data.results : [];
          } catch { results = []; }
        }
        // Fallback to text search
        if (results.length === 0) {
          try {
            const reqPayload = { version: 'v1', namespace, text: query, limit: Math.max(5, topK) };
            const r = await nc.request('memory.query.v1', sc.encode(JSON.stringify(reqPayload)), { timeout: 5000 });
            const data = JSON.parse(sc.decode(r.data));
            results = Array.isArray(data?.results) ? data.results : [];
          } catch { results = []; }
        }

        // Rerank by cosine similarity if vectors present
        if (qvec && results.some(r => Array.isArray(r?.meta?.vector))) {
          results = results.map(r => ({ ...r, _score2: cosineSim(qvec, r?.meta?.vector || r?.vector || []) }))
                           .sort((a, b) => (b._score2 || 0) - (a._score2 || 0));
        }
        const contexts = results.slice(0, topK).map(r => ({ id: r.id, text: r.text, meta: r.meta, score: r.score }));

        // Generate answer via LLM
        const answer = await generateAnswer(query, contexts);

        const result = {
          id: task.id,
          version: 'v1',
          taskType: 'chat.ask',
          ok: true,
          output: { question: query, answer, usedSemantic: true, topK, context: contexts },
          error: null,
          agentId: AGENT_ID,
          namespace,
          correlationId: task.correlationId,
          elapsedMs: Date.now() - startedAt,
          respondedAt: nowIso(),
          logs: [{ level: 'info', message: 'chat processed', ts: nowIso() }],
        };
        nc.publish(replyTo, sc.encode(JSON.stringify(result)));
        console.log('chat answered', task.id);
      } catch (e) {
        try {
          const fail = {
            id: task?.id,
            version: 'v1',
            taskType: 'chat.ask',
            ok: false,
            output: null,
            error: { code: 'chat.error', message: e?.message || 'failed', details: null },
            agentId: AGENT_ID,
            namespace: task?.namespace || NAMESPACE,
            correlationId: task?.correlationId,
            elapsedMs: 0,
            respondedAt: nowIso(),
            logs: [{ level: 'error', message: 'failed', ts: nowIso() }],
          };
          if (task?.replyTo) nc.publish(task.replyTo, sc.encode(JSON.stringify(fail)));
        } catch {}
      }
    }
  });
}

main().catch((e) => {
  console.error('chat agent error', e);
  process.exit(1);
}); 