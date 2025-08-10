import { connect } from 'nats';
import chokidar from 'chokidar';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';
const AGENT_ID = process.env.AGENT_ID || 'agent.file.watcher.001';
const WATCH_PATH = process.env.WATCH_PATH || '/data/watch';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://ollama:11434';
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text';

function nowIso() { return new Date().toISOString(); }
function sha1(s) { return createHash('sha1').update(s).digest('hex'); }

async function embed(text) {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: OLLAMA_EMBED_MODEL, input: text })
    });
    const data = await res.json();
    const vec = data?.embedding || data?.data?.[0]?.embedding;
    if (Array.isArray(vec)) return vec;
  } catch {}
  return undefined;
}

async function ingest(nc, filePath) {
  try {
    const ext = (filePath.split('.').pop() || '').toLowerCase();
    if (!['md', 'txt'].includes(ext)) return;
    const abs = resolve(filePath);
    const buf = await readFile(abs);
    const text = buf.toString('utf8');
    const id = `file:${sha1(abs)}`;
    const vector = await embed(text.slice(0, 4000));
    const payload = {
      version: 'v1',
      namespace: NAMESPACE,
      id,
      text,
      meta: { path: abs, size: buf.length, ingestedAt: nowIso() },
      vector,
    };
    nc.publish('memory.write.v1', Buffer.from(JSON.stringify(payload)));
    console.log('ingested', abs, '=>', id);
  } catch (e) {
    console.error('ingest failed', e?.message || e);
  }
}

async function main() {
  const nc = await connect({ servers: NATS_URL });
  nc.publish('agent.register', Buffer.from(JSON.stringify({ id: AGENT_ID, name: 'file-watcher', version: '0.1.0', caps: ['fs.watch'], namespace: NAMESPACE, registeredAt: nowIso() })));
  setInterval(() => nc.publish('agent.heartbeat', Buffer.from(JSON.stringify({ id: AGENT_ID, last_seen: nowIso(), health: 'ok', namespace: NAMESPACE }))), 10000);

  const watcher = chokidar.watch(WATCH_PATH, { ignoreInitial: false, awaitWriteFinish: { stabilityThreshold: 200 } });
  watcher.on('add', (p) => ingest(nc, p));
  watcher.on('change', (p) => ingest(nc, p));

  console.log('File watcher started on', WATCH_PATH);
}

main().catch((e) => { console.error(e); process.exit(1); }); 