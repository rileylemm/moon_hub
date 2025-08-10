import asyncio
import os
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import nats

NATS_URL = os.getenv("NATS_URL", "nats://nats:4222")
DEFAULT_NAMESPACE = os.getenv("MOONHUB_NAMESPACE", "default")

app = FastAPI(title="Moonhub Orchestrator")

nc: Optional[nats.NATS] = None
results_by_id: Dict[str, Dict[str, Any]] = {}
dead_letters: list[Dict[str, Any]] = []


class CreateTaskRequest(BaseModel):
    type: str
    input: Dict[str, Any]
    namespace: str = DEFAULT_NAMESPACE
    priority: Optional[str] = Field(default="normal")
    wait: bool = False
    timeoutMs: int = 15000


class CreateTaskResponse(BaseModel):
    id: str
    replyTo: str
    waited: bool
    result: Optional[Dict[str, Any]] = None


@app.on_event("startup")
async def on_startup() -> None:
    global nc
    nc = await nats.connect(servers=[NATS_URL])


@app.on_event("shutdown")
async def on_shutdown() -> None:
    global nc
    if nc is not None:
        await nc.drain()


@app.get("/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/tasks/{task_id}")
async def get_task(task_id: str) -> Dict[str, Any]:
    return results_by_id.get(task_id, {"id": task_id, "result": None})


@app.get("/dead")
async def get_dead_letters() -> Dict[str, Any]:
    return {"dead": dead_letters[-100:]}


@app.post("/tasks", response_model=CreateTaskResponse)
async def create_task(req: CreateTaskRequest) -> CreateTaskResponse:
    if nc is None:
        raise HTTPException(status_code=503, detail="NATS not connected")

    task_id = str(uuid.uuid4())
    reply_to = f"reply.{task_id}"

    payload = {
        "id": task_id,
        "version": "v1",
        "type": req.type,
        "input": req.input,
        "replyTo": reply_to,
        "priority": req.priority,
        "namespace": req.namespace or DEFAULT_NAMESPACE,
        "correlationId": task_id,
        "timeoutMs": req.timeoutMs,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "metadata": {"requestedBy": "orchestrator"},
    }

    waited = False
    result_data: Optional[Dict[str, Any]] = None

    if req.wait:
        future: asyncio.Future = asyncio.get_event_loop().create_future()

        async def on_reply(msg: nats.aio.client.Msg) -> None:
            nonlocal future, result_data
            try:
                data = json.loads(msg.data.decode("utf-8"))
            except Exception:
                data = None
            result_data = data
            results_by_id[task_id] = {"id": task_id, "result": data}
            if not future.done():
                future.set_result(data)

        sub = await nc.subscribe(reply_to, cb=on_reply, max_msgs=1)
        try:
            await nc.publish("task.create.v1", json.dumps(payload).encode("utf-8"))
            await nc.flush(timeout=1)
            result_data = await asyncio.wait_for(future, timeout=req.timeoutMs / 1000)
            waited = True
        except asyncio.TimeoutError:
            waited = True
            dead = {
                "id": task_id,
                "cause": "timeout",
                "namespace": payload["namespace"],
                "correlationId": task_id,
                "publishedAt": payload["createdAt"],
            }
            dead_letters.append(dead)
            try:
                await nc.publish("task.dead.v1", json.dumps(dead).encode("utf-8"))
            except Exception:
                pass
            result_data = None
        finally:
            try:
                await nc.flush(timeout=1)
                await sub.drain()
            except Exception:
                pass
    else:
        await nc.publish("task.create.v1", json.dumps(payload).encode("utf-8"))
        await nc.flush(timeout=1)

    return CreateTaskResponse(id=task_id, replyTo=reply_to, waited=waited, result=result_data) 