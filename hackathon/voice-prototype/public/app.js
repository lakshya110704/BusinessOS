// BusinessOS Voice — app flow: listen -> parse -> cards -> read back -> haan/nahi -> save.
import { parseUtterance, parseYesNo, parseAnswer, readback, questionFor, sanitizeEntries, computeMissing, fmt } from './parser.js';
import { createLedger } from './ledger.js';
import { createSpeech } from './speech.js';

const $ = sel => document.querySelector(sel);
const ledger = createLedger();
const S = {
  mode: 'idle',      // idle | ask | confirm
  pending: null,     // {kind: 'entries', entries} | {kind: 'query', entry}
  field: null, idx: 0,
  failures: 0, ynRetries: 0, askRetries: 0,
  lastVoice: false, micBlocked: false, llm: false,
};

const speech = createSpeech({
  onInterim: text => showTranscript(text, true),
  onFinal: alts => onVoiceResult(alts),
  onError: err => onVoiceError(err),
  onState: () => renderMic(),
});

// ---------------------------------------------------------------- output
function setStatus(text) { $('#status').textContent = text; }

function showTranscript(text, interim = false) {
  const el = $('#transcript');
  el.textContent = text ? `“${text}”` : '';
  el.classList.toggle('interim', interim);
}

function showAnswer(text) {
  const el = $('#answer');
  el.hidden = !text;
  el.textContent = text || '';
}

// Speak, show, and optionally reopen the mic afterwards.
let sayId = 0;
async function say(text, { listenAfter = false } = {}) {
  const id = ++sayId;
  setStatus(text);
  await speech.speak(text);
  // Only reopen the mic if nothing newer (a tap, another reply) happened meanwhile.
  if (listenAfter && id === sayId && canAutoListen()) speech.listen();
}

function interrupt() {
  sayId++;
  speech.cancel();
  speech.abort();
}

const canAutoListen = () => speech.supported && !S.micBlocked && S.lastVoice;

const TYPE_LABEL = { udhaar: 'Udhaar', sale: 'Bikri', jama: 'Jama' };

function renderCards(saved = false) {
  const box = $('#cards');
  box.innerHTML = '';
  const entries = S.pending?.kind === 'entries' ? S.pending.entries : [];
  $('#home').classList.toggle('compact', entries.length > 0 && !saved);
  entries.forEach((e, i) => {
    const card = document.createElement('div');
    card.className = `card ${e.type || ''}${saved ? ' saved' : ''}${S.mode === 'ask' && S.idx === i ? ' asking' : ''}`;
    const amt = e.amount != null ? `₹${fmt(e.amount)}` : '<span class="miss">₹ ?</span>';
    const type = e.type ? TYPE_LABEL[e.type] : '<span class="miss">Udhaar ya bikri?</span>';
    let who = '';
    if (e.customer) who = esc(e.customer) + (e.customerStatus === 'new' ? '<span class="tag">naya grahak</span>' : '');
    else if (e.options) who = `<span class="miss">${e.options.map(esc).join(' ya ')}?</span>`;
    else if (e.type === 'udhaar' || e.type === 'jama') who = '<span class="miss">Kis ko?</span>';
    const what = [e.item, e.qty != null ? `${fmt(e.qty)} ${e.unit || ''}` : ''].filter(Boolean).map(esc).join(' · ');
    card.innerHTML = `
      <div class="row"><span class="type">${saved ? '✓ ' : ''}${type}</span><span class="amt">${amt}</span></div>
      ${who ? `<div class="who">${who}</div>` : ''}
      ${what ? `<div class="what">${what}</div>` : ''}`;
    box.appendChild(card);
  });
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderChoices(list) {
  const box = $('#choices');
  box.innerHTML = '';
  box.hidden = !list?.length;
  (list || []).forEach(({ label, value }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => { interrupt(); applyAnswer(value); });
    box.appendChild(b);
  });
}

function renderConfirm(show) {
  $('#confirmBar').hidden = !show;
  $('#confirmBar').classList.remove('nudge');
}

