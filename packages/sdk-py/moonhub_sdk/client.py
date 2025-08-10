import asyncio
import json
from typing import Any, Callable, Optional

import nats


class MoonhubClient:
    def __init__(self, nats_url: str, namespace: str = "default") -> None:
        self._nats_url = nats_url
        self._namespace = namespace
        self._nc: Optional[nats.NATS] = None
        self._heartbeat_task: Optional[asyncio.Task] = None

    async def connect(self) -> None:
        self._nc = await nats.connect(servers=[self._nats_url])

    async def close(self) -> None:
        if self._heartbeat_task is not None:
            self._heartbeat_task.cancel()
            try:
                await self._heartbeat_task
            except Exception:
                pass
            self._heartbeat_task = None
        if self._nc is not None:
            await self._nc.drain()

    async def publish(self, subject: str, payload: Any) -> None:
        assert self._nc is not None
        await self._nc.publish(subject, json.dumps(payload).encode("utf-8"))

    async def subscribe(self, subject: str, handler: Callable[[Any], Any]) -> None:
        assert self._nc is not None

        async def _cb(msg: nats.aio.client.Msg) -> None:
            try:
                data = json.loads(msg.data.decode("utf-8"))
                result = handler(data)
                if asyncio.iscoroutine(result):
                    await result
            except Exception:
                pass

        await self._nc.subscribe(subject, cb=_cb)

    async def request(self, subject: str, payload: Any, timeout: float = 5.0) -> Any:
        assert self._nc is not None
        msg = await self._nc.request(subject, json.dumps(payload).encode("utf-8"), timeout=timeout)
        return json.loads(msg.data.decode("utf-8"))

    async def request_with_retry(
        self,
        subject: str,
        payload: Any,
        timeout: float = 5.0,
        retries: int = 2,
        backoff_ms: int = 250,
    ) -> Any:
        last_err: Optional[Exception] = None
        for attempt in range(retries + 1):
            try:
                return await self.request(subject, payload, timeout=timeout)
            except Exception as e:  # noqa: BLE001
                last_err = e
                if attempt == retries:
                    break
                await asyncio.sleep((backoff_ms * max(1, attempt)) / 1000)
        if last_err is not None:
            raise last_err
        raise RuntimeError("request_with_retry failed")

    async def register_agent(self, payload: Any) -> None:
        body = {"namespace": self._namespace, **payload}
        await self.publish("agent.register", body)

    async def heartbeat(self, payload: Any) -> None:
        body = {"namespace": self._namespace, **payload}
        await self.publish("agent.heartbeat", body)

    async def start_heartbeat(self, agent_id: str, interval_ms: int = 10000, extras: Optional[dict] = None) -> None:
        if self._heartbeat_task is not None:
            self._heartbeat_task.cancel()
            try:
                await self._heartbeat_task
            except Exception:
                pass

        async def _beat() -> None:
            while True:
                try:
                    await self.heartbeat({"id": agent_id, "health": "ok", **(extras or {})})
                except Exception:
                    pass
                await asyncio.sleep(interval_ms / 1000)

        self._heartbeat_task = asyncio.create_task(_beat())

    async def create_task_v1(self, payload: Any) -> None:
        body = {"namespace": self._namespace, **payload}
        await self.publish("task.create.v1", body) 