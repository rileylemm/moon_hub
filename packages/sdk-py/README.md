# Moonhub Python SDK

## Install

```
pip install moonhub-sdk
```

## Usage

```python
import asyncio
from moonhub_sdk import MoonhubClient

async def main():
    client = MoonhubClient(nats_url="nats://localhost:4222", namespace="default")
    await client.connect()
    
    # Register + heartbeat
    await client.register_agent({
        "id": "agent.echo.001",
        "name": "echo-agent",
        "caps": ["echo"],
        "namespace": "default",
    })
    await client.start_heartbeat("agent.echo.001", interval_ms=10000)

    # Request memory query with retry/backoff
    res = await client.request_with_retry(
        "memory.query.v1",
        {"version": "v1", "namespace": "default", "text": "hello", "limit": 3},
        timeout=2.0,
        retries=2,
        backoff_ms=250,
    )
    print(res)

    await client.close()

asyncio.run(main())
```

## API
- `MoonhubClient(nats_url, namespace="default")`
- `connect()` / `close()`
- `publish(subject, payload)`
- `subscribe(subject, handler)`
- `request(subject, payload, timeout=5.0)`
- `request_with_retry(subject, payload, timeout=5.0, retries=2, backoff_ms=250)`
- `register_agent(payload)`
- `heartbeat(payload)`
- `start_heartbeat(agent_id, interval_ms=10000, extras=None)`
- `create_task_v1(payload)` 