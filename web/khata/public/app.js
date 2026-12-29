// BusinessOS — app flow: listen -> parse -> cards -> read back -> haan/nahi -> save.
import { parseUtterance, parseYesNo, parseAnswer, readback, questionFor, computeMissing, fmt } from './parser.js';
import { createLedger } from './ledger.js';
import { createSpeech } from './speech.js';
import { createShop, hasShop, tokenFromHash } from './shop.js';

const $ = sel => document.querySelector(sel);

// A private link (or an earlier visit with one) opens a real shop. Otherwise: the demo.
let linkToken = tokenFromHash(location.hash);
const shop = linkToken || hasShop() ? createShop({ onChange: () => { renderSync(); renderActive(); } }) : null;
const ledger = shop ? shop.ledger : createLedger();
const S = {
  mode: 'idle',      // idle | ask | confirm
  lastSaved: [],     // ids of the entries just written, for "Hatao"
  pending: null,     // {kind: 'entries', entries} | {kind: 'query', entry}
  field: null, idx: 0,
  failures: 0, ynRetries: 0, askRetries: 0,
  lastVoice: false, micBlocked: false,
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

function showUndo(ids) {
  S.lastSaved = ids;
  $('#undoBtn').hidden = !ids.length;
}

// Every change to the khata ends here: refresh the screens and send it to the server.
function ledgerChanged() {
  renderActive();
  if (shop) { shop.sync(); renderSync(); }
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
    showNotice('Mic ki permission nahi mili. Abhi neeche likh kar chalaiye.');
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
  showAnswer(''); showUndo([]);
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

  if (!result) return fail();
  S.failures = 0;
  if (result.intent === 'remove') return say('Entry hatane ke liye Khata ya Hisaab mein us entry par Hatao dabaiye.');
  if (result.intent === 'negated') return say('Kuch nahi likha. Udhaar, bikri ya jama, phir se boliye.', { listenAfter: true });
  if (result.intent === 'summary') return closing();
  if (result.intent === 'query_sales') return answerSales();
  if (result.intent === 'query_balance') return answerBalanceQuery(result);

  S.pending = { kind: 'entries', entries: result.entries };
  showTranscript(text);
  nextStep();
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
    ans = parseAnswer(S.field, t, ledger.customers(), e.options || [], S.pending.kind === 'entries' ? e.newName : null);
    if (ans) break;
  }
  if (!ans) {
    S.askRetries++;
    if (S.askRetries >= 2) { resetFlow(); renderCards(); S.failures = 0; return say('Chaliye ek ek karke boliye.'); }
    return say(questionFor(S.field, e), { listenAfter: true });
  }
  if (ans.cancel) { resetFlow(); renderCards(); return say('Theek hai, kuch nahi likha.'); }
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
  // "Nahi" skipped, new sentence said: replace what was pending and read it back again.
  for (const t of texts) {
    const r = parseUtterance(t, ledger.customers());
    if (r.intent === 'entries' && r.entries.every(e => e.type && e.amount != null)) {
      S.pending = { kind: 'entries', entries: r.entries };
      return nextStep();
    }
  }
  S.ynRetries++;
  if (S.ynRetries === 1) return say('Haan ya nahi boliye. Sahi hai?', { listenAfter: true });
  $('#confirmBar').classList.add('nudge');
  return say('Neeche tick ya cross dabaiye.');
}

async function commit() {
  if (S.mode !== 'confirm' || !S.pending) return;
  const entries = S.pending.entries;
  const saved = ledger.addEntries(entries);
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
  showUndo(saved.map(t => t.id));
  ledgerChanged();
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
    S.pending = { kind: 'query', entry: { options: m.options.map(c => c.name), customerStatus: 'ambiguous' } };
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
  if (S.mode === 'idle') { showUndo([]); showAnswer(''); showTranscript(''); setStatus('Boliye… sun raha hoon'); }
  speech.listen();
});

$('#yesBtn').addEventListener('click', () => { interrupt(); commit(); });
$('#noBtn').addEventListener('click', () => { interrupt(); reject(); });

$('#undoBtn').addEventListener('click', () => {
  interrupt();
  ledger.voidEntries(S.lastSaved);
  showUndo([]); renderCards(); showTranscript('');
  ledgerChanged();
  say('Entry hata di.');
});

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

