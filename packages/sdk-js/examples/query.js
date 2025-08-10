import { MoonhubClient } from '../dist/index.js';

const NATS_URL = process.env.NATS_URL || 'nats://localhost:4222';
const NAMESPACE = process.env.MOONHUB_NAMESPACE || 'default';

async function main() {
  const client = new MoonhubClient({ natsUrl: NATS_URL, namespace: NAMESPACE });
  await client.connect();

  const result = await client.requestWithRetry('memory.query.v1', {
    version: 'v1',
    namespace: NAMESPACE,
    text: 'hello',
    limit: 3,
  }, { timeoutMs: 2000, retries: 2, backoffMs: 250 });

  console.log('query result', result);
  await client.close();
}

main().catch((e) => { console.error(e); process.exit(1); }); 