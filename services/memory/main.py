import asyncio
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Column, String, Text, TIMESTAMP, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import declarative_base, sessionmaker

import nats
import httpx

Base = declarative_base()


class Doc(Base):
    __tablename__ = "docs"

    namespace = Column(Text, primary_key=True)
    id = Column(String, primary_key=True)
    meta = Column(JSON, nullable=True)
    text = Column(Text, nullable=True)
    vector = Column(JSON, nullable=True)
    updated_at = Column(TIMESTAMP(timezone=True), nullable=True)


class UpsertRequest(BaseModel):
    version: str = Field(pattern="^v1$")
    namespace: str = "default"
    id: str
    text: Optional[str] = None
    meta: Optional[Dict[str, Any]] = None
    vector: Optional[List[float]] = None


class QueryRequest(BaseModel):
    version: str = Field(pattern="^v1$")
    namespace: str = "default"
    text: Optional[str] = None
    vector: Optional[List[float]] = None
    limit: int = 5


class QueryResult(BaseModel):
    id: str
    score: float
    meta: Optional[Dict[str, Any]]
    text: Optional[str]


class QueryResponse(BaseModel):
    results: List[QueryResult]


def to_asyncpg_url(url: str) -> str:
    if url.startswith("postgresql+asyncpg://"):
        return url
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+asyncpg://", 1)
    return url


app = FastAPI(title="Moonhub Memory")


DATABASE_URL = to_asyncpg_url(os.getenv("POSTGRES_URL", "postgresql+asyncpg://postgres:password@postgres:5432/moonhub"))
NATS_URL = os.getenv("NATS_URL", "nats://nats:4222")
DEFAULT_NAMESPACE = os.getenv("MOONHUB_NAMESPACE", "default")
QDRANT_URL = os.getenv("QDRANT_URL", "http://qdrant:6333")

engine = create_async_engine(DATABASE_URL, echo=False, future=True)
AsyncSessionLocal = sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

nc: Optional[nats.NATS] = None
http_client: Optional[httpx.AsyncClient] = None

# Track vector dimension per namespace (in-memory for now)
vector_dims_by_namespace: Dict[str, int] = {}


async def ensure_qdrant_collection(namespace: str, dim: int) -> None:
    if not QDRANT_URL:
        return
    assert http_client is not None
    collection = f"docs_{namespace}"
    try:
        r = await http_client.get(f"{QDRANT_URL}/collections/{collection}")
        if r.status_code == 200:
            return
    except Exception:
        return
    try:
        body = {"vectors": {"size": dim, "distance": "Cosine"}}
        await http_client.put(f"{QDRANT_URL}/collections/{collection}", json=body, timeout=10.0)
    except Exception:
        pass


async def qdrant_upsert(namespace: str, doc_id: str, vector: Optional[List[float]], payload: Dict[str, Any]) -> None:
    if not vector:
        return
    assert http_client is not None
    collection = f"docs_{namespace}"
    try:
        await ensure_qdrant_collection(namespace, len(vector))
        body = {
            "points": [
                {
                    "id": f"{namespace}:{doc_id}",
                    "vector": vector,
                    "payload": payload,
                }
            ]
        }
        await http_client.put(f"{QDRANT_URL}/collections/{collection}/points?wait=true", json=body, timeout=10.0)
    except Exception:
        pass


async def qdrant_search(namespace: str, vector: List[float], limit: int) -> List[QueryResult]:
    assert http_client is not None
    collection = f"docs_{namespace}"
    try:
        await ensure_qdrant_collection(namespace, len(vector))
        body = {"vector": vector, "limit": limit, "with_payload": True}
        r = await http_client.post(f"{QDRANT_URL}/collections/{collection}/points/search", json=body, timeout=10.0)
        r.raise_for_status()
        data = r.json()
        results: List[QueryResult] = []
        for item in data.get("result", []):
            payload = item.get("payload") or {}
            results.append(QueryResult(
                id=str(item.get("id")),
                score=float(item.get("score", 0.0)),
                meta=payload.get("meta"),
                text=payload.get("text"),
            ))
        return results
    except Exception:
        return []


async def text_search(session: AsyncSession, namespace: str, text: str, limit: int) -> List[QueryResult]:
    try:
        stmt = (
            select(Doc.id, Doc.meta, Doc.text)
            .where(Doc.namespace == namespace)
            .where(Doc.text.ilike(f"%{text}%"))
            .limit(limit)
        )
        rows = (await session.execute(stmt)).all()
        results: List[QueryResult] = []
        for row in rows:
            m = row._mapping
            results.append(
                QueryResult(id=m["id"], score=1.0, meta=m["meta"], text=m["text"])  # naive score
            )
        return results
    except Exception:
        return []