// One written entry, with a two-tap "Hatao" so a stray touch can't remove money.
function entryRow(t, withCustomer) {
  const li = document.createElement('li');
  const what = [withCustomer && t.customer, t.item, t.qty != null && `${fmt(t.qty)} ${t.unit || ''}`].filter(Boolean).join(' · ');
  const when = new Date(t.ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  li.innerHTML = `<div class="line"><span>${TX_LABEL[t.type]} <strong>₹${fmt(t.amount)}</strong></span></div>
    <div class="recent">${esc([what, when].filter(Boolean).join(' · '))}</div>
    ${t.rejected ? '<div class="recent miss">Server par save nahi hui. Hata kar dobara boliye.</div>' : ''}`;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'pill del'; b.textContent = 'Hatao';
  b.addEventListener('click', () => {
    if (!b.classList.contains('armed')) {
      b.classList.add('armed'); b.textContent = 'Pakka?';
      setTimeout(() => { b.classList.remove('armed'); b.textContent = 'Hatao'; }, 4000);
      return;
    }
    ledger.voidEntries([t.id]);
    if (S.lastSaved.includes(t.id)) { showUndo([]); renderCards(); }
    ledgerChanged();
  });
  li.querySelector('.line').appendChild(b);
  return li;
}

const openCustomers = new Set(); // keep a customer's history open when the list redraws

function renderLedger() {
  $('#ledgerTotal').textContent = `₹${fmt(ledger.totalUdhaar())}`;
  const list = $('#ledgerList');
  list.innerHTML = '';
  const txns = ledger.txns();
  const balances = ledger.balances();
  if (!balances.length) list.innerHTML = '<li>Abhi koi grahak nahi. Mic dabaiye aur boliye: “Ramesh ko 100 rupaye udhaar”.</li>';
  for (const { name, balance } of balances) {
    const li = document.createElement('li');
    const phone = ledger.phone(name);
    li.innerHTML = `<div class="line"><span class="name">${esc(name)}</span>
      <span class="bal${balance > 0 ? '' : ' zero'}">${balance > 0 ? '₹' + fmt(balance) : balance < 0 ? '₹' + fmt(-balance) + ' advance' : 'Kuch baaki nahi'}</span></div>
      ${phone ? `<div class="recent">${esc(phone)}</div>` : ''}`;
    const mine = txns.filter(t => t.customer === name);
    if (mine.length) {
      const d = document.createElement('details');
      d.className = 'history';
      d.innerHTML = `<summary>${mine.length} entry dekhiye</summary><ul class="list entries"></ul>`;
      const fill = () => { if (!d.querySelector('li')) d.querySelector('ul').append(...mine.map(t => entryRow(t, false))); };
      d.open = openCustomers.has(name);
      if (d.open) fill();
      d.addEventListener('toggle', () => { if (d.open) { openCustomers.add(name); fill(); } else openCustomers.delete(name); });
      li.appendChild(d);
    }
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
  const today = $('#todayList');
  today.innerHTML = '';
  today.append(...ledger.todayEntries().map(t => entryRow(t, true)));
  if (!today.children.length) today.innerHTML = '<li>Aaj abhi koi entry nahi.</li>';
}

function renderActive() {
  if ($('#ledger').classList.contains('active')) renderLedger();
  if ($('#summary').classList.contains('active')) renderSummary();
}

$('#closingBtn').addEventListener('click', () => {
  interrupt();
  S.lastVoice = false;
  const text = ledger.summaryText();
  setStatus(text);
  speech.speak(text);
});

let remindName = '';
function openRemind(name) {
  remindName = name;
  $('#phoneInput').value = ledger.phone(name).replace('+91', '');
  $('#phoneError').hidden = true;
  $('#remindText').textContent = ledger.reminderText(name);
  $('#remindLink').href = ledger.reminderLink(name);
  $('#remindCopy').textContent = 'Copy';
  $('#remind').hidden = false;
  $('#remindLink').focus();
}
// Without a number, WhatsApp opens and asks who to send it to.
$('#phoneForm').addEventListener('submit', ev => {
  ev.preventDefault();
  if (!ledger.setPhone(remindName, $('#phoneInput').value)) { $('#phoneError').hidden = false; return; }
  ledgerChanged();
  openRemind(remindName);
});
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

// ---------------------------------------------------------------- shop mode
function renderSync() {
  const n = shop.pendingCount(), el = $('#sync');
  $('#shopName').textContent = ledger.shop;
  const bad = shop.rejectedCount;
  // Storage full or blocked: anything not on the server yet would be lost on closing.
  const unsafe = n > 0 && ledger.saveFailed;
  const text = unsafe ? 'Phone mein jagah nahi hai. Internet chalu rakhiye, app band mat kijiye' : {
    saved: bad ? `${bad} entry save nahi hui. Hisaab ya Khata mein dekhiye` : '✓ Sab save hai',
    syncing: 'Save ho raha hai…',
    offline: `Internet nahi hai. ${n ? `${n} badlaav phone mein hain, baad mein save honge` : 'Khata phone mein hai'}`,
    badlink: 'Yeh link band hai. BusinessOS se naya link lijiye',
    othershop: 'Pehli dukaan ki kuch entries save nahi hui. Unhe save kijiye ya hataiye, phir yahan dabaiye',
  }[shop.state];
  el.textContent = text;
  el.className = `sync ${unsafe || (bad && shop.state === 'saved') ? 'warn' : shop.state}`;
}

async function syncShop() {
  if (linkToken) {
    if (shop.state === 'othershop') await shop.sync();
    const opened = await shop.connect(linkToken);
    // An old link must not stop a phone that already has a working one.
    if (!opened && !(shop.state === 'badlink' && hasShop())) return;
    if (!opened) await shop.sync();
    linkToken = null;
    history.replaceState(null, '', location.pathname); // keep the private link off the screen
  } else await shop.sync();
}

// Without a link this is only a demo. Say so, or a shop's real entries could end up in it.
const demo = !shop && new URLSearchParams(location.search).has('demo');
$('#noShop').hidden = Boolean(shop || demo);
$('#sync').hidden = !demo;
if (demo) { $('#sync').textContent = 'Yeh sirf demo hai. Entries save nahi hongi'; $('#sync').className = 'sync warn'; }

if (shop) {
  $('#sync').hidden = false;
  $('#examples').hidden = true; // tapping a sample sentence would write it into a real khata
  $('#resetBtn').hidden = true;
  $('#sync').addEventListener('click', syncShop);
  window.addEventListener('online', syncShop);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncShop(); });
  window.addEventListener('storage', () => { ledger.reload(); renderSync(); renderActive(); });
  setInterval(() => { if (shop.state === 'offline') syncShop(); }, 30000);
  navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear the khata
  renderSync();
  syncShop();
}
// A link opened while the app is already open only changes the hash.
window.addEventListener('hashchange', () => { if (tokenFromHash(location.hash)) location.reload(); });
navigator.serviceWorker?.register('sw.js').catch(() => {});

document.addEventListener('keydown', ev => { if (ev.key === 'Escape') $('#remind').hidden = true; });

export { ledger, speech, handleInput };
