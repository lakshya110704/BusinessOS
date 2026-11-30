// BusinessOS Voice — the khata (ledger). Stored in localStorage, nothing leaves the phone.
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

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

export function createLedger(storage = safeStorage(), now = () => Date.now()) {
  let data;
  try { data = JSON.parse(storage.getItem(STORE_KEY)); } catch { data = null; }
  if (!data || !Array.isArray(data.customers) || !Array.isArray(data.txns)) { data = sampleData(now()); persist(); }

  function persist() { try { storage.setItem(STORE_KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ } }

  const api = {
    get shop() { return data.shop; },
    customers: () => data.customers.slice(),
    txns: () => data.txns.slice().sort((a, b) => b.ts - a.ts),

    ensureCustomer(name) {
      if (!name) return;
      if (!data.customers.some(c => c.name.toLowerCase() === name.toLowerCase())) data.customers.push({ name, phone: '' });
    },

    addEntries(entries) {
      const ts = now();
      const saved = entries.map((e, i) => {
        if (e.customer) api.ensureCustomer(e.customer);
        const tx = { id: `t${ts}-${i}`, type: e.type, customer: e.customer || null, item: e.item || null,
          qty: e.qty ?? null, unit: e.unit || null, amount: Number(e.amount), ts };
        data.txns.push(tx);
        return tx;
      });
      persist();
      return saved;
    },

    balance(name) {
      return data.txns.reduce((s, t) => t.customer !== name ? s
        : t.type === 'udhaar' ? s + t.amount : t.type === 'jama' ? s - t.amount : s, 0);
    },

    balances() {
      return data.customers.map(c => ({ name: c.name, balance: api.balance(c.name) }))
        .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    },

    totalUdhaar: () => api.balances().reduce((s, b) => s + Math.max(0, b.balance), 0),
    topDebtors: (n = 3) => api.balances().filter(b => b.balance > 0).slice(0, n),

    today(type) {
      const list = data.txns.filter(t => t.type === type && sameDay(t.ts, now()));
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

    reset() { data = sampleData(now()); persist(); },
  };
  return api;
}
