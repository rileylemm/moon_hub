import asyncio
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import FastAPI
from pydantic import BaseModel
from sqlalchemy import JSON, Column, String, Text, TIMESTAMP
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import declarative_base, sessionmaker

import nats

Base = declarative_base()


class Agent(Base):
    __tablename__ = "agents"

    id = Column(String, primary_key=True)
    name = Column(String, nullable=False)
    version = Column(String, nullable=True)
    caps = Column(JSON, nullable=False, default=list)
    last_seen = Column(TIMESTAMP(timezone=True), nullable=True)
    namespace = Column(Text, nullable=False, default="default")


class HealthResponse(BaseModel):
    status: str


class AgentOut(BaseModel):
    id: str
    name: str
    version: Optional[str]
    caps: List[str]
    last_seen: Optional[datetime]
    namespace: str


def to_asyncpg_url(url: str) -> str:
    if url.startswith("postgresql+asyncpg://"):
        return url
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+asyncpg://", 1)
    return url


def parse_ts(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        if isinstance(value, str):
            # Support Z suffix
            if value.endswith("Z"):
                return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
            return datetime.fromisoformat(value).astimezone(timezone.utc)
        if isinstance(value, datetime):
            return value.astimezone(timezone.utc)
    except Exception:
        return None
    return None


app = FastAPI(title="Moonhub Registry")


DATABASE_URL = to_asyncpg_url(os.getenv("POSTGRES_URL", "postgresql+asyncpg://postgres:password@postgres:5432/moonhub"))
NATS_URL = os.getenv("NATS_URL", "nats://nats:4222")
DEFAULT_NAMESPACE = os.getenv("MOONHUB_NAMESPACE", "default")

engine = create_async_engine(DATABASE_URL, echo=False, future=True)
AsyncSessionLocal = sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

nc: Optional[nats.NATS] = None


async def upsert_agent(session: AsyncSession, payload: Dict[str, Any]) -> None:
    agent_id = payload.get("id")
    if not agent_id:
        return
    now = datetime.now(timezone.utc)
    last_seen = parse_ts(payload.get("last_seen")) or parse_ts(payload.get("registeredAt")) or now
    values = {
        "id": agent_id,
        "name": payload.get("name", agent_id),
        "version": payload.get("version"),
        "caps": payload.get("caps", []),
        "last_seen": last_seen,
        "namespace": payload.get("namespace", DEFAULT_NAMESPACE),
    }
    stmt = pg_insert(Agent).values(**values)
    stmt = stmt.on_conflict_do_update(index_elements=[Agent.id], set_=values)
    await session.execute(stmt)


async def update_last_seen(session: AsyncSession, payload: Dict[str, Any]) -> None:
    agent_id = payload.get("id")
    if not agent_id:
        return
    now = datetime.now(timezone.utc)
    last_seen = parse_ts(payload.get("last_seen")) or now
    values = {
        "id": agent_id,
        "name": payload.get("name", agent_id),
        "version": payload.get("version"),
        "caps": payload.get("caps", []),
        "last_seen": last_seen,
        "namespace": payload.get("namespace", DEFAULT_NAMESPACE),
    }
    stmt = pg_insert(Agent).values(**values)
    stmt = stmt.on_conflict_do_update(index_elements=[Agent.id], set_={"last_seen": values["last_seen"]})
    await session.execute(stmt)


@app.on_event("startup")
async def on_startup() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async def nats_worker() -> None:
        global nc
        nc = await nats.connect(servers=[NATS_URL])

        async def handle_register(msg: nats.aio.client.Msg) -> None:
            try:
                payload = json.loads(msg.data.decode("utf-8"))
            except Exception:
                return
            async with AsyncSessionLocal() as session:
                await upsert_agent(session, payload)
                await session.commit()

        async def handle_heartbeat(msg: nats.aio.client.Msg) -> None:
            try:
                payload = json.loads(msg.data.decode("utf-8"))
            except Exception:
                return
            async with AsyncSessionLocal() as session:
                await update_last_seen(session, payload)
                await session.commit()

        await nc.subscribe("agent.register", cb=handle_register)
        await nc.subscribe("agent.heartbeat", cb=handle_heartbeat)

    asyncio.create_task(nats_worker())


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(status="ok")


@app.get("/agents", response_model=List[AgentOut])
async def list_agents() -> List[AgentOut]:
    async with AsyncSessionLocal() as session:
        result = await session.execute(
            Agent.__table__.select().order_by(Agent.last_seen.desc().nullslast())
        )
        rows = result.fetchall()
        agents: List[AgentOut] = []
        for row in rows:
            data = row._mapping
            agents.append(
                AgentOut(
                    id=data["id"],
                    name=data["name"],
                    version=data["version"],
                    caps=data["caps"] or [],
                    last_seen=data["last_seen"],
                    namespace=data["namespace"] or DEFAULT_NAMESPACE,
                )
            )
        return agents 