function renderMic() {
  const mic = $('#mic');
  mic.classList.toggle('listening', speech.listening);
  mic.classList.toggle('speaking', speech.speaking && !speech.listening);
  mic.setAttribute('aria-label', speech.listening ? 'Sun raha hoon. Rokne ke liye dabaiye' : 'Mic dabaiye aur boliye');
}

function resetFlow() {
  S.mode = 'idle'; S.pending = null; S.field = null; S.ynRetries = 0; S.askRetries = 0;
  renderChoices(null); renderConfirm(false);
}

// ---------------------------------------------------------------- input
function onVoiceResult(alts) {
  const top = alts[0];
  S.lastVoice = true;
  // Chrome reports 0 when it has no score; only treat a real low score as unclear.
  if (S.mode === 'idle' && top && top.confidence > 0 && top.confidence < 0.35) {
    showTranscript(top.transcript);
    return fail();
  }
  handleInput(alts.map(a => a.transcript), true);
}

function onVoiceError(err) {
  if (err === 'not-allowed' || err === 'service-not-allowed') {
    S.micBlocked = true;
    showNotice('Mic ki permission nahi mili. Neeche likh kar ya "Mic nahi chal raha?" wale button daba kar chalaiye.');
    setStatus('Mic band hai. Neeche se chalaiye.');
    return;
  }
  if (err === 'audio-capture') { showNotice('Mic nahi mila. Neeche likh kar chalaiye.'); return; }
  if (err === 'network') { showNotice('Awaaz pehchanne ke liye internet chahiye (Chrome). Abhi neeche likh kar chalaiye.'); return; }
  if (err === 'no-speech') return handleInput([], true);
  // 'aborted' happens when we stop the mic ourselves: ignore.
}

function showNotice(text) {
  const n = $('#notice');
  n.textContent = text;
  n.hidden = false;
  $('#examples').open = true;
}

async function handleInput(texts, viaVoice) {
  S.lastVoice = viaVoice;
  texts = (texts || []).map(t => String(t || '').trim()).filter(Boolean);
  if (texts.length) showTranscript(texts[0]);
  showAnswer('');
  if (S.mode === 'confirm') return onConfirmAnswer(texts);
  if (S.mode === 'ask') return onAskAnswer(texts);
  if (!texts.length) return fail();
  return onNewUtterance(texts);
}

async function fail() {
  S.failures++;
  if (S.failures >= 2) {
    S.failures = 0;
    resetFlow(); renderCards();
    return say('Chaliye ek ek karke boliye.');
  }
  return say('Awaaz saaf nahi aayi, dobara boliye.', { listenAfter: true });
}

// ---------------------------------------------------------------- new utterance
async function onNewUtterance(texts) {
  const customers = ledger.customers();
  let result = null, text = texts[0];
  for (const t of texts) {
    const r = parseUtterance(t, customers);
    if (r.intent !== 'unknown') { result = r; text = t; break; }
  }

  // Optional LLM: only when the rules could not get a complete answer.
  const incomplete = !result || (result.intent === 'entries' && result.entries.some(e => e.missing.length));
  if (S.llm && incomplete) {
    const better = await llmEntries(text, customers);
    const missingOf = r => r.entries.reduce((s, e) => s + e.missing.length, 0);
    if (better.length && (!result || missingOf({ entries: better }) < missingOf(result))) {
      result = { intent: 'entries', entries: better };
    }
  }

  if (!result) return fail();
  S.failures = 0;
  if (result.intent === 'summary') return closing();
  if (result.intent === 'query_sales') return answerSales();
  if (result.intent === 'query_balance') return answerBalanceQuery(result);

  S.pending = { kind: 'entries', entries: result.entries };
  showTranscript(text);
  nextStep();
}

async function llmEntries(text, customers) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch('api/parse', { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }) });
    clearTimeout(timer);
    if (!res.ok) return [];
    const body = await res.json();
    return sanitizeEntries(body.entries, text, customers);
  } catch { return []; }
}

