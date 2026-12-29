"""Repository for the khata: `khata_customers`, `khata_entries`, `khata_access`."""
from __future__ import annotations

import hashlib
import secrets
from typing import Optional

from app.db.supabase_client import get_supabase


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create_access_token(business_id: str) -> str:
    """Issue a token that opens one shop's khata. Returned once; only its hash is stored."""
    token = secrets.token_urlsafe(24)
    client = await get_supabase()
    await client.table("khata_access").insert(
        {"token_hash": _hash(token), "business_id": business_id}
    ).execute()
    return token


async def get_business_by_token(token: str) -> Optional[dict]:
    """The active business a live token belongs to, or None."""
    client = await get_supabase()
    access = (
        await client.table("khata_access")
        .select("business_id")
        .eq("token_hash", _hash(token))
        .is_("revoked_at", "null")
        .limit(1)
        .execute()
    ).data
    if not access:
        return None
    rows = (
        await client.table("businesses")
        .select("id,business_name,owner_name")
        .eq("id", access[0]["business_id"])
        .eq("is_active", True)
        .limit(1)
        .execute()
    ).data
    return rows[0] if rows else None


async def sync(business_id: str, customers: list, entries: list, voids: list) -> dict:
    """Save queued changes and return the whole khata. Safe to retry (004_khata.sql)."""
    client = await get_supabase()
    res = await client.rpc("khata_sync", {
        "p_business_id": business_id,
        "p_customers": customers,
        "p_entries": entries,
        "p_voids": voids,
    }).execute()
    return res.data
