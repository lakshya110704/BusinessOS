# BusinessOS Voice Khata: pitch notes

## Problem
- India has 1 crore+ kirana stores; most run udhaar (credit) for regular customers.
- The khata is paper or memory. At a busy counter nobody stops to write, so entries are skipped and balances drift.
- Lost or forgotten udhaar is money the shop never collects; asking for it is awkward without a clear number.
- Existing ledger apps need typing in English forms: the exact step that does not happen while serving a queue.

## Users
- Owner-operators of kirana, general, dairy and small wholesale shops.
- Comfortable speaking Hindi/Hinglish, less comfortable typing; mid-range Android phone.
- Already keep a khata, so the habit exists; we remove the writing.

## What we built (demo)
- One big mic button. Say "Sharma ji ko 250 ka saman udhaar diya, aur 3 kilo chawal bika 180 mein."
- Several entries from one sentence, read back in Hindi, saved only after "haan" (confirm-before-save, never guesses).
- Asks for what is missing ("Kitne rupaye?", "Kis ko?", "Sharma ji ya Verma ji?").
- Voice questions: "Sharma ji ka kitna baaki hai?", "Aaj kitni bikri hui?"
- Spoken closing summary and one-tap polite Hindi WhatsApp reminders.
- Works with no API key: rule-based Hindi/Hinglish parser, 31 automated tests. LLM is an optional upgrade.

## What it depends on
- Chrome's Web Speech API for recognition (needs internet; audio goes to Google's speech service).
- Browser speechSynthesis with a Hindi voice for replies.
- WhatsApp `wa.me` links for reminders (owner still taps Send).
- localStorage on the phone for data (no backend yet, no login).
- Optional: an LLM API for harder sentences.

## Risks we know about
- Recognition accuracy in noisy shops and with strong regional accents.
- Privacy of sending audio to a cloud recogniser.
- Data loss if the browser storage is cleared (needs backup).

## Launch plan
- Pilot: 20 kirana stores in one neighbourhood, installed on the owner's own phone, one busy evening of tuning per store.
- Success metric: still used after 2 weeks, and more udhaar collected because reminders actually go out.
- Next build: phone-number backup, customer numbers for direct reminders, and the same flow inside WhatsApp via the main BusinessOS app (voice note in, confirm card out).
- Distribution: FMCG distributor salesmen and wholesale markets that shopkeepers already trust.
- Business model: free khata; paid tier for automatic reminders and monthly statements.