async def upsert_doc(session: AsyncSession, payload: Dict[str, Any]) -> None:
    now = datetime.now(timezone.utc)
    values = {
        "namespace": payload.get("namespace", DEFAULT_NAMESPACE),
        "id": payload.get("id"),
        "meta": payload.get("meta"),
        "text": payload.get("text"),
        "vector": payload.get("vector"),
        "updated_at": now,
    }
    if not values["id"]:
        return
    # Validate vector dimension per namespace
    vec = values.get("vector")
    if vec is not None:
        ns = values["namespace"]
        dim = len(vec)
        known = vector_dims_by_namespace.get(ns)
        if known is None:
            vector_dims_by_namespace[ns] = dim
        elif known != dim:
            raise HTTPException(status_code=400, detail=f"vector dimension mismatch for namespace {ns}: expected {known}, got {dim}")

    stmt = pg_insert(Doc).values(**values)
    stmt = stmt.on_conflict_do_update(
        index_elements=[Doc.namespace, Doc.id],
        set_={
            "meta": stmt.excluded.meta,
            "text": stmt.excluded.text,
            "vector": stmt.excluded.vector,
            "updated_at": stmt.excluded.updated_at,
        },
    )
    await session.execute(stmt)
    await qdrant_upsert(values["namespace"], values["id"], values.get("vector"), {"meta": values.get("meta"), "text": values.get("text")})


@app.on_event("startup")
async def on_startup() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async def nats_worker() -> None:
        global nc
        global http_client
        nc = await nats.connect(servers=[NATS_URL])
        http_client = httpx.AsyncClient()

        async def handle_write(msg: nats.aio.client.Msg) -> None:
            try:
                payload = json.loads(msg.data.decode("utf-8"))
            except Exception:
                return
            async with AsyncSessionLocal() as session:
                await upsert_doc(session, payload)
                await session.commit()

        async def handle_query(msg: nats.aio.client.Msg) -> None:
            try:
                req = json.loads(msg.data.decode("utf-8"))
            except Exception:
                return
            results: List[QueryResult] = []
            if isinstance(req, dict) and req.get("version") == "v1":
                namespace = req.get("namespace") or DEFAULT_NAMESPACE
                vector = req.get("vector")
                text = req.get("text")
                limit = int(req.get("limit") or 5)
                if vector:
                    results = await qdrant_search(namespace, vector, limit)
                elif text:
                    async with AsyncSessionLocal() as session:
                        results = await text_search(session, namespace, text, limit)
                else:
                    results = []
            resp = {"results": [r.model_dump() for r in results]}
            try:
                await nc.publish(msg.reply, json.dumps(resp).encode("utf-8"))
            except Exception:
                pass

        await nc.subscribe("memory.write.v1", cb=handle_write)
        await nc.subscribe("memory.query.v1", cb=handle_query)

    asyncio.create_task(nats_worker())


@app.on_event("shutdown")
async def on_shutdown() -> None:
    global http_client
    if http_client is not None:
        await http_client.aclose()


@app.get("/health")
async def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.post("/memory/upsert")
async def http_upsert(req: UpsertRequest) -> Dict[str, str]:
    async with AsyncSessionLocal() as session:
        await upsert_doc(session, req.model_dump())
        await session.commit()
    return {"status": "ok"}


@app.post("/memory/query", response_model=QueryResponse)
async def http_query(req: QueryRequest) -> QueryResponse:
    if req.vector:
        results = await qdrant_search(req.namespace or DEFAULT_NAMESPACE, req.vector, req.limit)
        return QueryResponse(results=results)
    if req.text:
        async with AsyncSessionLocal() as session:
            results = await text_search(session, req.namespace or DEFAULT_NAMESPACE, req.text, req.limit)
            return QueryResponse(results=results)
    return QueryResponse(results=[])


@app.get("/memory/list")
async def http_list() -> Dict[str, Any]:
    async with AsyncSessionLocal() as session:
        stmt = select(Doc.namespace, Doc.id, Doc.meta, Doc.text, Doc.updated_at).limit(20)
        rows = (await session.execute(stmt)).all()
        items = []
        for row in rows:
            m = row._mapping
            items.append({
                "namespace": m["namespace"],
                "id": m["id"],
                "meta": m["meta"],
                "text": m["text"][:200] if m["text"] else None,
                "updated_at": m["updated_at"].isoformat() if m["updated_at"] else None,
            })
        return {"items": items} 