// BusinessOS — the khata (ledger).
// Demo mode: sample data, kept only in this browser's localStorage.
// Shop mode (see shop.js): the phone keeps a full copy and syncs it to the server.
import { fmt } from './parser.js';

const STORE_KEY = 'bos-voice-v1';
const DAY = 24 * 60 * 60 * 1000;

function memoryStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

export function safeStorage() {
  try {
    const s = globalThis.localStorage;
    s.setItem('__bos_test', '1'); s.removeItem('__bos_test');
    return s;
  } catch { return memoryStorage(); }
}

export function sampleData(now = Date.now()) {
  let id = 0;
  const t = (type, customer, amount, daysAgo, extra = {}) =>
    ({ id: `s${++id}`, type, customer, amount, item: null, qty: null, unit: null, ts: now - daysAgo * DAY, ...extra });
  return {
    shop: 'Meri Dukaan',
    customers: ['Sharma ji', 'Verma ji', 'Gupta ji', 'Sunita didi', 'Raju bhai'].map(name => ({ name, phone: '' })),
    txns: [
      t('udhaar', 'Sharma ji', 600, 6, { item: 'Saman' }),
      t('udhaar', 'Sharma ji', 400, 2, { item: 'Atta', qty: 10, unit: 'kilo' }),
      t('jama', 'Sharma ji', 150, 1),
      t('udhaar', 'Verma ji', 400, 3, { item: 'Tel' }),
      t('udhaar', 'Gupta ji', 1500, 9, { item: 'Saman' }),
      t('jama', 'Gupta ji', 300, 4),
      t('udhaar', 'Sunita didi', 300, 1, { item: 'Doodh' }),
      t('udhaar', 'Raju bhai', 650, 5, { item: 'Cheeni', qty: 5, unit: 'kilo' }),
      t('sale', null, 120, 0.01, { item: 'Doodh', qty: 2, unit: 'litre' }),
      t('sale', null, 250, 0.02, { item: 'Atta', qty: 5, unit: 'kilo' }),
      t('sale', null, 90, 1, { item: 'Sabun', qty: 3, unit: 'piece' }),
    ],
  };
}

// "98123 45678", "098...", "+91 98..." -> "+919812345678". Null when it isn't an Indian mobile.
export function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D/g, '').replace(/^(?:91(?=\d{10}$)|0(?=\d{10}$))/, '');
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); // plain-http pages have no randomUUID
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const valid = d => d && Array.isArray(d.customers) && Array.isArray(d.txns);

// storeKey + initial let shop mode keep its data apart from the demo's.
export function createLedger(storage = safeStorage(), now = () => Date.now(), { storeKey = STORE_KEY, initial = sampleData } = {}) {
  let data;
  const read = () => { try { return JSON.parse(storage.getItem(storeKey)); } catch { return null; } };
  data = read();
  let saveFailed = false; // storage full or blocked
  if (!valid(data)) { data = initial(now()); persist(); }

  function persist() {
    try { storage.setItem(storeKey, JSON.stringify(data)); saveFailed = false; } catch { saveFailed = true; }
  }
  const live = () => data.txns.filter(t => !t.voided);
  const find = name => data.customers.find(c => sameName(c.name, name));

  const api = {
    get shop() { return data.shop; },
    get data() { return data; },
    get saveFailed() { return saveFailed; },
    persist,
    // Another tab saved something: take its copy so neither overwrites the other.
    reload() { const d = read(); if (valid(d)) data = d; },
    customers: () => data.customers.slice(),
    txns: () => live().sort((a, b) => b.ts - a.ts),

    ensureCustomer(name) {
      if (name && !find(name)) data.customers.push({ name, phone: '' });
    },

    setPhone(name, raw) {
      const phone = normalizePhone(raw), c = find(name);
      if (!phone || !c) return false;
      c.phone = phone; c.unsaved = true;
      persist();
      return true;
    },

    addEntries(entries) {
      const ts = now();
      const saved = entries.map(e => {
        if (e.customer) api.ensureCustomer(e.customer);
        const tx = { id: newId(), type: e.type, customer: e.customer ? find(e.customer).name : null, item: e.item || null,
          qty: e.qty ?? null, unit: e.unit || null, amount: Number(e.amount), ts };
        data.txns.push(tx);
        return tx;
      });
      persist();
      return saved;
    },

    // Entries are marked, not deleted, so the removal reaches the server too.
    voidEntries(ids) {
      for (const t of data.txns) if (ids.includes(t.id)) t.voided = true;
      persist();
    },

    balance(name) {
      return live().reduce((s, t) => t.customer !== name ? s
        : t.type === 'udhaar' ? s + t.amount : t.type === 'jama' ? s - t.amount : s, 0);
    },

    balances() {
      return data.customers.map(c => ({ name: c.name, balance: api.balance(c.name) }))
        .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    },

    totalUdhaar: () => api.balances().reduce((s, b) => s + Math.max(0, b.balance), 0),
    topDebtors: (n = 3) => api.balances().filter(b => b.balance > 0).slice(0, n),

    todayEntries: () => api.txns().filter(t => sameDay(t.ts, now())),

    today(type) {
      const list = api.todayEntries().filter(t => t.type === type);
      return { total: list.reduce((s, t) => s + t.amount, 0), count: list.length };
    },

    summaryText() {
      const sales = api.today('sale'), given = api.today('udhaar'), got = api.today('jama');
      const top = api.topDebtors(3);
      const parts = [
        `Aaj ki kul bikri ${fmt(sales.total)} rupaye, ${sales.count} entry.`,
        `Aaj ${fmt(given.total)} rupaye ka udhaar diya, ${fmt(got.total)} rupaye jama hue.`,
        `Kul baaki udhaar ${fmt(api.totalUdhaar())} rupaye.`,
      ];
      if (top.length) parts.push('Sabse zyada baaki: ' + top.map(b => `${b.name} ${fmt(b.balance)} rupaye`).join(', ') + '.');
      return parts.join(' ');
    },

    reminderText(name) {
      const bal = api.balance(name);
      return `Namaste ${name} 🙏\n` +
        `${data.shop} mein aapke khaate mein ₹${fmt(bal)} baaki hain. ` +
        `Jab aapko suvidha ho, kripya bhugtan kar dijiye.\n` +
        `Dhanyavaad! 🙏`;
    },

    reminderLink(name) {
      const c = data.customers.find(x => x.name === name);
      const phone = (c?.phone || '').replace(/\D/g, '');
      return `https://wa.me/${phone}?text=${encodeURIComponent(api.reminderText(name))}`;
    },

    phone: name => find(name)?.phone || '',

    reset() { data = initial(now()); persist(); },
  };
  return api;
}
