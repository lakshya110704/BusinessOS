"""Part payments: ₹100 against a ₹500 order leaves ₹400 owed."""
import asyncio
from decimal import Decimal

import pytest

from app.core import action_executor, assistant, balances, confirm_engine
from app.db.repositories import contact_repo, order_repo, payment_repo

BIZ = "biz"


@pytest.fixture
def book(monkeypatch):
    """In-memory orders and payments behind the repository functions."""
    orders, payments = [], []

    async def contact(business_id, phone_number=None, name=None, role=None):
        return {"id": phone_number, "name": phone_number} if phone_number else None

    async def by_id(contact_id):
        return {"id": contact_id, "name": contact_id}

    async def noop(*a, **k):
        return None

    async def number(business_id):
        return f"ORD-{len(orders) + 1}"

    def add(rows):
        async def _add(row):
            rows.append({"id": len(rows), **row})
            return rows[-1]
        return _add

    def listing(rows):
        async def _list(business_id, contact_id=None):
            return [r for r in rows if contact_id in (None, r["contact_id"])]
        return _list

    async def set_status(order_id, status):
        orders[order_id]["payment_status"] = status

    monkeypatch.setattr(contact_repo, "get_or_create", contact)
    monkeypatch.setattr(contact_repo, "get_by_id", by_id)
    monkeypatch.setattr(contact_repo, "increment_stats", noop)
    monkeypatch.setattr(order_repo, "next_order_number", number)
    monkeypatch.setattr(order_repo, "create", add(orders))
    monkeypatch.setattr(order_repo, "all_for_balance", listing(orders))
    monkeypatch.setattr(order_repo, "set_payment_status", set_status)
    monkeypatch.setattr(payment_repo, "create", add(payments))
    monkeypatch.setattr(payment_repo, "all_received", listing(payments))
    return orders, payments


def _do(action, amount, who="Sharma"):
    return asyncio.run(action_executor.execute(
        {"action_type": action, "contact": {"phone": who}, "fields": {"amount": amount}}, BIZ))


def _owed():
    rows = asyncio.run(balances.outstanding_by_contact(BIZ))
    return {r["contact_id"]: (r["amount"], r["orders"], r["orders_without_price"]) for r in rows}


def test_part_payment_leaves_the_rest_owed(book):
    orders, _ = book
    _do("create_order", 500)
    result = _do("record_payment", 100)
    assert result["balance"] == 400
    assert orders[0]["payment_status"] == "partial"
    assert _owed() == {"Sharma": (400, 1, 0)}
    assert _do("record_payment", 400)["balance"] == 0
    assert orders[0]["payment_status"] == "paid"
    assert _owed() == {}


def test_one_payment_covers_oldest_orders_first(book):
    orders, _ = book
    for amount in (200, 300, 500):
        _do("create_order", amount)
    assert _do("record_payment", 350)["balance"] == 650
    assert [o["payment_status"] for o in orders] == ["paid", "partial", "pending"]


def test_advance_covers_the_next_order(book):
    orders, _ = book
    assert _do("record_payment", 100)["balance"] == -100
    _do("create_order", 80)
    assert orders[0]["payment_status"] == "paid"
    assert _owed() == {}


def test_customers_are_kept_apart(book):
    _do("create_order", 500, "Sharma")
    _do("create_order", 300, "Verma")
    _do("record_payment", 100, "Verma")
    assert _owed() == {"Sharma": (500, 1, 0), "Verma": (200, 1, 0)}


def test_order_without_a_price_is_not_called_paid(book):
    orders, _ = book
    _do("create_order", None)
    _do("record_payment", 100)
    assert orders[0]["payment_status"] == "pending"
    assert _owed() == {"Sharma": (0, 1, 1)}


@pytest.mark.parametrize("amount", [None, 0, -5])
def test_payment_without_an_amount_records_nothing(book, amount):
    orders, payments = book
    _do("create_order", 500)
    assert _do("record_payment", amount)["status"] == "amount_missing"
    assert payments == [] and orders[0]["payment_status"] == "pending"


def test_orders_wrongly_marked_paid_earlier_are_corrected(book):
    orders, payments = book
    orders.append({"id": 0, "contact_id": "Sharma", "total_amount": 500, "payment_status": "paid"})
    payments.append({"id": 0, "contact_id": "Sharma", "amount": 100})
    assert _owed() == {"Sharma": (400, 1, 0)}