// Ask for the first missing field, or read everything back for confirmation.
function nextStep() {
  const entries = S.pending.entries;
  const idx = entries.findIndex(e => e.missing.length);
  if (idx >= 0) {
    const e = entries[idx];
    S.mode = 'ask'; S.idx = idx; S.field = e.missing[0];
    renderConfirm(false);
    renderCards();
    renderChoices(choicesFor(S.field, e));
    return say(questionFor(S.field, e), { listenAfter: true });
  }
  S.mode = 'confirm'; S.ynRetries = 0;
  renderChoices(null);
  renderCards();
  renderConfirm(true);
  return say(readback(entries), { listenAfter: true });
}

function choicesFor(field, e) {
  if (field === 'customer_choice') {
    return [...e.options.map(name => ({ label: name, value: { customer: name } })),
      { label: `Naya grahak: ${e.newName}`, value: { customer: null, isNew: true } }];
  }
  if (field === 'type') {
    return [{ label: 'Udhaar', value: { type: 'udhaar' } }, { label: 'Bikri (cash)', value: { type: 'sale' } },
      { label: 'Jama (paise mile)', value: { type: 'jama' } }];
  }
  return null;
}

function currentEntry() {
  return S.pending.kind === 'query' ? S.pending.entry : S.pending.entries[S.idx];
}

async function onAskAnswer(texts) {
  const e = currentEntry();
  let ans = null;
  for (const t of texts) {
    ans = parseAnswer(S.field, t, ledger.customers(), e.options || []);
    if (ans) break;
  }
  if (!ans) {
    S.askRetries++;
    if (S.askRetries >= 2) { resetFlow(); renderCards(); S.failures = 0; return say('Chaliye ek ek karke boliye.'); }
    return say(questionFor(S.field, e), { listenAfter: true });
  }
  applyAnswer(ans);
}

function applyAnswer(ans) {
  if (S.mode !== 'ask' || !S.pending) return;
  const e = currentEntry();
  S.askRetries = 0;
  if ('amount' in ans) e.amount = ans.amount;
  if ('type' in ans) e.type = ans.type;
  if (ans.ambiguous) { e.customerStatus = 'ambiguous'; e.options = ans.options; e.newName = ans.newName; e.customer = null; }
  else if (ans.isNew) { e.customer = e.customer || ans.customer || e.newName; e.customerStatus = 'new'; e.options = null; }
  else if ('customer' in ans && ans.customer) { e.customer = ans.customer; e.customerStatus = 'match'; e.options = null; }
  e.missing = computeMissing(e);
  if (S.pending.kind === 'query') {
    if (e.customer) { const name = e.customer; resetFlow(); return answerBalance(name); }
    return nextQueryStep();
  }
  nextStep();
}

// ---------------------------------------------------------------- confirm
async function onConfirmAnswer(texts) {
  let yn = null;
  for (const t of texts) { yn = parseYesNo(t); if (yn) break; }
  if (yn === 'yes') return commit();
  if (yn === 'no') return reject();
  S.ynRetries++;
  if (S.ynRetries === 1) return say('Haan ya nahi boliye. Sahi hai?', { listenAfter: true });
  $('#confirmBar').classList.add('nudge');
  return say('Neeche tick ya cross dabaiye.');
}

async function commit() {
  if (S.mode !== 'confirm' || !S.pending) return;
  const entries = S.pending.entries;
  ledger.addEntries(entries);
  renderConfirm(false);
  renderCards(true);
  const names = [...new Set(entries.filter(e => e.type !== 'sale' && e.customer).map(e => e.customer))];
  let msg = 'Likh diya.';
  for (const n of names) {
    const bal = ledger.balance(n);
    msg += bal > 0 ? ` ${n} ka kul udhaar ${fmt(bal)} rupaye.` : ` ${n} ka koi udhaar baaki nahi.`;
  }
  if (!names.length) msg += ` Aaj ki kul bikri ${fmt(ledger.today('sale').total)} rupaye.`;
  S.mode = 'idle'; S.pending = null; S.failures = 0;
  window.dispatchEvent(new Event('ledger-changed'));
  return say(msg);
}

async function reject() {
  resetFlow();
  renderCards();
  S.lastVoice = true; // reopen the mic even if they tapped ✗
  return say('Kya galat tha? Dobara boliye.', { listenAfter: true });
}

