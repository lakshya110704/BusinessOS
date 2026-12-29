import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShop, tokenFromHash, hasShop } from '../public/shop.js';
import { normalizePhone } from '../public/ledger.js';

const TOKEN = 'a'.repeat(32), OTHER = 'b'.repeat(32), REISSUED = 'c'.repeat(32);
const udhaar = (customer, amount) => ({ type: 'udhaar', customer, amount });
function memory() { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; }

// Behaves like POST /api/khata/sync: idempotent by id, voids kept, whole khata returned.
function server() {
  const shops = { [TOKEN]: 's1', [REISSUED]: 's1', [OTHER]: 's2' };
  const db = { s1: { entries: new Map(), customers: new Map() }, s2: { entries: new Map(), customers: new Map() } };
  const srv = {
    db, online: true, loseReply: false, during: null, calls: 0,
    async fetch(url, { headers, body }) {
      srv.calls++;
      if (!srv.online) throw new TypeError('Failed to fetch');
      const id = shops[headers.authorization.slice(7)];
      if (!id) return { ok: false, status: 401 };
      const { customers = [], entries = [], voids = [] } = JSON.parse(body), rejected = [];
      for (const c of customers) db[id].customers.set(c.name, c.phone);
      for (const e of entries) {
        if (e.amount > 1e7) { rejected.push({ id: e.id }); continue; }
        if (e.customer && !db[id].customers.has(e.customer)) db[id].customers.set(e.customer, '');
        if (!db[id].entries.has(e.id)) db[id].entries.set(e.id, { ...e, voided: false });
      }
      for (const v of voids) if (db[id].entries.has(v)) db[id].entries.get(v).voided = true;
      const reply = structuredClone({ shop_id: id, shop: `Shop ${id}`, rejected, entries: [...db[id].entries.values()],
        customers: [...db[id].customers].map(([name, phone]) => ({ name, phone })) });
      await srv.during?.();
      if (srv.loseReply) { srv.loseReply = false; throw new TypeError('network lost'); }
      return { ok: true, status: 200, json: async () => reply };
    },
  };
  return srv;
}
const open = (srv, storage = memory()) => createShop({ storage, fetch: srv.fetch });

test('a new shop starts empty, with no demo customers', async () => {
  const s = open(server());
  assert.equal(await s.connect(TOKEN), true);
  assert.equal(s.ledger.shop, 'Shop s1');
  assert.deepEqual(s.ledger.customers(), []);
  assert.equal(s.state, 'saved');
});

test('entries reach the server and a second phone', async () => {
  const srv = server(), a = open(srv), b = open(srv);
  await a.connect(TOKEN);
  a.ledger.addEntries([udhaar('Mohan', 100), { type: 'sale', item: 'Chawal', amount: 50 }]);
  assert.equal(a.pendingCount(), 2);
  await a.sync();
  assert.equal(a.pendingCount(), 0);
  await b.connect(TOKEN);
  assert.equal(b.ledger.balance('Mohan'), 100);
});

test('offline entries survive closing the app and are saved later', async () => {
  const srv = server(), store = memory();
  let s = open(srv, store);
  await s.connect(TOKEN);
  srv.online = false;
  s.ledger.addEntries([udhaar('Mohan', 100)]);
  await s.sync();
  assert.equal(s.state, 'offline');
  assert.ok(hasShop(store));
  s = open(srv, store);
  assert.equal(s.ledger.balance('Mohan'), 100);
  srv.online = true;
  await s.sync();
  assert.equal(srv.db.s1.entries.size, 1);
  assert.equal(s.state, 'saved');
});

test('a lost reply does not record the entry twice', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  s.ledger.addEntries([udhaar('Mohan', 100)]);
  srv.loseReply = true;
  await s.sync();
  assert.equal(s.state, 'offline');
  await s.sync();
  assert.equal(srv.db.s1.entries.size, 1);
  assert.equal(s.ledger.balance('Mohan'), 100);
});

