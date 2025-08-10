import asyncio
from moonhub_sdk import MoonhubClient

NATS_URL = 'nats://localhost:4222'
NAMESPACE = 'default'

async def main():
    client = MoonhubClient(NATS_URL, NAMESPACE)
    await client.connect()

    res = await client.request_with_retry(
        'memory.query.v1',
        { 'version': 'v1', 'namespace': NAMESPACE, 'text': 'hello', 'limit': 3 },
        timeout=2.0,
        retries=2,
        backoff_ms=250,
    )
    print('query result', res)

    await client.close()

asyncio.run(main()) 