// ---------------------------------------------------------------- queries
function answerSales() {
  const s = ledger.today('sale');
  const text = `Aaj ki kul bikri ${fmt(s.total)} rupaye. ${s.count} entry.`;
  showAnswer(`Aaj ki bikri: ₹${fmt(s.total)} (${s.count} entry)`);
  return say(text);
}

function answerBalanceQuery(result) {
  if (!result.match) {
    const total = ledger.totalUdhaar();
    showAnswer(`Kul baaki udhaar: ₹${fmt(total)}`);
    return say(`Kul baaki udhaar ${fmt(total)} rupaye.`);
  }
  const m = result.match;
  if (m.status === 'exact' || m.status === 'match') return answerBalance(m.customer.name);
  if (m.status === 'ambiguous') {
    S.pending = { kind: 'query', entry: { options: m.options.map(c => c.name), newName: m.name, customerStatus: 'ambiguous' } };
    return nextQueryStep();
  }
  showAnswer(`${result.spokenName}: koi khata nahi mila`);
  return say(`${result.spokenName} naam ka koi grahak nahi mila.`);
}

function nextQueryStep() {
  const e = S.pending.entry;
  S.mode = 'ask'; S.field = 'customer_choice';
  renderChoices(e.options.map(name => ({ label: name, value: { customer: name } })));
  return say(questionFor('customer_choice', e), { listenAfter: true });
}

function answerBalance(name) {
  const bal = ledger.balance(name);
  const text = bal > 0 ? `${name} ka kul udhaar ${fmt(bal)} rupaye baaki hai.` : `${name} ka koi udhaar baaki nahi.`;
  showAnswer(bal > 0 ? `${name}: ₹${fmt(bal)} baaki` : `${name}: kuch baaki nahi`);
  return say(text);
}

export function closing() {
  const text = ledger.summaryText();
  showAnswer(text);
  return say(text);
}

// ---------------------------------------------------------------- wiring
$('#mic').addEventListener('click', () => {
  if (speech.listening) return speech.stop();
  interrupt();
  if (!speech.supported) {
    showNotice('Is browser mein awaaz pehchanna nahi chalta. Chrome use kariye, ya neeche likh kar chalaiye.');
    $('#textInput').focus();
    return;
  }
  S.lastVoice = true;
  if (S.mode === 'idle') { showAnswer(''); showTranscript(''); setStatus('Boliye… sun raha hoon'); }
  speech.listen();
});

$('#yesBtn').addEventListener('click', () => { interrupt(); commit(); });
$('#noBtn').addEventListener('click', () => { interrupt(); reject(); });

$('#textForm').addEventListener('submit', ev => {
  ev.preventDefault();
  const v = $('#textInput').value.trim();
  if (!v) return;
  $('#textInput').value = '';
  interrupt();
  handleInput([v], false);
});

document.querySelectorAll('[data-say]').forEach(b => b.addEventListener('click', () => {
  interrupt();
  handleInput([b.dataset.say], false);
}));

const LANGS = [['hi-IN', 'हिंदी'], ['en-IN', 'English (India)']];
function setLang(code) {
  speech.lang = code;
  $('#langBtn').textContent = LANGS.find(l => l[0] === code)[1];
  try { localStorage.setItem('bos-lang', code); } catch { /* private mode */ }
}
$('#langBtn').addEventListener('click', () => setLang(speech.lang === 'hi-IN' ? 'en-IN' : 'hi-IN'));
try { setLang(localStorage.getItem('bos-lang') || 'hi-IN'); } catch { setLang('hi-IN'); }

if (!speech.supported) {
  showNotice('Is browser mein mic se bolna nahi chalta. Phone ya computer par Chrome kholiye. Tab tak neeche likh kar chalaiye.');
} else if (!window.isSecureContext) {
  showNotice('Mic ke liye https ya localhost chahiye. Abhi neeche likh kar chalaiye.');
}

// ---------------------------------------------------------------- screens
function showScreen(name) {
  document.querySelectorAll('.screen').forEach(el => el.classList.toggle('active', el.id === name));
  document.querySelectorAll('.tabs button').forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (name === 'ledger') renderLedger();
  if (name === 'summary') renderSummary();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showScreen(b.dataset.tab)));