test('an entry removed after a lost reply is removed on the server too', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  const [e] = s.ledger.addEntries([udhaar('Mohan', 100)]);
  srv.loseReply = true;
  await s.sync();
  s.ledger.voidEntries([e.id]);
  await s.sync();
  assert.equal(srv.db.s1.entries.get(e.id).voided, true);
  assert.equal(s.ledger.balance('Mohan'), 0);
  assert.equal(s.pendingCount(), 0);
});

test('changes made while a sync is running are kept and sent', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  const [e] = s.ledger.addEntries([udhaar('Mohan', 100)]);
  srv.during = () => {
    srv.during = null;
    s.ledger.voidEntries([e.id]);
    s.ledger.addEntries([udhaar('Mohan', 70)]);
    s.ledger.setPhone('Mohan', '98123 45678');
    s.sync();
  };
  await s.sync();
  assert.equal(s.ledger.balance('Mohan'), 70);
  assert.equal(srv.db.s1.customers.get('Mohan'), '+919812345678');
  assert.equal(srv.db.s1.entries.get(e.id).voided, true);
  assert.equal(s.pendingCount(), 0);
});

test('a refused entry is flagged and does not block the others', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  s.ledger.addEntries([udhaar('Mohan', 2e7), udhaar('Mohan', 100)]);
  await s.sync();
  assert.equal(srv.db.s1.entries.size, 1);
  assert.equal(s.rejectedCount, 1);
  assert.equal(s.state, 'saved');
});

test('more than one batch is sent', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  s.ledger.addEntries(Array.from({ length: 1200 }, () => udhaar('Mohan', 1)));
  await s.sync();
  assert.equal(srv.db.s1.entries.size, 1200);
  assert.equal(s.state, 'saved');
});

test('a dead link keeps the khata on the phone; a new link for the same shop saves it', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  s.ledger.addEntries([udhaar('Mohan', 100)]);
  s.ledger.data.token = 'dead';
  await s.sync();
  assert.equal(s.state, 'badlink');
  assert.equal(await s.connect(REISSUED), true);
  assert.equal(srv.db.s1.entries.size, 1);
});

test("another shop's link never drops or mixes unsaved entries", async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  s.ledger.addEntries([udhaar('Mohan', 100)]);
  assert.equal(await s.connect(OTHER), false);
  assert.equal(s.state, 'othershop');
  assert.equal(s.ledger.balance('Mohan'), 100);
  await s.sync();
  assert.equal(await s.connect(OTHER), true);
  assert.deepEqual(s.ledger.customers(), []);
  assert.equal(srv.db.s2.entries.size, 0);
});

test('refused entries also block switching shops', async () => {
  const srv = server(), s = open(srv);
  await s.connect(TOKEN);
  const [e] = s.ledger.addEntries([udhaar('Mohan', 2e7)]);
  await s.sync();
  assert.equal(await s.connect(OTHER), false);
  s.ledger.voidEntries([e.id]);
  assert.equal(await s.connect(OTHER), true);
});

test('a full phone is reported', async () => {
  const store = memory(), s = open(server(), store);
  await s.connect(TOKEN);
  store.setItem = () => { throw new Error('QuotaExceededError'); };
  s.ledger.addEntries([udhaar('Mohan', 100)]);
  assert.equal(s.ledger.saveFailed, true);
});

test('links and phone numbers', () => {
  assert.equal(tokenFromHash(`#shop=${TOKEN}`), TOKEN);
  assert.equal(tokenFromHash('#khata'), null);
  for (const p of ['9812345678', '098123 45678', '+91 98123-45678', '9198123 45678']) assert.equal(normalizePhone(p), '+919812345678');
  for (const p of ['', '12345', '1234567890']) assert.equal(normalizePhone(p), null);
  assert.equal(normalizePhone('9198123456'), '+919198123456'); // a real number that starts with 91
});
