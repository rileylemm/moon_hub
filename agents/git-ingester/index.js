import { connect } from 'nats';
import { exec as _exec } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const exec = promisify(_exec);

const NATS_URL = process.env.NATS_URL || 'nats://nats:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';
const AGENT_ID = process.env.AGENT_ID || 'agent.git.ingester.001';
const GIT_CACHE_DIR = process.env.GIT_CACHE_DIR || '/data/git_cache';
const MAX_FILE_MB = parseInt(process.env.MAX_FILE_MB || '2', 10);
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://ollama:11434';
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text';

function nowIso() { return new Date().toISOString(); }

async function ensureRepo(repoUrl, branch) {
  const name = repoUrl.replace(/[/:.]+/g, '_');
  const dest = resolve(GIT_CACHE_DIR, name);
  try {
    await exec(`test -d ${dest} || git clone --depth=1 ${repoUrl} ${dest}`);
    await exec(`git -C ${dest} fetch --depth=1 origin ${branch || 'HEAD'}`);
    if (branch) await exec(`git -C ${dest} checkout ${branch}`);
    await exec(`git -C ${dest} pull --depth=1`);
  } catch (e) {
    // ignore
  }
  return dest;
}

async function embed(text) {
  try {
    const r = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: OLLAMA_EMBED_MODEL, input: text })
    });
    const data = await r.json();
    const vec = data?.embedding || data?.data?.[0]?.embedding;
    if (Array.isArray(vec)) return vec;
  } catch {}
  return undefined;
}

async function walkAndIngest(nc, root, repoUrl, branch) {
  const targets = [];
  const entries = ['README.md', 'README', 'docs'];
  for (const ent of entries) {
    targets.push(join(root, ent));
  }

  // ingest files
  let count = 0;
  for (const t of targets) {
    try {
      const s = await stat(t);
      if (s.isDirectory()) {
        const files = await readdir(t);
        for (const f of files) {
          const p = join(t, f);
          const fs = await stat(p);
          if (fs.isFile() && fs.size <= MAX_FILE_MB * 1024 * 1024 && /\.(md|txt)$/i.test(p)) {
            const text = (await readFile(p)).toString('utf8');
            const id = `repo:${repoUrl}:${p.replace(root + '/', '')}`;
            const vector = await embed(text.slice(0, 4000));
            const payload = { version: 'v1', namespace: NAMESPACE, id, text, meta: { repo: repoUrl, path: p.replace(root + '/', ''), branch, ingestedAt: nowIso() }, vector };
            nc.publish('memory.write.v1', Buffer.from(JSON.stringify(payload)));
            count += 1;
          }
        }
      } else if (s.isFile() && s.size <= MAX_FILE_MB * 1024 * 1024) {
        const text = (await readFile(t)).toString('utf8');
        const id = `repo:${repoUrl}:${t.replace(root + '/', '')}`;
        const vector = await embed(text.slice(0, 4000));
        const payload = { version: 'v1', namespace: NAMESPACE, id, text, meta: { repo: repoUrl, path: t.replace(root + '/', ''), branch, ingestedAt: nowIso() }, vector };
        nc.publish('memory.write.v1', Buffer.from(JSON.stringify(payload)));
        count += 1;
      }
    } catch {
      // skip missing
    }
  }
  return count;
}

async function main() {
  const nc = await connect({ servers: NATS_URL });
  nc.publish('agent.register', Buffer.from(JSON.stringify({ id: AGENT_ID, name: 'git-ingester', version: '0.1.0', caps: ['git.ingest'], namespace: NAMESPACE, registeredAt: nowIso() })));
  setInterval(() => nc.publish('agent.heartbeat', Buffer.from(JSON.stringify({ id: AGENT_ID, last_seen: nowIso(), health: 'ok', namespace: NAMESPACE }))), 10000);

  nc.subscribe('task.create.v1', {
    callback: async (_err, msg) => {
      let task;
      try { task = JSON.parse(new TextDecoder().decode(msg.data)); } catch { return; }
      if (!task || task.type !== 'git.ingest') return;
      const replyTo = task.replyTo; if (!replyTo) return;

      const repo = task.input?.repo; const branch = task.input?.branch;
      if (!repo) return;

      let filesIngested = 0;
      try {
        const root = await ensureRepo(repo, branch);
        filesIngested = await walkAndIngest(nc, root, repo, branch);
        const out = { id: task.id, version: 'v1', taskType: 'git.ingest', ok: true, output: { repo, branch, filesIngested }, error: null, agentId: AGENT_ID, namespace: NAMESPACE, correlationId: task.correlationId, elapsedMs: 1, respondedAt: nowIso(), logs: [{ level: 'info', message: 'ingested', ts: nowIso() }] };
        nc.publish(replyTo, Buffer.from(JSON.stringify(out)));
      } catch (e) {
        const out = { id: task.id, version: 'v1', taskType: 'git.ingest', ok: false, output: null, error: { code: 'git.ingest.failed', message: e?.message || 'failed' }, agentId: AGENT_ID, namespace: NAMESPACE, correlationId: task.correlationId, elapsedMs: 0, respondedAt: nowIso(), logs: [{ level: 'error', message: 'failed', ts: nowIso() }] };
        nc.publish(replyTo, Buffer.from(JSON.stringify(out)));
      }
    }
  });

  console.log('Git Ingester agent started');
}

main().catch((e) => { console.error(e); process.exit(1); }); 