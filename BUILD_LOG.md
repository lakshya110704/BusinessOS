# Build log

## Sprint 1 (27 Dec 2026): khata by voice for real shops

**Built**
- The voice ledger is now part of BusinessOS (`web/khata`), with one private link per shop.
- Entries are saved on the phone first, then to the database, so it works without internet.
- Wrong entries can be removed. Customers can have phone numbers for WhatsApp reminders.
- Fixed spoken sentences that saved the wrong amount or person without asking.
- Fixed part payments: a ₹100 payment no longer clears a ₹500 order.

**Checked**
- Tests that need no live keys pass. SQL was tested on a local Postgres.
- Browser run: save, offline, reconnect, undo, reminder, second phone, revoked link.

**Not checked yet**
- The mic on a real phone.
- The live Supabase project.

**To use it**
1. `python scripts/setup_db.py`
2. `python scripts/onboard_business.py`
3. `python scripts/khata_link.py <owner phone> --base https://your-host`

**Next (needs approval):** the plan to 15 Feb.
