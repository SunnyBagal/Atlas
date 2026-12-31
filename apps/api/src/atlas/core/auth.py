import os
import secrets
import time
from collections import deque
from hashlib import sha256
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.exc import DataError, IntegrityError, SQLAlchemyError
from starlette.exceptions import HTTPException as StarletteError

from atlas.core.db import DATA, DB, WORKSPACE, conflict, encode, execute, first, one
from atlas.core.models import Input


def digest(s):
    return sha256(s.encode()).hexdigest()


def response(status, message, code=None, details=None):
    codes = {
        401: "unauthenticated",
        403: "forbidden",
        404: "not_found",
        409: "invalid_state",
        422: "validation_error",
        429: "rate_limited",
        503: "unavailable",
    }
    error = {"code": code or codes.get(status, "error"), "message": message}
    if details is not None:
        error["details"] = details
    return JSONResponse({"error": error}, status_code=status)


def install(app):
    @app.middleware("http")
    async def host(request: Request, call_next):
        ports = [
            os.getenv("ATLAS_WEB_PORT", "5173"),
            os.getenv("ATLAS_API_PORT", "8000"),
        ]
        hosts = {
            f"{host}:{port}" for port in ports for host in ["localhost", "127.0.0.1"]
        }
        if request.headers.get("host") not in hosts:
            return response(403, "Host not allowed")
        result = await call_next(request)
        result.headers["Cache-Control"] = "no-store"
        result.headers["X-Content-Type-Options"] = "nosniff"
        return result

    @app.exception_handler(IntegrityError)
    async def integrity(request, exc):
        return response(409, "Reference missing or record changed")

    @app.exception_handler(DataError)
    async def data_error(request, exc):
        return response(422, "Invalid field value")

    @app.exception_handler(SQLAlchemyError)
    async def unavailable(request, exc):
        return response(503, "Database unavailable")

    @app.exception_handler(StarletteError)
    async def error(request, exc):
        if isinstance(exc.detail, dict):
            return response(exc.status_code, **exc.detail)
        return response(exc.status_code, exc.detail)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return response(
            422,
            "Invalid request",
            details=[{"loc": x["loc"], "type": x["type"]} for x in exc.errors()],
        )


def origin(req):
    if req.headers.get("origin") != "http://" + req.headers["host"]:
        raise HTTPException(403, "Origin not allowed")


def matches(token):
    path = DATA / "token"
    return bool(
        token
        and path.exists()
        and secrets.compare_digest(token.encode(), path.read_bytes().strip())
    )


async def authorized(request: Request, db: DB):
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer ") and matches(auth[7:]):
        return "bearer"
    row = await first(
        db,
        "select csrf from core.logins where digest=:d and expires_at>now()",
        d=digest(request.cookies.get("atlas_session", "")),
    )
    if not row:
        raise HTTPException(401, "Sign in required")
    if request.method not in ("GET", "HEAD"):
        origin(request)
        sent = request.headers.get("x-csrf-token", "")
        if not secrets.compare_digest(sent.encode(), row["csrf"].encode()):
            raise HTTPException(403, {"code": "csrf", "message": "Invalid CSRF token"})
    return row["csrf"]


class Token(Input):
    token: str


class Session(BaseModel):
    csrf_token: str
    profile: dict[str, str]
    workspace_id: str


router = APIRouter()
attempts: deque[float] = deque()


async def session(db, csrf):
    profile = await one(
        db,
        "select name,settings->>'time_zone' time_zone from core.profiles join core.preferences using(workspace_id)",
    )
    return {"csrf_token": csrf, "profile": profile, "workspace_id": str(WORKSPACE)}


@router.post("/session", response_model=Session)
async def login(db: DB, request: Request, response: Response, body: Token):
    origin(request)
    while attempts and attempts[0] < time.monotonic() - 60:
        attempts.popleft()
    if len(attempts) >= 10:
        raise HTTPException(429, "Try again in one minute")
    if not matches(body.token):
        attempts.append(time.monotonic())
        raise HTTPException(401, "Invalid token")
    key, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    await execute(
        db,
        "delete from core.logins where expires_at<=now() or digest=:d",
        d=digest(request.cookies.get("atlas_session", "")),
    )
    await execute(
        db,
        "insert into core.logins(digest,csrf,expires_at) values(:d,:csrf,now()+interval '7 days')",
        d=digest(key),
        csrf=csrf,
    )
    response.set_cookie(
        "atlas_session", key, httponly=True, samesite="strict", max_age=604800
    )
    return await session(db, csrf)


@router.get("/session", response_model=Session)
async def me(db: DB, csrf: Annotated[str, Depends(authorized)]):
    return await session(db, csrf)


@router.delete("/session", status_code=204, dependencies=[Depends(authorized)])
async def logout(db: DB, request: Request, response: Response):
    await execute(
        db,
        "delete from core.logins where digest=:d",
        d=digest(request.cookies.get("atlas_session", "")),
    )
    response.delete_cookie("atlas_session")


class Idempotency:
    def __init__(self, db, key, cached):
        self.db, self.key, self.cached = db, key, cached

    async def save(self, result):
        if self.key:
            await execute(
                self.db,
                "update core.idempotency set response=:v where key=:k",
                v=encode(result),
                k=self.key,
            )
        return result


async def once(
    request: Request,
    db: DB,
    idempotency_key: str | None = Header(None, min_length=1, max_length=256),
):
    if not idempotency_key:
        return Idempotency(db, None, None)
    h = digest(request.url.path + encode(await request.json()))
    await execute(
        db,
        "insert into core.idempotency(key,hash) values(:k,:h) on conflict do nothing",
        k=idempotency_key,
        h=h,
    )
    row = await one(
        db,
        "select hash,response from core.idempotency where key=:k for update",
        k=idempotency_key,
    )
    if row["hash"] != h:
        conflict("Key already used for another request", "idempotency_conflict")
    return Idempotency(db, idempotency_key, row["response"])


Once = Annotated[Idempotency, Depends(once)]
