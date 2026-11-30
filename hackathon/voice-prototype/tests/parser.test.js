import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseUtterance, parseYesNo, parseAnswer, readback, numbersIn, matchCustomer, sanitizeEntries, transliterate,
} from '../public/parser.js';

const CUSTOMERS = ['Sharma ji', 'Verma ji', 'Gupta ji', 'Sunita didi', 'Raju bhai'].map(name => ({ name }));
const parse = text => parseUtterance(text, CUSTOMERS);
const pick = e => ({ type: e.type, customer: e.customer, item: e.item, qty: e.qty, unit: e.unit, amount: e.amount });

// ---------- The core demo sentence ----------
test('1. demo sentence: udhaar + sale in one utterance', () => {
  const r = parse('Sharma ji ko 250 ka saman udhaar diya, aur 3 kilo chawal bika 180 mein.');
  assert.equal(r.intent, 'entries');
  assert.equal(r.entries.length, 2);
  assert.deepEqual(pick(r.entries[0]), { type: 'udhaar', customer: 'Sharma ji', item: 'Saman', qty: null, unit: null, amount: 250 });
  assert.deepEqual(pick(r.entries[1]), { type: 'sale', customer: null, item: 'Chawal', qty: 3, unit: 'kilo', amount: 180 });
  assert.deepEqual(r.entries[0].missing, []);
  assert.deepEqual(r.entries[1].missing, []);
});

test('2. same sentence in Devanagari (what Chrome hi-IN returns)', () => {
  const r = parse('शर्मा जी को 250 का सामान उधार दिया और 3 किलो चावल बिका 180 में');
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].customer, 'Sharma ji');
  assert.equal(r.entries[0].type, 'udhaar');
  assert.equal(r.entries[0].amount, 250);
  assert.deepEqual(pick(r.entries[1]), { type: 'sale', customer: null, item: 'Chawal', qty: 3, unit: 'kilo', amount: 180 });
});

test('3. readback matches the script', () => {
  const r = parse('Sharma ji ko 250 ka saman udhaar diya, aur 3 kilo chawal bika 180 mein.');
  assert.equal(readback(r.entries), 'Sharma ji ka 250 rupaye udhaar. Chawal 3 kilo, 180 rupaye ki bikri. Sahi hai?');
});

// ---------- Number words ----------
test('4. "dhai sau" = 250', () => {
  const [e] = parse('Verma ji ko dhai sau ka udhaar').entries;
  assert.deepEqual([e.type, e.customer, e.amount], ['udhaar', 'Verma ji', 250]);
});

test('5. "paanch sau" with "baaki"', () => {
  const [e] = parse('Gupta ji ka paanch sau baaki').entries;
  assert.deepEqual([e.type, e.customer, e.amount], ['udhaar', 'Gupta ji', 500]);
});

test('6. "do kilo cheeni bika sau rupaye"', () => {
  const [e] = parse('do kilo cheeni bika sau rupaye').entries;
  assert.deepEqual(pick(e), { type: 'sale', customer: null, item: 'Cheeni', qty: 2, unit: 'kilo', amount: 100 });
});

test('7. "dedh sau ka tel becha"', () => {
  const [e] = parse('dedh sau ka tel becha').entries;
  assert.deepEqual([e.type, e.item, e.amount], ['sale', 'Tel', 150]);
});

test('8. "ek hazaar paanch sau" = 1500', () => {
  const [e] = parse('ek hazaar paanch sau ka udhaar Gupta ji ko').entries;
  assert.deepEqual([e.type, e.customer, e.amount], ['udhaar', 'Gupta ji', 1500]);
});

test('9. number phrases', () => {
  assert.deepEqual(numbersIn('sadhe teen sau'), [350]);
  assert.deepEqual(numbersIn('paune do sau'), [175]);
  assert.deepEqual(numbersIn('do sau pachas'), [250]);
  assert.deepEqual(numbersIn('sava sau'), [125]);
  assert.deepEqual(numbersIn('das bees pachas'), [10, 20, 50]);
  assert.deepEqual(numbersIn('do hazaar'), [2000]);
  assert.deepEqual(numbersIn('₹1,100'), [1100]);
  assert.deepEqual(numbersIn('ढाई सौ'), [250]);
  assert.deepEqual(numbersIn('हज़ार'), [1000]);
});

test('10. Indian comma format and rupee sign', () => {
  const [e] = parse('Raju bhai ko ₹1,100 credit').entries;
  assert.deepEqual([e.type, e.customer, e.amount], ['udhaar', 'Raju bhai', 1100]);
});

test('11. "likh do": "do" is a verb, not 2', () => {
  const [e] = parse('Sharma ji ka 250 udhaar likh do').entries;
  assert.deepEqual([e.type, e.customer, e.amount], ['udhaar', 'Sharma ji', 250]);
});

// ---------- Types ----------
test('12. payment received (jama)', () => {
  const [e] = parse('Sunita didi ne 200 rupaye jama kiye').entries;
  assert.deepEqual([e.type, e.customer, e.amount], ['jama', 'Sunita didi', 200]);
});

test('13. "diya" without udhaar is a sale', () => {
  const [e] = parse('Raju bhai ko 2 sabun diya 40 rupaye').entries;
  assert.deepEqual(pick(e), { type: 'sale', customer: 'Raju bhai', item: 'Sabun', qty: 2, unit: null, amount: 40 });
});

// ---------- Multi-entry ----------
test('14. two udhaar entries, type carried to the second', () => {
  const r = parse('Sharma ji ko 250 udhaar, Verma ji ko 300');
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.entries.map(e => [e.type, e.customer, e.amount]), [['udhaar', 'Sharma ji', 250], ['udhaar', 'Verma ji', 300]]);
});

