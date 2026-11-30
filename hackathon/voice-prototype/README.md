# BusinessOS Voice Khata

**Bol kar khata likhiye.** A voice-first udhaar (credit) and sales ledger for Indian shopkeepers. Tap one big button, speak in Hindi or Hinglish, hear it read back, say "haan", done.

Hackathon prototype, one core flow, built to work end to end with **no API key and no setup**.

---

## The problem

A kirana owner gives credit (udhaar) to dozens of regular customers and sells hundreds of small items a day. Most of it is tracked in a paper bahi-khata or in memory. Writing while serving a queue is slow, so entries get skipped, balances drift, and money is lost. Existing ledger apps expect typing in English forms, which is exactly the step that does not happen at the counter.

## Who it is for

- Kirana, general store, dairy and small wholesale owners in India who run the counter themselves.
- People more comfortable speaking Hindi or Hinglish than typing, often on a mid-range Android phone.
- Anyone who already keeps a khata and wants it to add itself up.

## What it does (the one flow)

1. Tap the mic and say: *"Sharma ji ko 250 ka saman udhaar diya, aur 3 kilo chawal bika 180 mein."*
2. A live transcript appears, then entry cards: **Udhaar ₹250, Sharma ji** and **Bikri ₹180, Chawal 3 kilo**. One sentence can hold several entries.
3. The app speaks back: *"Sharma ji ka 250 rupaye udhaar. Chawal 3 kilo, 180 rupaye ki bikri. Sahi hai?"*
4. Say **"haan"** (or tap ✓): *"Likh diya. Sharma ji ka kul udhaar 1,100 rupaye."* Say **"nahi"** (or tap ✗): *"Kya galat tha? Dobara boliye"* and the mic reopens.
5. Ask: *"Sharma ji ka kitna baaki hai?"* or *"Aaj kitni bikri hui?"* and hear the answer.
6. **Hisaab** tab: the Closing button speaks today's sales, today's udhaar and the top 3 customers who owe money.
7. **Khata** tab: every customer's balance, with a **Yaad dilao** button that drafts a polite Hindi WhatsApp reminder and opens it with a `wa.me` link.

It never guesses. Missing amount: *"Kitne rupaye?"*. Missing customer: *"Kis ko?"*. Two close names: *"Sharma ji ya Verma ji?"* with big buttons. Unclear speech: *"Awaaz saaf nahi aayi, dobara boliye."* Two failures in a row: *"Chaliye ek ek karke boliye."* An unclear yes/no is asked once more, then it points to the ✓ / ✗ buttons.

## Run it

Needs Node.js 18 or newer. No dependencies to download, no `.env`, no keys.

```bash
cd hackathon/voice-prototype
npm install      # nothing to install, kept so the usual command works
npm start        # http://localhost:3000
npm test         # 31 tests (28 parser sentences/cases + 3 ledger)
```

Open **http://localhost:3000 in Chrome**. The mic works on `localhost` and on any `https://` URL. It does **not** work on a plain `http://192.168.x.x` LAN address, so to try it on a phone use a deployed link (below) or a tunnel (`cloudflared tunnel --url http://localhost:3000`).

Port taken? `PORT=3010 npm start`.

### Optional: better extraction with an LLM

```bash
ANTHROPIC_API_KEY=sk-ant-... npm start
```

With a key, the server offers `/api/parse`. The app still parses everything with the rule-based parser first and only asks the LLM when the rules left a field missing. Whatever the LLM returns is re-checked: an amount that was never said is dropped, and names go through the same fuzzy match. Without a key, nothing changes and nothing breaks. Override the model with `ANTHROPIC_MODEL`.

### Deploy as a static site (optional live link)

The app is plain HTML, CSS and ES modules in `public/`. Any static host works (the optional LLM is simply off there).

- **Netlify:** drag the `public/` folder onto https://app.netlify.com/drop, or connect the repo with base directory `hackathon/voice-prototype` (`netlify.toml` sets publish to `public`).
- **Vercel:** import the repo, set Root Directory to `hackathon/voice-prototype` (`vercel.json` sets output to `public`).
- **GitHub Pages:** copy `public/` to a repo's root or `/docs` and enable Pages.

## Demo script (3 minutes)

Before recording: open the app in Chrome, go to **Khata → "Demo data dobara shuru karein"** (tap twice) so the numbers match below, allow the mic once, and turn the phone volume up. Speak clearly, about one arm's length from the phone, and wait for the mic to turn red before speaking.

