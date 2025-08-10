import { useEffect, useState } from 'react';

type Agent = {
  id: string;
  name: string;
  version?: string;
  caps: string[];
  last_seen?: string;
  namespace: string;
};

export default function Home() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [text, setText] = useState('hello from UI');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('http://registry.localhost/agents')
      .then(r => r.json())
      .then(setAgents)
      .catch(() => setAgents([]));
  }, []);

  const sendEcho = async () => {
    setError(null);
    setResult(null);
    try {
      const r = await fetch('http://orchestrator.localhost/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'echo', input: { text }, wait: true, timeoutMs: 5000 })
      });
      const data = await r.json();
      setResult(data);
    } catch (e: any) {
      setError(e?.message || 'failed');
    }
  };

  return (
    <div style={{ maxWidth: 720, margin: '40px auto', fontFamily: 'system-ui, sans-serif' }}>
      <h1>Moonhub</h1>
      <section>
        <h2>Agents</h2>
        <ul>
          {agents.map(a => (
            <li key={a.id}>
              {a.name} ({a.id}) caps=[{a.caps.join(', ')}] last_seen={a.last_seen}
            </li>
          ))}
          {agents.length === 0 && <li>No agents</li>}
        </ul>
      </section>
      <section>
        <h2>Echo</h2>
        <input value={text} onChange={e => setText(e.target.value)} style={{ width: '100%', padding: 8 }} />
        <button onClick={sendEcho} style={{ marginTop: 8 }}>Send</button>
        {error && <pre style={{ color: 'red' }}>{error}</pre>}
        {result && <pre>{JSON.stringify(result, null, 2)}</pre>}
      </section>
    </div>
  );
} 