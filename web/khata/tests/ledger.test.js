import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLedger } from '../public/ledger.js';

function memory() { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; }

test('sample data: Sharma ji owes 850, so +250 gives the scripted 1,100', () => {
  const l = createLedger(memory());
  assert.equal(l.balance('Sharma ji'), 850);
  l.addEntries([{ type: 'udhaar', customer: 'Sharma ji', amount: 250 }, { type: 'sale', item: 'Chawal', qty: 3, unit: 'kilo', amount: 180 }]);
  assert.equal(l.balance('Sharma ji'), 1100);
  assert.equal(l.today('sale').total, 120 + 250 + 180);
});

test('top debtors, jama, new customer and persistence', () => {
  const store = memory();
  const l = createLedger(store);
  assert.deepEqual(l.topDebtors(3).map(b => b.name), ['Gupta ji', 'Sharma ji', 'Raju bhai']);
  l.addEntries([{ type: 'jama', customer: 'Gupta ji', amount: 1200 }, { type: 'udhaar', customer: 'Mohan', amount: 50 }]);
  const again = createLedger(store);
  assert.equal(again.balance('Gupta ji'), 0);
  assert.ok(again.customers().some(c => c.name === 'Mohan'));
  assert.match(again.summaryText(), /Kul baaki udhaar/);
});

test('reminder draft and wa.me link', () => {
  const l = createLedger(memory());
  assert.match(l.reminderText('Sharma ji'), /Sharma ji.*₹850/s);
  assert.ok(l.reminderLink('Sharma ji').startsWith('https://wa.me/?text=Namaste%20Sharma%20ji'));
});
