"""Create the private link that opens a shop's khata.

Usage:
    python scripts/khata_link.py +919812345678 --base https://your-host

The phone number is the owner's, as registered with onboard_business.py. Anyone with
the link can read and change that shop's khata, so send it only to the owner. To turn
a link off, set `revoked_at` on its row in `khata_access`.
"""
import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.db.repositories import business_repo, khata_repo  # noqa: E402
from app.utils.phone import normalize_phone  # noqa: E402


async def main() -> int:
    parser = argparse.ArgumentParser(description="Create a shop's khata link")
    parser.add_argument("phone", help="owner's WhatsApp number")
    parser.add_argument("--base", default="http://localhost:8000", help="where the app is hosted")
    args = parser.parse_args()

    business = await business_repo.get_by_phone(normalize_phone(args.phone))
    if not business:
        print("No business with that number. Run scripts/onboard_business.py first.", file=sys.stderr)
        return 1
    token = await khata_repo.create_access_token(business["id"])
    print(f"{args.base.rstrip('/')}/khata/#shop={token}")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
