"""What each customer owes: the total of their orders minus everything they have paid.

A payment pays off a customer's oldest orders first. `orders.payment_status` only
records the result of that; the balance itself never depends on it.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal

from app.db.repositories import order_repo, payment_repo


@dataclass
class Balance:
    owed: float         # negative if they have paid in advance
    without_price: int  # orders whose price was never given, so not part of `owed`
    paid_orders: set    # ids of fully paid orders


def _rupees(value) -> Decimal:
    return Decimal(str(value)) if value is not None else Decimal(0)


def allocate(orders: list, paid: Decimal) -> list[str]:
    """Payment status for each order (oldest first) after `paid` rupees in total."""
    statuses = []
    for order in orders:
        total = _rupees(order.get("total_amount"))
        if total <= 0:  # no price was given, so no payment can be said to cover it
            statuses.append("pending")
            continue
        used = min(paid, total)
        paid -= used
        statuses.append("paid" if used == total else "partial" if used > 0 else "pending")
    return statuses


def _has_price(order: dict) -> bool:
    return _rupees(order.get("total_amount")) > 0


async def settle_contact(business_id: str, contact_id: str) -> Balance:
    """Bring the contact's order statuses up to date and return their balance.
    Safe to run again."""
    orders = await order_repo.all_for_balance(business_id, contact_id)
    payments = await payment_repo.all_received(business_id, contact_id)
    paid = sum((_rupees(p["amount"]) for p in payments), Decimal(0))
    statuses = allocate(orders, paid)
    for order, status in zip(orders, statuses):
        if order.get("payment_status") != status:
            await order_repo.set_payment_status(order["id"], status)
    return Balance(
        owed=float(sum((_rupees(o.get("total_amount")) for o in orders), Decimal(0)) - paid),
        without_price=sum(1 for o in orders if not _has_price(o)),
        paid_orders={o["id"] for o, s in zip(orders, statuses) if s == "paid"},
    )


async def outstanding_by_contact(business_id: str) -> list:
    """The khata: customers who owe money, or have orders with no price yet."""
    orders, paid = defaultdict(list), defaultdict(Decimal)
    for o in await order_repo.all_for_balance(business_id):
        orders[o.get("contact_id")].append(o)
    for p in await payment_repo.all_received(business_id):
        # An unknown sender's payment must not pay off another unknown sender's order.
        if p.get("contact_id"):
            paid[p["contact_id"]] += _rupees(p["amount"])

    out = []
    for contact_id, theirs in orders.items():
        owed = sum((_rupees(o.get("total_amount")) for o in theirs), Decimal(0)) - paid[contact_id]
        unpaid = [o for o, s in zip(theirs, allocate(theirs, paid[contact_id])) if s != "paid"]
        if not unpaid:
            continue
        out.append({
            "contact_id": contact_id,
            "amount": float(max(owed, Decimal(0))),
            "orders": len(unpaid),
            "orders_without_price": sum(1 for o in unpaid if not _has_price(o)),
        })
    return out