const TX_LABEL = { udhaar: 'udhaar', jama: 'jama', sale: 'bikri' };
function remindButton(name) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'remindBtn';
  b.textContent = `Yaad dilao (WhatsApp)`;
  b.addEventListener('click', () => openRemind(name));
  return b;
}

function renderLedger() {
  $('#ledgerTotal').textContent = `₹${fmt(ledger.totalUdhaar())}`;
  const list = $('#ledgerList');
  list.innerHTML = '';
  const txns = ledger.txns();
  for (const { name, balance } of ledger.balances()) {
    const li = document.createElement('li');
    const recent = txns.filter(t => t.customer === name).slice(0, 2)
      .map(t => `${TX_LABEL[t.type]} ₹${fmt(t.amount)} · ${new Date(t.ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`)
      .join('  |  ');
    li.innerHTML = `<div class="line"><span class="name">${esc(name)}</span>
      <span class="bal${balance > 0 ? '' : ' zero'}">${balance > 0 ? '₹' + fmt(balance) : 'Kuch baaki nahi'}</span></div>
      ${recent ? `<div class="recent">${esc(recent)}</div>` : ''}`;
    if (balance > 0) li.appendChild(remindButton(name));
    list.appendChild(li);
  }
}

function renderSummary() {
  $('#tSales').textContent = `₹${fmt(ledger.today('sale').total)}`;
  $('#tGiven').textContent = `₹${fmt(ledger.today('udhaar').total)}`;
  $('#tGot').textContent = `₹${fmt(ledger.today('jama').total)}`;
  $('#tTotal').textContent = `₹${fmt(ledger.totalUdhaar())}`;
  const list = $('#topList');
  list.innerHTML = '';
  const top = ledger.topDebtors(3);
  if (!top.length) list.innerHTML = '<li>Kisi ka udhaar baaki nahi 🎉</li>';
  for (const { name, balance } of top) {
    const li = document.createElement('li');
    li.innerHTML = `<div class="line"><span class="name">${esc(name)}</span><span class="bal">₹${fmt(balance)}</span></div>`;
    li.appendChild(remindButton(name));
    list.appendChild(li);
  }
}

$('#closingBtn').addEventListener('click', () => {
  interrupt();
  S.lastVoice = false;
  const text = ledger.summaryText();
  setStatus(text);
  speech.speak(text);
});

function openRemind(name) {
  $('#remindText').textContent = ledger.reminderText(name);
  $('#remindLink').href = ledger.reminderLink(name);
  $('#remindCopy').textContent = 'Copy';
  $('#remind').hidden = false;
  $('#remindLink').focus();
}
$('#remindClose').addEventListener('click', () => { $('#remind').hidden = true; });
$('#remind').addEventListener('click', ev => { if (ev.target.id === 'remind') $('#remind').hidden = true; });
$('#remindCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#remindText').textContent); $('#remindCopy').textContent = 'Copy ho gaya ✓'; }
  catch { $('#remindCopy').textContent = 'Copy nahi hua'; }
});

let resetArmed = false;
$('#resetBtn').addEventListener('click', () => {
  const btn = $('#resetBtn');
  if (!resetArmed) {
    resetArmed = true; btn.classList.add('armed'); btn.textContent = 'Pakka? Sab entries mit jayengi. Dobara dabaiye';
    setTimeout(() => { resetArmed = false; btn.classList.remove('armed'); btn.textContent = 'Demo data dobara shuru karein'; }, 4000);
    return;
  }
  resetArmed = false;
  ledger.reset();
  btn.classList.remove('armed'); btn.textContent = 'Demo data dobara shuru karein';
  resetFlow(); renderCards(); showAnswer(''); showTranscript(''); setStatus('Mic dabaiye aur boliye');
  renderLedger();
});

window.addEventListener('ledger-changed', () => {
  if ($('#ledger').classList.contains('active')) renderLedger();
  if ($('#summary').classList.contains('active')) renderSummary();
});
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') $('#remind').hidden = true; });

fetch('api/config').then(r => (r.ok ? r.json() : {})).then(c => { S.llm = Boolean(c.llm); }).catch(() => {});

export { ledger, speech, handleInput };