def test_a_prepaid_order_gets_no_payment_reminder(book, monkeypatch):
    tasks = []

    async def create(row):
        tasks.append(row)

    monkeypatch.setattr(action_executor.task_repo, "create", create)
    order = {"action_type": "create_order", "contact": {"phone": "Sharma"},
             "fields": {"amount": 80, "payment_terms": "net-7"}}
    _do("record_payment", 100)
    assert asyncio.run(action_executor.execute(order, BIZ))["reminder_date"] is None
    assert asyncio.run(action_executor.execute(order, BIZ))["reminder_date"] is not None
    assert len(tasks) == 1


def test_unknown_senders_are_not_netted_against_each_other(book):
    _do("create_order", 500, who=None)
    _do("record_payment", 500, who=None)
    assert _owed() == {None: (500, 1, 0)}


def test_a_failed_balance_update_still_reports_the_saved_payment(book, monkeypatch):
    _, payments = book

    async def broken(*a, **k):
        raise TimeoutError

    monkeypatch.setattr(order_repo, "all_for_balance", broken)
    result = _do("record_payment", 100)
    assert len(payments) == 1
    assert confirm_engine._done_message(result) == "✅ ₹100 payment likh diya."


def test_paise_add_up_exactly():
    assert balances.allocate([{"total_amount": 0.3}], Decimal("0.1") + Decimal("0.2")) == ["paid"]


@pytest.mark.parametrize("result,text", [
    ({"action": "record_payment", "amount": 100, "balance": 400.0}, "✅ ₹100 payment likh diya. ₹400 abhi baaki."),
    ({"action": "record_payment", "amount": 99.5, "balance": 0.0}, "✅ ₹99.50 payment likh diya. Kuch baaki nahi."),
    ({"action": "record_payment", "amount": 100, "balance": -20.0}, "✅ ₹100 payment likh diya. ₹20 advance."),
    ({"action": "record_payment", "amount": 100, "balance": None}, "✅ ₹100 payment likh diya."),
    ({"action": "record_payment", "amount": 500, "balance": 0.0, "orders_without_price": 1},
     "✅ ₹500 payment likh diya. 1 order ka amount pata nahi."),
    ({"action": "record_payment", "status": "amount_missing"}, "⚠️ Payment nahi likha: message mein amount nahi tha."),
    ({"action": "create_order", "order_number": "ORD-1", "reminder_date": "2027-01-01"},
     "✅ Order logged. (ORD-1) Payment reminder set for 2027-01-01."),
    ({"action": "schedule_payment_reminder", "status": "not_implemented"},
     "👍 Theek hai. Iske liye abhi kuch save nahi hota."),
])
def test_owner_is_told_what_happened(result, text):
    assert confirm_engine._done_message(result) == text


def test_assistant_reports_the_remaining_amount(book, monkeypatch):
    _do("create_order", 500)
    _do("record_payment", 100)

    async def run_tool(system, question, tools, impls):
        return str(await impls["pending_udhaar"]())

    monkeypatch.setattr(assistant, "complete_with_tools", run_tool)
    assert "'total_pending_rupees': 400" in asyncio.run(assistant.answer(BIZ, "kiska udhaar baaki hai?"))


def test_reads_past_the_1000_row_cap(monkeypatch):
    """Uses the real Supabase query builder against a fake server that caps each page."""
    import httpx
    from postgrest import AsyncPostgrestClient

    rows = [{"id": i, "contact_id": "c", "amount": 1} for i in range(2500)]

    def server(request):
        params = dict(request.url.params.multi_items())
        assert len(params) == len(request.url.params.multi_items()), "a parameter was sent twice"
        start = int(params["offset"])
        return httpx.Response(200, json=rows[start:start + min(int(params["limit"]), 1000)])

    async def flow():
        http = httpx.AsyncClient(transport=httpx.MockTransport(server), base_url="http://db")
        db = AsyncPostgrestClient("http://db", http_client=http)

        async def get():
            return db

        monkeypatch.setattr("app.db.repositories.payment_repo.get_supabase", get)
        monkeypatch.setattr("app.db.repositories.order_repo.get_supabase", get)
        assert await payment_repo.all_received(BIZ, "c") == rows
        assert await order_repo.all_for_balance(BIZ) == rows

    asyncio.run(flow())
