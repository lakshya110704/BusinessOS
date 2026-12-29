"""API behind the khata app (web/khata).

One endpoint: the phone sends whatever it has queued and gets the shop's whole khata
back. The phone keeps working offline and retries, so every write must be repeatable.

A bad item is returned in `rejected` instead of failing the request. Otherwise one
entry the server can't accept would block every later entry from being saved.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.db.repositories import khata_repo
from app.utils.logger import get_logger
from app.utils.phone import normalize_phone

router = APIRouter(prefix="/api/khata")
logger = get_logger("khata")

_EARLIEST = datetime(2020, 1, 1, tzinfo=timezone.utc)


class _Item(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, allow_inf_nan=False)


class Customer(_Item):
    name: str = Field(min_length=1, max_length=80)
    phone: str = ""

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v) if v else ""


class Entry(_Item):
    id: UUID
    type: Literal["udhaar", "jama", "sale"]
    customer: Optional[str] = Field(default=None, min_length=1, max_length=80)
    amount: float = Field(ge=0.01, le=10_000_000)
    item: Optional[str] = Field(default=None, max_length=80)
    qty: Optional[float] = Field(default=None, ge=0, le=1_000_000)
    unit: Optional[str] = Field(default=None, max_length=20)
    ts: float  # when it was said, ms since epoch, by the phone's clock


class SyncRequest(BaseModel):
    customers: list[dict] = Field(default_factory=list, max_length=500)
    entries: list[dict] = Field(default_factory=list, max_length=500)
    voids: list[UUID] = Field(default_factory=list, max_length=500)


def _occurred_at(ts_ms: float) -> str:
    """The phone's time, or now if its clock is clearly wrong. Never lose the entry."""
    now = datetime.now(timezone.utc)
    try:
        when = datetime.fromtimestamp(ts_ms / 1000, timezone.utc)
    except (ValueError, OverflowError, OSError):
        return now.isoformat()
    return (when if _EARLIEST <= when <= now + timedelta(days=1) else now).isoformat()


async def current_business(authorization: str = Header(default="")) -> dict:
    scheme, _, token = authorization.partition(" ")
    business = None
    if scheme.lower() == "bearer" and token:
        business = await khata_repo.get_business_by_token(token)
    if not business:
        raise HTTPException(status_code=401, detail="Invalid shop link")
    return business


@router.post("/sync")
async def sync(body: SyncRequest, business: dict = Depends(current_business)) -> dict:
    customers, entries, rejected = [], [], []
    for raw in body.customers:
        try:
            customers.append(Customer.model_validate(raw).model_dump())
        except ValidationError:
            rejected.append({"customer": raw.get("name")})
    for raw in body.entries:
        try:
            entry = Entry.model_validate(raw)
            if entry.type != "sale" and not entry.customer:
                raise ValueError("customer required")
        except ValueError:  # pydantic's ValidationError is a ValueError
            rejected.append({"id": raw.get("id")})
            continue
        entries.append({
            **entry.model_dump(mode="json", exclude={"ts"}),
            "occurred_at": _occurred_at(entry.ts),
        })

    khata = await khata_repo.sync(
        business["id"], customers, entries, [str(v) for v in body.voids]
    )
    # Counts only: names and amounts are the shop's private data.
    logger.info("khata_synced", extra={
        "business_id": business["id"], "entries": len(entries),
        "voids": len(body.voids), "rejected": len(rejected),
    })
    return {
        "shop_id": business["id"],
        "shop": business.get("business_name") or business["owner_name"],
        **khata,
        "rejected": rejected,
    }
