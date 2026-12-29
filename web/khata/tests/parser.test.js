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

// ---------- Sentences that used to record the wrong money ----------
const book = names => names.map(name => ({ name }));
const one = (text, names = ['Sharma ji']) => parseUtterance(text, book(names)).entries[0];

test('29. a correction is not a yes', () => {
  for (const t of ['Verma ji ko', 'Sharma ji ko 300 udhaar', '300 likho', 'save 300']) assert.equal(parseYesNo(t), null, t);
  for (const t of ['haan ji', 'ji', 'haan likh do', 'sahi hai bhai', 'theek hai kar do', 'जी हाँ']) assert.equal(parseYesNo(t), 'yes', t);
});

test('30. a similar name is a question, never a silent pick', () => {
  for (const [said, saved] of [['Mohan', 'Sohan'], ['Ramesh', 'Mahesh'], ['Karan', 'Kiran']]) {
    const e = one(`${said} ko 100 udhaar`, [saved]);
    assert.deepEqual([e.customer, e.options, e.newName, e.missing], [null, [saved], said, ['customer_choice']]);
  }
  const opts = ['Sohan'];
  assert.deepEqual(parseAnswer('customer_choice', 'Mohan', [], opts, 'Mohan'), { customer: null, isNew: true });
  assert.deepEqual(parseAnswer('customer_choice', 'naya', [], opts, 'Mohan'), { customer: null, isNew: true });
  assert.deepEqual(parseAnswer('customer_choice', 'Sohan ko', [], opts, 'Mohan'), { customer: 'Sohan' });
});

test('31. full names and relations keep people apart', () => {
  assert.equal(one('Ramesh Kumar ko 100 udhaar').customer, 'Ramesh Kumar');
  assert.equal(one('Suresh Kumar ko 200 udhaar', ['Ramesh Kumar']).customer, 'Suresh Kumar');
  assert.equal(one('Ramesh Kumar ji ko 200 udhaar', ['Ramesh Kumar', 'Suresh Kumar']).customer, 'Ramesh Kumar');
  assert.deepEqual(one('Kumar ko 200 udhaar', ['Ramesh Kumar', 'Suresh Kumar']).options, ['Ramesh Kumar', 'Suresh Kumar']);
  assert.equal(one('Sunita aunty ko 50 udhaar', ['Sunita didi']).customer, null);
  assert.equal(one('Sunita ko 50 udhaar', ['Sunita didi']).customer, 'Sunita didi');
  assert.equal(one('aaj subah Ramesh ko 100 udhaar').customer, 'Ramesh');
});

test('32. every Hindi number from 1 to 99', () => {
  const words = ('एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस '
    + 'इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास '
    + 'इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर '
    + 'छिहत्तर सतहत्तर अठहत्तर उनासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');
  assert.equal(words.length, 99);
  words.forEach((w, i) => assert.deepEqual(numbersIn(`दो सौ ${w} रुपये`), [201 + i], w));
  assert.equal(one('Sharma ji ko do sau pachhattar rupaye udhaar').amount, 275);
  assert.equal(one('Sharma ji ko do sau saath rupaye udhaar').amount, 260);
  assert.equal(one('Sharma ji ke saath 50 udhaar').amount, 50);
});

test('33. an amount that was only half understood is asked again', () => {
  assert.deepEqual(one('Sharma ji ko do sau blorp rupaye udhaar').missing, ['amount']);
});

test('34. who gave money to whom', () => {
  assert.equal(one('Sharma ji ne 500 diye').type, 'jama');
  assert.equal(one('शर्मा जी ने 500 रुपये दिए').type, 'jama');
  assert.equal(one('Sharma ji ko 500 diye udhaar').type, 'udhaar');
  assert.equal(one('Sharma ji ne 2 sabun liye 40 rupaye').type, 'sale');
  assert.deepEqual(one('Sharma ji ka 500 payment baaki hai').missing, ['type']);
  assert.deepEqual(one('Sharma ji ne udhaar ke 500 diye').missing, ['type']);
});

test('35. "nahi" and "hatao" never add an entry', () => {
  assert.equal(parse('Sharma ji ne 500 nahi diye').intent, 'negated');
  assert.equal(parse('Sharma ji ka 500 udhaar hata do').intent, 'remove');
  assert.equal(parse('शर्मा जी का 500 उधार हटा दो').intent, 'remove');
  assert.equal(parse('Sharma ji ko 100 udhaar, paise nahi diye').entries.length, 1);
});

test('36. price per kilo becomes the total, or a question', () => {
  assert.equal(one('5 kilo chawal 60 rupaye kilo bika').amount, 300);
  assert.equal(one('5 kilo chawal 60 ke hisaab se bika').amount, 300);
  assert.deepEqual(one('chawal 60 rupaye kilo bika').missing, ['amount']);
});

test('37. follow-up answers with extra words', () => {
  assert.deepEqual(parseAnswer('amount', '99.50 rupaye'), { amount: 99.5 });
  assert.deepEqual(parseAnswer('amount', '2 kilo 90 rupaye'), { amount: 90 });
  assert.equal(parseAnswer('customer', 'pata nahi', CUSTOMERS), null);
  assert.deepEqual(parseAnswer('customer', 'rehne do', CUSTOMERS), { cancel: true });
  assert.equal(parseAnswer('customer', 'Ramesh Kumar', CUSTOMERS).customer, 'Ramesh Kumar');
});

test('38. names from Devanagari are spelled the usual way', () => {
  assert.equal(one('सीता को 100 उधार').customer, 'Sita');
  assert.equal(one('राजू को 100 उधार').customer, 'Raju');
});