test('15. half-sentences are merged: "3 kilo chawal, 180 mein bika"', () => {
  const r = parse('3 kilo chawal, 180 mein bika');
  assert.equal(r.entries.length, 1);
  assert.deepEqual(pick(r.entries[0]), { type: 'sale', customer: null, item: 'Chawal', qty: 3, unit: 'kilo', amount: 180 });
});

test('16. three entries in one go', () => {
  const r = parse('Gupta ji ne 500 wapas kiye, 2 packet doodh 60 ka bika aur Raju bhai ko 100 udhaar');
  assert.deepEqual(r.entries.map(e => [e.type, e.customer, e.amount]),
    [['jama', 'Gupta ji', 500], ['sale', null, 60], ['udhaar', 'Raju bhai', 100]]);
  assert.equal(r.entries[1].qty, 2);
  assert.equal(r.entries[1].unit, 'packet');
});

// ---------- Never guess ----------
test('17. missing amount is flagged, not guessed', () => {
  const [e] = parse('Sharma ji ko saman udhaar diya').entries;
  assert.equal(e.amount, null);
  assert.deepEqual(e.missing, ['amount']);
});

test('18. missing customer on udhaar is flagged', () => {
  const [e] = parse('300 ka udhaar diya').entries;
  assert.equal(e.customer, null);
  assert.deepEqual(e.missing, ['customer']);
});

test('19. close names are ambiguous: Sharma ji ya Verma ji?', () => {
  const [e] = parse('Barma ji ko 100 udhaar').entries;
  assert.equal(e.customer, null);
  assert.deepEqual(e.options, ['Sharma ji', 'Verma ji']);
  assert.deepEqual(e.missing, ['customer_choice']);
});

test('20. fuzzy match a single close name', () => {
  assert.equal(parse('Varma ji ko 100 udhaar').entries[0].customer, 'Verma ji');
  assert.equal(parse('Sarma ji ko 100 udhaar').entries[0].customer, 'Sharma ji');
  assert.equal(parse('Suneeta didi ko 100 udhaar').entries[0].customer, 'Sunita didi');
  assert.equal(matchCustomer('वर्मा जी', CUSTOMERS).customer?.name ?? matchCustomer(transliterate('वर्मा जी'), CUSTOMERS).customer.name, 'Verma ji');
});

test('21. unknown name becomes a new customer', () => {
  const [e] = parse('Mohan ko 50 udhaar').entries;
  assert.deepEqual([e.customer, e.customerStatus, e.amount], ['Mohan', 'new', 50]);
});

test('22. gibberish gives no entries', () => {
  assert.equal(parse('').intent, 'unknown');
  assert.equal(parse('hello hello mic testing').intent, 'unknown');
});

// ---------- Queries ----------
test('23. balance query', () => {
  const r = parse('Sharma ji ka kitna baaki hai?');
  assert.equal(r.intent, 'query_balance');
  assert.equal(r.match.customer.name, 'Sharma ji');
  const d = parse('शर्मा जी का कितना बाकी है');
  assert.equal(d.intent, 'query_balance');
  assert.equal(d.match.customer.name, 'Sharma ji');
});

test('24. sales query (Hinglish and Devanagari)', () => {
  assert.equal(parse('Aaj kitni bikri hui?').intent, 'query_sales');
  assert.equal(parse('आज कितनी बिक्री हुई').intent, 'query_sales');
});

test('25. total udhaar and closing', () => {
  const r = parse('kul udhaar kitna baaki hai');
  assert.equal(r.intent, 'query_balance');
  assert.equal(r.match, null);
  assert.equal(parse('closing').intent, 'summary');
  assert.equal(parse('din ka hisaab').intent, 'summary');
});

// ---------- Yes / no ----------
test('26. yes / no / unclear', () => {
  for (const y of ['haan', 'Haan ji', 'हाँ', 'theek hai', 'sahi hai', 'yes', 'bilkul']) assert.equal(parseYesNo(y), 'yes', y);
  for (const n of ['nahi', 'नहीं', 'galat hai', 'nahin sahi nahi hai', 'no']) assert.equal(parseYesNo(n), 'no', n);
  for (const u of ['', 'umm', 'hmm', 'kal aana']) assert.equal(parseYesNo(u), null, u);
});

// ---------- Follow-up answers ----------
test('27. follow-up answers', () => {
  assert.deepEqual(parseAnswer('amount', 'dhai sau'), { amount: 250 });
  assert.deepEqual(parseAnswer('amount', '300 rupaye'), { amount: 300 });
  assert.equal(parseAnswer('amount', 'pata nahi'), null);
  assert.deepEqual(parseAnswer('customer', 'Sharma ji ko', CUSTOMERS), { customer: 'Sharma ji', isNew: false });
  assert.deepEqual(parseAnswer('customer_choice', 'Verma ji', CUSTOMERS, ['Sharma ji', 'Verma ji']), { customer: 'Verma ji' });
  assert.deepEqual(parseAnswer('type', 'udhaar'), { type: 'udhaar' });
});

// ---------- LLM output is re-checked ----------
test('28. sanitizeEntries drops amounts that were never said', () => {
  const out = sanitizeEntries([{ type: 'udhaar', customer: 'sharma', amount: 999 }], 'Sharma ji ko 250 udhaar', CUSTOMERS);
  assert.equal(out[0].amount, null);
  assert.equal(out[0].customer, 'Sharma ji');
  assert.deepEqual(out[0].missing, ['amount']);
});
