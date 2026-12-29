// BusinessOS — shop mode: keeps a real shop's khata on the phone and on the server.
//
// Every change is saved on the phone first and marked until the server confirms it, so
// the app works without internet and retries are harmless (ids are made on the phone).
//   txn.synced       the server has this entry
//   txn.voided       removed by the owner; txn.voidSynced once the server knows
//   txn.rejected     the server refused it; kept on the phone and flagged, never re-sent
//   customer.unsaved phone number not yet on the server
import { createLedger, safeStorage } from './ledger.js';

export const SHOP_KEY = 'bos-shop-v1';
const BATCH = 500; // the server's per-request limit

const emptyShop = () => ({ shop: '', shopId: null, token: null, customers: [], txns: [] });

// A private link looks like /khata/#shop=TOKEN. The part after # never reaches server logs.
export function tokenFromHash(hash) {
  return /^#shop=([\w-]{20,})$/.exec(hash || '')?.[1] || null;
}

export function hasShop(storage = safeStorage()) {
  try { return Boolean(JSON.parse(storage.getItem(SHOP_KEY))?.token); } catch { return false; }
}

export function createShop({ storage = safeStorage(), now = () => Date.now(), fetch = globalThis.fetch.bind(globalThis),
  url = '../api/khata/sync', onChange = () => {} } = {}) {
  const ledger = createLedger(storage, now, { storeKey: SHOP_KEY, initial: emptyShop });
  let running = null, again = false;
  let state = 'syncing'; // saved | syncing | offline | badlink | othershop

  const unsent = () => ledger.data.txns.filter(t => !t.synced && !t.rejected);
  const unsentVoids = () => ledger.data.txns.filter(t => t.voided && !t.voidSynced && !t.rejected);
  const unsentPhones = () => ledger.data.customers.filter(c => c.unsaved);
  const pendingCount = () => new Set([...unsent(), ...unsentVoids()].map(t => t.id)).size + unsentPhones().length;

  const setState = s => { state = s; onChange(); };

  async function post(token, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(url, { method: 'POST', signal: ctrl.signal, body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
      if (res.status === 401) throw Object.assign(new Error('bad link'), { badLink: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  function merge(reply, sentPhones) {
    const data = ledger.data;
    const rejected = new Set(reply.rejected.map(r => r.id).filter(Boolean));
    const badPhones = new Set(reply.rejected.map(r => r.customer).filter(Boolean));
    const local = new Map(data.txns.map(t => [t.id, t]));
    const txns = reply.entries.map(e => ({ ...e, synced: true, voidSynced: e.voided,
      voided: e.voided || Boolean(local.get(e.id)?.voided) })); // removed while the request was in flight
    const onServer = new Set(reply.entries.map(e => e.id));
    for (const t of data.txns) if (!onServer.has(t.id)) txns.push(rejected.has(t.id) ? { ...t, rejected: true } : t);

    const customers = reply.customers.map(c => ({ ...c }));
    for (const c of data.customers) {
      const known = customers.find(x => x.name.toLowerCase() === c.name.toLowerCase());
      if (!known) customers.push(badPhones.has(c.name) ? { ...c, unsaved: false } : c);
      // Changed after we sent it: keep ours and send again.
      else if (c.unsaved && !badPhones.has(c.name) && sentPhones.get(c.name) !== c.phone) Object.assign(known, { phone: c.phone, unsaved: true });
    }
    Object.assign(data, { shop: reply.shop, shopId: reply.shop_id, customers, txns });
    ledger.persist();
  }

  async function run() {
    setState('syncing');
    try {
      let before;
      do {
        again = false;
        before = pendingCount();
        const phones = unsentPhones().slice(0, BATCH);
        const sentPhones = new Map(phones.map(c => [c.name, c.phone]));
        const entries = unsent().slice(0, BATCH);
        const sending = new Set(entries.map(t => t.id));
        // An entry must arrive before its removal can.
        const voids = unsentVoids().filter(t => t.synced || sending.has(t.id)).slice(0, BATCH);
        merge(await post(ledger.data.token, {
          customers: phones.map(({ name, phone }) => ({ name, phone })),
          entries: entries.map(({ id, type, customer, amount, item, qty, unit, ts }) => ({ id, type, customer, amount, item, qty, unit, ts })),
          voids: voids.map(t => t.id),
        }), sentPhones);
        onChange();
      } while (again || (pendingCount() && pendingCount() < before)); // more than one batch
      if (pendingCount()) throw new Error('server did not take everything');
      setState('saved');
    } catch (err) { setState(err.badLink ? 'badlink' : 'offline'); }
  }

  const api = {
    ledger,
    pendingCount,
    get state() { return state; },
    get rejectedCount() { return ledger.txns().filter(t => t.rejected).length; },

    sync() {
      if (!ledger.data.token) return Promise.resolve();
      if (running) { again = true; return running; }
      running = Promise.resolve().then(run).finally(() => { running = null; });
      return running;
    },

    // Open a private link. Returns false if the link could not be used (yet).
    async connect(token) {
      const data = ledger.data;
      if (data.token === token) { await api.sync(); return true; }
      if (running) await running;
      setState('syncing');
      let reply;
      try { reply = await post(token, {}); }
      catch (err) { setState(err.badLink ? 'badlink' : 'offline'); return false; }
      if (data.shopId && data.shopId !== reply.shop_id) {
        // Never throw away another shop's entries that have not reached the server.
        if (pendingCount() || api.rejectedCount) { setState('othershop'); return false; }
        ledger.reset();
      }
      ledger.data.token = token;
      merge(reply, new Map());
      await api.sync();
      return true;
    },
  };
  return api;
}