| Time | You do / say | App says |
|---|---|---|
| 0:00 | Intro: "Dukaandaar din bhar udhaar aur bikri yaad rakhte hain. Likhne ka time nahi hota. Isliye bas boliye." Show the home screen. | |
| 0:20 | Tap mic. **"Sharma ji ko 250 ka saman udhaar diya, aur 3 kilo chawal bika 180 mein."** | Cards appear. "Sharma ji ka 250 rupaye udhaar. Chawal 3 kilo, 180 rupaye ki bikri. Sahi hai?" |
| 0:40 | **"Haan."** | "Likh diya. Sharma ji ka kul udhaar 1,100 rupaye." |
| 0:55 | Tap mic. **"Sharma ji ka kitna baaki hai?"** | "Sharma ji ka kul udhaar 1,100 rupaye baaki hai." |
| 1:05 | Tap mic. **"Aaj kitni bikri hui?"** | "Aaj ki kul bikri 550 rupaye. 3 entry." |
| 1:15 | Show it never guesses. Tap mic. **"Verma ji ko saman udhaar diya."** | "Kitne rupaye?" (mic reopens) |
| 1:25 | **"Dhai sau."** | "Verma ji ka 250 rupaye udhaar. Sahi hai?" |
| 1:32 | **"Nahi."** | "Kya galat tha? Dobara boliye." (mic reopens) |
| 1:38 | **"Verma ji ko do sau udhaar."** | "Verma ji ka 200 rupaye udhaar. Sahi hai?" |
| 1:45 | Tap the big green ✓. | "Likh diya. Verma ji ka kul udhaar 600 rupaye." |
| 1:55 | Open **Khata**. Point at balances. Tap **Yaad dilao** on Sharma ji. | Hindi reminder draft with a WhatsApp button. Tap it to show WhatsApp opening. |
| 2:20 | Open **Hisaab**. Tap **Closing**. | "Aaj ki kul bikri 550 rupaye... Kul baaki udhaar 3,850 rupaye. Sabse zyada baaki: Gupta ji 1,200, Sharma ji 1,100, Raju bhai 650." |
| 2:45 | Close: "Koi API key nahi, koi typing nahi, data phone mein hi rehta hai. Agla kadam: WhatsApp par seedha voice note se khata." | |

Backup if the mic misbehaves on camera: open **"Mic nahi chal raha? Yahan dabaiye"** on the home screen and tap the same sentences as chips. The flow, cards and spoken replies are identical.

## How it works

```
mic (Web Speech API, hi-IN / en-IN)
  -> transcript (Devanagari or Roman)
  -> parser.js: transliterate -> normalise -> split into entries -> numbers, type, item, customer
  -> missing field? ask ("Kitne rupaye?", "Kis ko?", "Sharma ji ya Verma ji?")
  -> read back with speechSynthesis (hi-IN voice) -> "haan" / "nahi" / ✓ / ✗
  -> ledger.js (localStorage) -> spoken balance
```

- `public/parser.js` rule-based Hindi/Hinglish parser. Handles Devanagari (Chrome's hi-IN output) by transliterating to Roman first, number words (ek, do, teen, paanch, das, bees, pachas, sau, dhai sau, dedh sau, sadhe teen sau, hazaar, lakh) and digits including `₹1,100`, udhaar / sale / jama keywords, and Levenshtein fuzzy matching of customer names.
- `public/speech.js` recognition and speech output, with workarounds for Chrome quirks (long sentences cut off, `onend` never firing).
- `public/ledger.js` balances, today's totals, top debtors, summary text and WhatsApp reminder drafts. Pre-loaded with 5 customers: Sharma ji, Verma ji, Gupta ji, Sunita didi, Raju bhai.
- `public/app.js` the conversation state machine and the three screens.
- `server.js` zero-dependency static server plus the optional LLM endpoint.

## Tech dependencies

- **Google Chrome** (Android or desktop). Speech recognition uses the browser's Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`); in Chrome it streams audio to Google's speech service, so **it needs an internet connection**.
- **speechSynthesis** for spoken replies. Best with a Hindi voice ("Google हिन्दी" on Chrome; Android has one by default).
- Node.js 18+ only to run the local server and tests. No npm packages.
- Optional: an Anthropic API key.

## Known limits

- Chrome only for voice. Firefox has no speech recognition; Safari's is partial. Other browsers get the text box and the tap-to-say chips.
- Needs internet for recognition (Chrome sends audio to Google). Not private enough yet for some shopkeepers; on-device recognition is the fix.
- Rule-based parsing covers common kirana phrasing, not all of Hindi. Unusual sentences come back with a missing field and a question rather than a wrong entry.
- Item names come from a list of about 40 common goods; other items are only picked up right after a unit ("5 kilo bajra").
- Data lives in this browser's localStorage only. Clearing site data erases the khata. No backup, no login, one shop per phone.
- Reminders open WhatsApp with the message ready; the sample customers have no phone numbers, so you pick the contact.
- Hindi voice quality depends on the device. Desktop Chrome on Linux may fall back to an English voice reading Hindi words.

## Launch plan

Start with 20 kirana stores in one neighbourhood we can visit in person, install it as a home-screen web app on the owner's own phone, and sit through one busy evening with each to tune the parser on their real sentences and item names. Success for the pilot is simple: does the owner still use it after two weeks, and does the udhaar they collect go up because reminders actually go out. The next build adds what pilots will ask for first: cloud backup tied to a phone number, customer phone numbers so reminders go straight to the right chat, and the same flow inside WhatsApp itself through the main BusinessOS app (voice note in, confirmation card out), so there is nothing new to install. After that, distribution goes through the people shopkeepers already trust: FMCG distributors' salesmen and local wholesale markets, with a free tier for the khata and a paid tier for automatic reminders and a monthly statement.
