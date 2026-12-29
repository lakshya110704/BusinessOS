"""Khata API (mocked repository) and the khata_sync SQL function (real Postgres).

The SQL tests need an empty scratch database, never a real one:
    KHATA_TEST_DB_URL=postgresql://localhost/khata_test pytest tests/test_khata.py
"""
import os
import pathlib
import uuid

import pytest
from fastapi.testclient import TestClient

from app.db.repositories import khata_repo
from app.main import app

MIGRATION = pathlib.Path(__file__).parent.parent / "app/db/migrations/004_khata.sql"
AUTH = {"Authorization": "Bearer good"}
SHOP = {"id": str(uuid.uuid4()), "business_name": "Gupta Store", "owner_name": "Gupta"}


def _entry(**over):
    return {"id": str(uuid.uuid4()), "type": "udhaar", "customer": "Sharma ji", "amount": 250,
            "item": None, "qty": None, "unit": None, "ts": 1_798_000_000_000, **over}


# --- API ---------------------------------------------------------------------

@pytest.fixture
def calls(monkeypatch):
    seen = []

    async def by_token(token):
        return SHOP if token == "good" else None

    async def sync(business_id, customers, entries, voids):
        seen.append((business_id, customers, entries, voids))
        return {"customers": [], "entries": []}

    monkeypatch.setattr(khata_repo, "get_business_by_token", by_token)
    monkeypatch.setattr(khata_repo, "sync", sync)
    return seen


client = TestClient(app)  # no `with`: the scheduler must not start in tests


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer bad"}, {"Authorization": "good"}])
def test_requires_a_valid_link(calls, headers):
    assert client.post("/api/khata/sync", json={}, headers=headers).status_code == 401
    assert calls == []


def test_sync_uses_the_links_shop(calls):
    void = str(uuid.uuid4())
    body = {"business_id": "someone-else", "customers": [{"name": "Sharma ji", "phone": "98123 45678"}],
            "entries": [_entry()], "voids": [void]}
    res = client.post("/api/khata/sync", json=body, headers=AUTH)
    assert res.status_code == 200
    assert res.json()["shop"] == "Gupta Store" and res.json()["rejected"] == []
    business_id, customers, entries, voids = calls[0]
    assert business_id == SHOP["id"]
    assert customers == [{"name": "Sharma ji", "phone": "+919812345678"}]
    assert entries[0]["amount"] == 250 and entries[0]["occurred_at"].startswith("2026-12-")
    assert voids == [void]


@pytest.mark.parametrize("bad", [
    {"amount": 0}, {"amount": -5}, {"amount": 1e9}, {"amount": None}, {"type": "gift"},
    {"id": "not-a-uuid"}, {"customer": None}, {"customer": "  "}, {"customer": "x" * 81},
])
def test_a_bad_entry_does_not_block_the_good_ones(calls, bad):
    good, broken = _entry(), _entry(**bad)
    res = client.post("/api/khata/sync", json={"entries": [broken, good]}, headers=AUTH)
    assert res.json()["rejected"] == [{"id": broken["id"]}]
    assert [e["id"] for e in calls[0][2]] == [good["id"]]


def test_a_wrong_phone_clock_does_not_lose_the_entry(calls):
    client.post("/api/khata/sync", json={"entries": [_entry(ts=0), _entry(ts=9e15), _entry(ts=1e300)]}, headers=AUTH)
    assert len(calls[0][2]) == 3
    assert all(e["occurred_at"] > "2026" and e["occurred_at"] < "2100" for e in calls[0][2])


def test_the_app_is_served():
    assert "BusinessOS" in client.get("/khata/").text


# --- SQL ---------------------------------------------------------------------

@pytest.fixture
def db():
    url = os.environ.get("KHATA_TEST_DB_URL")
    if not url:
        pytest.skip("KHATA_TEST_DB_URL not set")
    import psycopg
    from psycopg.types.json import Jsonb

    with psycopg.connect(url) as conn:  # everything is rolled back at the end
        conn.execute("CREATE TABLE businesses (id UUID PRIMARY KEY)")
        conn.execute(MIGRATION.read_text())
        conn.execute(MIGRATION.read_text())  # setup_db.py replays migrations
        shops = [uuid.uuid4(), uuid.uuid4()]
        for s in shops:
            conn.execute("INSERT INTO businesses VALUES (%s)", (s,))

        def sync(shop, customers=(), entries=(), voids=()):
            entries = [{**e, "occurred_at": "2026-12-28T10:00:00+05:30"} for e in entries]
            return conn.execute("SELECT khata_sync(%s, %s, %s, %s)", (
                shop, Jsonb(list(customers)), Jsonb(entries), Jsonb(list(voids)))).fetchone()[0]

        yield conn, shops, sync
        conn.rollback()


def test_sql_retry_is_harmless_and_names_ignore_case(db):
    _, (shop, _), sync = db
    a, b = _entry(), _entry(customer=" sharma JI ", type="jama", amount=99.5)
    sync(shop, entries=[a])
    out = sync(shop, customers=[{"name": "SHARMA JI", "phone": "+919812345678"}], entries=[a, b, a])
    assert out["customers"] == [{"name": "Sharma ji", "phone": "+919812345678"}]
    assert sorted((e["type"], e["amount"], e["customer"]) for e in out["entries"]) == [
        ("jama", 99.5, "Sharma ji"), ("udhaar", 250, "Sharma ji")]
    # A sync without a phone must not erase the saved one.
    assert sync(shop, customers=[{"name": "Sharma ji", "phone": ""}])["customers"][0]["phone"] == "+919812345678"


def test_sql_void_in_the_same_request_and_stays_void(db):
    _, (shop, _), sync = db
    e = _entry()
    assert sync(shop, entries=[e], voids=[e["id"]])["entries"][0]["voided"] is True
    assert sync(shop, entries=[e])["entries"][0]["voided"] is True


def test_sql_shops_are_isolated(db):
    _, (one, two), sync = db
    e = _entry()
    sync(one, entries=[e])
    out = sync(two, entries=[{**e, "amount": 5}], voids=[e["id"]])  # same id, other shop
    assert [(x["amount"], x["voided"]) for x in out["entries"]] == [(5, True)]
    assert [(x["amount"], x["voided"]) for x in sync(one)["entries"]] == [(250, False)]


def test_sql_returns_more_than_1000_entries(db):
    _, (shop, _), sync = db
    for _ in range(3):
        out = sync(shop, entries=[_entry(type="sale", customer=None, amount=1) for _ in range(500)])
    assert len(out["entries"]) == 1500


def test_sql_function_is_closed_to_the_public(db):
    conn, _, _ = db
    acl = conn.execute("SELECT proacl::text FROM pg_proc WHERE proname = 'khata_sync'").fetchone()[0]
    assert acl is not None and "{=X" not in acl and ",=X" not in acl
