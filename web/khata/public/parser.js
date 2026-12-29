// BusinessOS — rule-based Hindi/Hinglish parser.
// Runs in the browser and in Node (tests). No dependencies, no API key.
//
// Pipeline: transliterate Devanagari -> normalise -> split into segments ->
// read numbers -> assign roles (amount / quantity) -> find type, item, customer
// -> merge half-segments -> mark missing fields (never guess).

// ---------------------------------------------------------------------------
// 1. Devanagari -> Latin (Chrome hi-IN usually returns Devanagari script)
// ---------------------------------------------------------------------------
const CONS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh',
  'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd',
  'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r',
  'ल': 'l', 'ळ': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
};
const IND_VOWEL = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ii', 'उ': 'u', 'ऊ': 'uu', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai',
  'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};
const MATRA = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o',
  'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};
const VIRAMA = '्';
const NUKTA = '़';
const NASAL = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };
const DEVA_DIGIT = '०१२३४५६७८९';

function translitWord(word) {
  // Build syllable units: {c: consonant, v: vowel, inherent: bool, tail: nasal}
  const units = [];
  for (const ch of word) {
    const last = units[units.length - 1];
    if (CONS[ch]) units.push({ c: CONS[ch], v: 'a', inherent: true, tail: '' });
    else if (IND_VOWEL[ch]) units.push({ c: '', v: IND_VOWEL[ch], inherent: false, tail: '' });
    else if (MATRA[ch] && last) { last.v = MATRA[ch]; last.inherent = false; }
    else if (ch === VIRAMA && last) { last.v = ''; last.inherent = false; }
    else if (NASAL[ch] && last) last.tail += NASAL[ch];
    else if (ch === NUKTA) { /* ignore: roman Hinglish rarely marks it */ }
    else if (DEVA_DIGIT.includes(ch)) units.push({ c: String(DEVA_DIGIT.indexOf(ch)), v: '', inherent: false, tail: '' });
  }
  // Schwa deletion: drop word-final inherent 'a', and medial 'a' in V C(a) C V.
  if (units.length > 1) {
    const lastU = units[units.length - 1];
    if (lastU.inherent && !lastU.tail) lastU.v = '';
    for (let i = units.length - 2; i >= 1; i--) {
      const u = units[i], prev = units[i - 1], next = units[i + 1];
      if (u.inherent && !u.tail && prev.v && next.c && next.v && u.c) u.v = '';
    }
  }
  return units.map(u => u.c + u.v + u.tail).join('');
}

export function transliterate(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[ऀ-ॿ]+/g, w => (w === '।' || w === '॥' ? '.' : translitWord(w)));
}

// ---------------------------------------------------------------------------
// 2. Normalised keys so "udhaar", "udhar", "उधार" all compare equal
// ---------------------------------------------------------------------------
export function key(word) {
  return String(word || '').toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k')
    .replace(/ee/g, 'i').replace(/oo/g, 'u')
    .replace(/(.)\1+/g, '$1');
}

const keySet = words => new Set(words.map(key));

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// ---------------------------------------------------------------------------
// 3. Vocabulary
// ---------------------------------------------------------------------------
const NUM_WORDS = {
  ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5,
  five: 5, chhe: 6, chhah: 6, chah: 6, chhai: 6, six: 6, saat: 7, seven: 7, aath: 8, aat: 8, eight: 8,
  nau: 9, nine: 9, das: 10, dus: 10, ten: 10, gyarah: 11, gyara: 11, barah: 12, bara: 12, terah: 13,
  chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20, twenty: 20,
  pachchis: 25, pachis: 25, tees: 30, thirty: 30, chalis: 40, chaalis: 40, forty: 40, pachas: 50,
  pachaas: 50, fifty: 50, sattar: 70, assi: 80, nabbe: 90, adha: 0.5, aadha: 0.5,
  dhai: 2.5, dhaai: 2.5, dedh: 1.5, derh: 1.5,
};
// 1 to 99. Hindi has a separate word for each, and a missing one would cut the amount short.
const HINDI_1_99 = `एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस
  इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस
  इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ
  इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी अस्सी
  इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे`.split(/\s+/);
const ROMAN_21_99 = {
  21: 'ikkis ikkees', 22: 'bais baees', 23: 'teis teees', 24: 'chaubis chaubees', 26: 'chhabbis chabbis', 27: 'sattais',
  28: 'atthais athais', 29: 'untis unatis', 31: 'ikatis iktis', 32: 'battis', 33: 'taintis tetis', 34: 'chauntis chautis',
  35: 'paintis pentis', 36: 'chhattis chattis', 37: 'saintis setis', 38: 'adtis artis', 39: 'untalis', 41: 'iktalis',
  42: 'bayalis byalis', 43: 'taintalis', 44: 'chavalis chauvalis', 45: 'paintalis', 46: 'chhiyalis', 47: 'saintalis',
  48: 'adtalis artalis', 49: 'unchas', 51: 'ikyavan', 52: 'bavan bawan', 53: 'tirpan', 54: 'chauvan', 55: 'pachpan',
  56: 'chhappan chappan', 57: 'sattavan', 58: 'atthavan', 59: 'unsath', 60: 'saath sath', 61: 'iksath', 62: 'basath',
  63: 'tirsath', 64: 'chausath', 65: 'painsath', 66: 'chhiyasath', 67: 'sadsath', 68: 'adsath', 69: 'unhattar',
  71: 'ikhattar', 72: 'bahattar', 73: 'tihattar', 74: 'chauhattar', 75: 'pachhattar pachahattar pichhattar', 76: 'chhihattar',
  77: 'satattar', 78: 'athattar', 79: 'unasi', 81: 'ikyasi', 82: 'bayasi', 83: 'tirasi', 84: 'chaurasi', 85: 'pachasi',
  86: 'chhiyasi', 87: 'sattasi', 88: 'atthasi', 89: 'navasi', 91: 'ikyanve', 92: 'banve', 93: 'tiranve', 94: 'chauranve',
  95: 'pachanve', 96: 'chhiyanve', 97: 'sattanve', 98: 'atthanve', 99: 'ninyanve',
};
const NUM = new Map([
  ...HINDI_1_99.map((w, i) => [key(transliterate(w)), i + 1]),
  ...Object.entries(ROMAN_21_99).flatMap(([v, words]) => words.split(' ').map(w => [key(w), Number(v)])),
  ...Object.entries(NUM_WORDS).map(([w, v]) => [key(w), v]),
]);
const MULT = new Map([['sau', 100], ['so', 100], ['hundred', 100], ['hajar', 1000], ['hazaar', 1000],
  ['thousand', 1000], ['lakh', 100000], ['lac', 100000]].map(([w, v]) => [key(w), v]));
const MODIFIER = new Map([['sava', 0.25], ['savaa', 0.25], ['sadhe', 0.5], ['saadhe', 0.5], ['paune', -0.25]]
  .map(([w, v]) => [key(w), v]));

const UNITS = new Map();
[['kilo', 'kilo', 'kg', 'kgs', 'kilogram', 'kila', 'kelo'], ['gram', 'gram', 'gm', 'gms', 'grams', 'graam'],
  ['litre', 'litre', 'liter', 'ltr', 'litar', 'leetar'], ['packet', 'packet', 'pack', 'packets', 'paiket', 'paket'],
  ['dozen', 'dozen', 'darjan', 'darjen', 'darjan'], ['piece', 'piece', 'pieces', 'pc', 'pcs', 'nag'],
  ['bottle', 'bottle', 'botal', 'bottles'], ['bori', 'bori', 'bora', 'bag'], ['plate', 'plate', 'plet']]
  .forEach(([canon, ...vars]) => vars.forEach(v => UNITS.set(key(v), canon)));

const ITEMS = new Map();
[['Chawal', 'chawal', 'chaawal', 'chaval', 'rice'], ['Atta', 'atta', 'aata', 'aataa', 'flour'],
  ['Daal', 'daal', 'dal'], ['Cheeni', 'cheeni', 'chini', 'sugar', 'shakkar'], ['Tel', 'tel', 'oil'],
  ['Doodh', 'doodh', 'dudh', 'milk'], ['Sabun', 'sabun', 'saabun', 'soap'], ['Chai patti', 'chai', 'chaipatti', 'patti', 'tea'],
  ['Namak', 'namak', 'salt'], ['Ande', 'anda', 'ande', 'egg', 'eggs'], ['Bread', 'bread', 'double roti'],
  ['Biscuit', 'biscuit', 'biskut', 'biscuits'], ['Maggi', 'maggi', 'noodles'], ['Saman', 'saman', 'samaan', 'saamaan', 'maal'],
  ['Ghee', 'ghee', 'ghi'], ['Masala', 'masala'], ['Haldi', 'haldi'], ['Mirchi', 'mirch', 'mirchi'],
  ['Aloo', 'aloo', 'alu', 'potato'], ['Pyaaz', 'pyaaz', 'pyaz', 'piyaz', 'onion'], ['Tamatar', 'tamatar', 'tomato'],
  ['Sabzi', 'sabzi', 'sabji'], ['Paneer', 'paneer', 'panir'], ['Dahi', 'dahi', 'curd'], ['Makhan', 'makhan', 'butter'],
  ['Surf', 'surf', 'detergent'], ['Shampoo', 'shampoo'], ['Toothpaste', 'toothpaste', 'colgate'],
  ['Cold drink', 'colddrink', 'pepsi', 'coke'], ['Namkeen', 'namkeen', 'namkin', 'chips', 'kurkure'],
  ['Besan', 'besan'], ['Maida', 'maida'], ['Sooji', 'sooji', 'suji'], ['Poha', 'poha'], ['Chana', 'chana'],
  ['Rajma', 'rajma'], ['Gehun', 'gehun', 'gehu', 'wheat'], ['Moong', 'moong'], ['Matchis', 'machis', 'matchis']]
  .forEach(([display, ...vars]) => vars.forEach(v => ITEMS.set(key(v), display)));

const HONORIFIC = new Map([['ji', 'ji'], ['jee', 'ji'], ['didi', 'didi'], ['bhai', 'bhai'], ['bhaiya', 'bhaiya'],
  ['bhaiyya', 'bhaiya'], ['sahab', 'sahab'], ['saheb', 'sahab'], ['sahib', 'sahab'], ['seth', 'seth'],
  ['aunty', 'aunty'], ['anti', 'aunty'], ['uncle', 'uncle'], ['behen', 'behen'], ['bahan', 'behen'],
  ['chacha', 'chacha'], ['chachi', 'chachi'], ['mausi', 'mausi'], ['bhabhi', 'bhabhi'], ['madam', 'madam']]
  .map(([w, v]) => [key(w), v]));
// Two different ones of these mean two different people: "Sunita didi", "Sunita aunty".
const KINSHIP = new Set(['didi', 'behen', 'aunty', 'uncle', 'chacha', 'chachi', 'mausi', 'bhabhi']);
const CASE_MARKER = keySet(['ko', 'ka', 'ki', 'ke', 'se', 'ne', 'vale', 'wale', 'wali', 'vali']);
const AMOUNT_AFTER = keySet(['rupaye', 'rupaye', 'rupay', 'rupye', 'rupya', 'rupaiya', 'rupees', 'rupee', 'rs',
  'rupe', 'ka', 'ki', 'ke', 'me', 'mein', 'men', 'main', 'mai', 'vala', 'wala', 'vali', 'wali', 'tak']);
const CURRENCY = keySet(['rs', 'rupaye', 'rupay', 'rupye', 'rupya', 'rupees', 'rupee', 'rupe', 'rupaiya', 'inr']);

const JAMA = keySet(['jama', 'jma', 'wapas', 'vapas', 'vaapas', 'chukaya', 'chukaye', 'chukai', 'chuka', 'chukta',
  'payment', 'paid', 'bhugtan', 'lautaya', 'lautaye', 'mila', 'mile', 'received']);
const UDHAAR = keySet(['udhaar', 'udhar', 'udaar', 'udhari', 'udhaari', 'baaki', 'baki', 'credit', 'kredit',
  'khata', 'khate', 'khaate', 'khaata']);
const SALE_STRONG = keySet(['bika', 'biki', 'bike', 'bikri', 'bikree', 'bikra', 'becha', 'bechi', 'beche',
  'bech', 'sold', 'sale', 'nakad', 'cash', 'naqad']);
const SALE_WEAK = keySet(['diya', 'diye', 'die', 'di', 'liya', 'liye', 'li', 'kharida', 'kharide', 'kharidi', 'gaya', 'gaye']);

const PENDING = keySet(['baaki', 'baki', 'bakaya', 'due']);
const GAVE = keySet(['diya', 'diye', 'die', 'di', 'de']);
const NEGATION = keySet(['nahi', 'nahin', 'nai', 'nahee', 'mat']);
const REMOVE = keySet(['hata', 'hatao', 'hatado', 'hatana', 'hataiye', 'mita', 'mitao', 'mitado', 'delete', 'remove']);
const CANCEL = keySet(['rehne', 'rahne', 'chhodo', 'chodo', 'chhod', 'cancel']);
const RATE = keySet(['per', 'prati', 'hisaab', 'hisab', 'bhav', 'bhaav', 'rate']);

const Q_WORDS = keySet(['kitna', 'kitne', 'kitni', 'kitana', 'kitane', 'kitani', 'kya', 'how', 'much', 'batao',
  'bataiye', 'bataao', 'bolo', 'kaun', 'kaunsa']);
const BAL_WORDS = keySet(['baaki', 'baki', 'udhaar', 'udhar', 'balance', 'hisaab', 'hisab', 'dena', 'bakaya', 'due', 'khata', 'khate']);
const SALES_WORDS = keySet(['bikri', 'bikree', 'bika', 'biki', 'sale', 'sales', 'kamai', 'kamaai', 'dhandha',
  'dhanda', 'galla', 'becha', 'bechi', 'bike']);
const SUMMARY_WORDS = keySet(['closing', 'summary', 'hisaab kitaab', 'saransh']);
const TODAY = keySet(['aaj', 'aj', 'today']);

const YES = keySet(['haan', 'han', 'ha', 'haa', 'hanji', 'haanji', 'ji', 'jee', 'sahi', 'theek', 'thik', 'thick',
  'yes', 'ok', 'okay', 'okk', 'bilkul', 'correct', 'right', 'karo', 'likho', 'save', 'yeah', 'yup']);
const NO = keySet(['nahi', 'nahin', 'nai', 'nahee', 'na', 'naa', 'no', 'galat', 'mat', 'cancel', 'ruko', 'wrong',
  'nope', 'bilkulnahi']);

// Words that may surround a yes without changing it: "haan ji likh do", "sahi hai bhai".
const YES_FILLER = keySet(['hai', 'he', 'bhai', 'bhaiya', 'kar', 'do', 'likh', 'kardo', 'likhdo', 'to', 'toh', 'bas', 'ab', 'ye', 'yeh', 'hi']);

const STOP = keySet(['die', 'subah', 'shaam', 'sham', 'dopahar', 'raat', 'dukaan', 'dukan', 'parso', 'paisa', 'paise', 'log','aaj', 'kal', 'abhi', 'maine', 'mai', 'main', 'mera', 'meri', 'hum', 'humne', 'hamne', 'unhe',
  'unko', 'usko', 'isko', 'hai', 'he', 'tha', 'thi', 'the', 'hain', 'hua', 'hui', 'hue', 'kiya', 'kiye', 'kar', 'karo',
  'kardo', 'likh', 'likho', 'likha', 'likhna', 'dena', 'lena', 'de', 'diya', 'diye', 'di', 'liya', 'liye', 'li', 'aur',
  'bhi', 'sirf', 'sab', 'kul', 'total', 'naya', 'nayi', 'ek', 'wala', 'vala', 'wali', 'aapka', 'apka', 'unka', 'please',
  'plz', 'bhaiya', 'to', 'toh', 'ab', 'phir', 'fir', 'aaya', 'gaya', 'gaye', 'gayi', 'raha', 'rahe', 'rahi', 'customer',
  'grahak', 'sir', 'madam', 'the', 'a', 'an', 'of', 'for', 'is', 'and', 'in', 'mein', 'me', 'men', 'par', 'pe', 'tak',
  'yeh', 'ye', 'vo', 'woh', 'is', 'us', 'unse', 'isme', 'usme', 'abhi', 'jaldi', 'hi', 'bas', 'haan', 'nahi', 'theek',
  'sahi', 'udhaar', 'jama', 'rupaye', 'aaj', 'kitna', 'baaki', 'kitne', 'kitni', 'kya', 'batao', 'hisaab', 'naam',
  'pehle', 'pahle', 'dusra', 'doosra', 'pehla', 'pahla']);

// ---------------------------------------------------------------------------
// 4. Tokenising and number reading
// ---------------------------------------------------------------------------
function prep(text) {
  return transliterate(text).toLowerCase()
    .replace(/(\d),(?=\d{2,3}\b)/g, '$1')       // 1,100 / 1,00,000
    .replace(/₹\s*/g, ' rs ')
    .replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
}

const SPLIT_RE = /\s*(?:[,;!?|\n]|\.(?!\d)|\baur\b|\bphir\b|\bfir\b|\band\b|\btatha\b|\buske baad\b)\s*/;

function tokens(segment) {
  return segment.split(/\s+/).filter(Boolean).map(raw => {
    const clean = raw.replace(/[^a-z0-9.]/g, '');
    return { raw: clean, k: key(clean) };
  }).filter(t => t.raw);
}

const isDigit = t => /^\d+(\.\d+)?$/.test(t.raw);
const isNumWord = t => NUM.has(t.k) || MULT.has(t.k) || MODIFIER.has(t.k);

// Reads a number phrase starting at i. Returns {value, start, end} or null.
function readNumber(toks, i) {
  const first = toks[i];
  if (!first) return null;
  if (!isDigit(first) && !isNumWord(first)) return null;
  // "do" is also "give" (likh do, de do): only a number when something numeric-ish follows.
  if (first.k === 'do') {
    const nx = toks[i + 1];
    if (!nx || !(MULT.has(nx.k) || UNITS.has(nx.k) || CURRENCY.has(nx.k) || ITEMS.has(nx.k) || AMOUNT_AFTER.has(nx.k))) return null;
  }
  // "saath" is 60, but also "with" ("Raju ke saath").
  if (first.k === 'sath' && i > 0) {
    const nx = toks[i + 1];
    if (!nx || !(MULT.has(nx.k) || UNITS.has(nx.k) || CURRENCY.has(nx.k) || AMOUNT_AFTER.has(nx.k))) return null;
  }
  let total = 0, cur = 0, mod = 0, lastKind = null, j = i;
  for (; j < toks.length; j++) {
    const t = toks[j];
    if (isDigit(t)) {
      if (lastKind && lastKind !== 'mod' && lastKind !== 'mult') break;
      cur = (lastKind === 'mult' ? cur : 0) + parseFloat(t.raw) + mod; mod = 0; lastKind = 'small';
    } else if (MODIFIER.has(t.k)) {
      if (lastKind === 'small') break;
      mod = MODIFIER.get(t.k); lastKind = 'mod';
    } else if (NUM.has(t.k)) {
      if (lastKind === 'small') break;
      if (t.k === 'do' && j > i && lastKind !== 'mult' && lastKind !== 'mod') break;
      cur = (lastKind === 'mult' ? cur : 0) + NUM.get(t.k) + mod; mod = 0; lastKind = 'small';
    } else if (MULT.has(t.k)) {
      if (t.k === 'so' && lastKind !== 'small') break; // "so" alone is not 100
      const m = MULT.get(t.k);
      if (lastKind === 'mod') { cur = 1 + mod; mod = 0; }
      if (m === 100) cur = (cur || 1) * 100;
      else { total += (cur || 1) * m; cur = 0; }
      lastKind = 'mult';
    } else break;
  }
  if (lastKind === 'mod' || j === i) return null;
  return { value: Math.round((total + cur) * 100) / 100, start: i, end: j };
}

// "do sau <word we don't know> rupaye": the rest of the amount was not understood.
const cutShort = (toks, n) => toks[n.end] && toks[n.end + 1] && isNameLike(toks[n.end]) && CURRENCY.has(toks[n.end + 1].k);

function allNumbers(toks) {
  const out = [];
  for (let i = 0; i < toks.length;) {
    const n = readNumber(toks, i);
    if (n) { out.push(n); i = n.end; } else i++;
  }
  return out;
}

export function numbersIn(text) {
  return allNumbers(tokens(prep(text))).map(n => n.value);
}

// ---------------------------------------------------------------------------
// 5. Customers
// ---------------------------------------------------------------------------
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

function isNameLike(t) {
  return t && /^[a-z]{2,}$/.test(t.raw) && !STOP.has(t.k) && !NUM.has(t.k) && !MULT.has(t.k) &&
    !MODIFIER.has(t.k) && !UNITS.has(t.k) && !ITEMS.has(t.k) && !HONORIFIC.has(t.k) && !CASE_MARKER.has(t.k) &&
    !JAMA.has(t.k) && !UDHAAR.has(t.k) && !SALE_STRONG.has(t.k) && !SALE_WEAK.has(t.k) && !CURRENCY.has(t.k) &&
    !Q_WORDS.has(t.k) && !AMOUNT_AFTER.has(t.k) && !YES.has(t.k) && !NO.has(t.k) && !TODAY.has(t.k);
}

// The name-like words that end just before toks[i]: "Ramesh Kumar" in "Ramesh Kumar ko".
function nameBefore(toks, i) {
  let start = i;
  while (start > 0 && i - start < 3 && isNameLike(toks[start - 1])) start--;
  return start < i ? toks.slice(start, i).map(t => cap(spell(t.raw))).join(' ') : null;
}

// Devanagari comes out as "siitaa" or "raajuu"; write it the way people do: "sita", "raju".
const spell = w => w.replace(/ii/g, 'i').replace(/uu/g, 'u').replace(/(?!^)aa/g, 'a');

// Find a customer mention in a token list. Returns {name, index} (index = the marker) or null.
function findCustomerMention(toks, customers) {
  for (let i = 1; i < toks.length; i++) {
    const name = HONORIFIC.has(toks[i].k) && nameBefore(toks, i);
    if (name) return { name: `${name} ${HONORIFIC.get(toks[i].k)}`, index: i };
  }
  for (let i = 1; i < toks.length; i++) {
    const name = ['ko', 'se', 'ne', 'ka', 'ki', 'ke'].includes(toks[i].k) && nameBefore(toks, i);
    if (name) return { name, index: i - 1 };
  }
  // Bare known name anywhere ("Sharma 250 udhaar")
  for (let i = 1; i <= toks.length; i++) {
    if (!isNameLike(toks[i - 1]) || isNameLike(toks[i])) continue;
    const m = matchCustomer(nameBefore(toks, i), customers);
    if (m.status === 'exact' || m.status === 'match') return { name: m.customer.name, index: i - 1 };
  }
  return null;
}

function splitName(name) {
  const words = String(name).trim().split(/\s+/).map(key).filter(Boolean);
  const title = words.length > 1 && HONORIFIC.has(words.at(-1)) ? HONORIFIC.get(words.pop()) : null;
  return { words, title };
}

// Spellings of one name that speech recognition mixes up: Varma/Verma, Sarma/Sharma.
// Anything further apart (Mohan/Sohan, Karan/Kiran) can be another person.
const sound = words => words.join(' ').replace(/sh/g, 's').replace(/e/g, 'a');

// Match a spoken name against saved customers. Money goes to whoever this picks, so
// only the same name is taken silently; a similar one is a question.
// status: exact | match | ambiguous | new
export function matchCustomer(spoken, customers = []) {
  const said = splitName(spoken);
  const name = tidyName(spoken);
  if (!said.words.length) return { status: 'new', name: spoken };
  const same = [], similar = [];
  customers.forEach((c, idx) => {
    const has = splitName(c.name);
    const clash = said.title !== has.title && KINSHIP.has(said.title) && KINSHIP.has(has.title);
    if (sound(said.words) === sound(has.words) && !clash) { same.push(c); return; }
    const [few, many] = said.words.length < has.words.length ? [said.words, has.words] : [has.words, said.words];
    const spelled = said.words.join(' '), d = levenshtein(spelled, has.words.join(' '));
    const limit = spelled.length <= 3 ? 0 : spelled.length <= 4 ? 1 : 2;
    // "Kumar" or "Ramesh" may or may not be "Ramesh Kumar".
    if (d <= limit || few.every(w => many.includes(w))) similar.push({ c, idx, d });
  });
  if (same.length > 1) {
    const exact = same.filter(c => c.name.toLowerCase() === name.toLowerCase());
    if (exact.length !== 1) return { status: 'ambiguous', options: same.slice(0, 3), name };
    return { status: 'exact', customer: exact[0] };
  }
  if (same.length) {
    const exact = splitName(same[0].name).words.join(' ') === said.words.join(' ');
    return { status: exact ? 'exact' : 'match', customer: same[0] };
  }
  if (!similar.length) return { status: 'new', name };
  similar.sort((x, y) => x.d - y.d || x.idx - y.idx);
  return { status: 'ambiguous', options: similar.slice(0, 3).map(x => x.c), name };
}

function tidyName(s) {
  const parts = String(s).trim().split(/\s+/);
  return parts.map((p, i) => (i > 0 && HONORIFIC.has(key(p)) ? p.toLowerCase() : cap(p.toLowerCase()))).join(' ');
}

// ---------------------------------------------------------------------------
// 6. Segment -> entry
// ---------------------------------------------------------------------------
function analyseSegment(seg, customers) {
  const toks = tokens(seg);
  const e = { type: null, typeStrength: 0, customer: null, customerStatus: null, options: null, newName: null,
    item: null, qty: null, unit: null, amount: null, askType: false, _hasContent: false };

  for (const t of toks) {
    if (JAMA.has(t.k) && e.typeStrength < 4) { e.type = 'jama'; e.typeStrength = 4; }
    else if (UDHAAR.has(t.k) && e.typeStrength < 3) { e.type = 'udhaar'; e.typeStrength = 3; }
    else if (SALE_STRONG.has(t.k) && e.typeStrength < 2) { e.type = 'sale'; e.typeStrength = 2; }
    else if (SALE_WEAK.has(t.k) && e.typeStrength < 1) { e.type = 'sale'; e.typeStrength = 1; }
  }

  // "500 payment baaki hai" is not a payment. Ask instead of picking a side.
  if (e.type === 'jama' && toks.some(t => PENDING.has(t.k))) { e.type = null; e.askType = true; }

  const nums = allNumbers(toks);
  let rate = null;
  const used = new Set();
  const weak = [];
  for (const n of nums) {
    for (let x = n.start; x < n.end; x++) used.add(x);
    const next = toks[n.end], prev = toks[n.start - 1];
    if (next && UNITS.has(next.k)) {
      if (e.qty == null) { e.qty = n.value; e.unit = UNITS.get(next.k); used.add(n.end); }
      continue;
    }
    if (cutShort(toks, n)) continue;
    const afterRs = next && CURRENCY.has(next.k) && toks[n.end + 1];
    if (afterRs && UNITS.has(afterRs.k)) { rate = { value: n.value, unit: UNITS.get(afterRs.k) }; continue; } // "60 rupaye kilo"
    if ((prev && CURRENCY.has(prev.k)) || (next && AMOUNT_AFTER.has(next.k))) {
      if (e.amount == null) e.amount = n.value;
      if (next && CURRENCY.has(next.k)) used.add(n.end);
      continue;
    }
    weak.push({ ...n, beforeItem: !!(next && ITEMS.has(next.k)) });
  }
  for (const w of weak) {
    if (w.beforeItem && e.qty == null && (e.amount != null || weak.length > 1)) { e.qty = w.value; e.unit = null; continue; }
    if (e.amount == null) e.amount = w.value;
    else if (e.qty == null) { e.qty = w.value; }
  }

  if (!rate && e.amount != null && toks.some(t => RATE.has(t.k))) { rate = { value: e.amount, unit: e.unit }; }
  // A price per kilo is not the total: work it out, or leave it missing and ask.
  if (rate) e.amount = e.qty != null && e.unit === rate.unit ? Math.round(rate.value * e.qty * 100) / 100 : null;

  // Item: known word first, else the word right after a unit.
  for (let i = 0; i < toks.length; i++) {
    if (ITEMS.has(toks[i].k)) { e.item = ITEMS.get(toks[i].k); break; }
  }
  if (!e.item && e.unit) {
    for (let i = 0; i < toks.length; i++) {
      if (UNITS.has(toks[i].k) && toks[i + 1] && isNameLike(toks[i + 1]) && !HONORIFIC.has(toks[i + 2]?.k)) {
        e.item = cap(toks[i + 1].raw); break;
      }
    }
  }

  const mention = findCustomerMention(toks, customers);
  if (mention) {
    resolveCustomer(e, mention.name, customers);
    // "Sharma ji ne 500 diye": the customer gave money, so it is a payment, not a sale.
    if (toks[mention.index + 1]?.k === 'ne' && toks.some(t => GAVE.has(t.k)) && e.typeStrength < 4) {
      const unclear = e.item || e.type === 'udhaar'; // goods given, or "udhaar ke 500 diye"
      e.type = unclear ? null : 'jama'; e.typeStrength = 4; e.askType = Boolean(unclear);
    }
  }

  e._hasContent = !!(e.type || e.amount != null || e.qty != null || e.item || e.customerStatus);
  return e;
}

function resolveCustomer(e, spokenName, customers) {
  const m = matchCustomer(spokenName, customers);
  e.customerStatus = m.status;
  if (m.status === 'exact' || m.status === 'match') { e.customer = m.customer.name; e.options = null; }
  else if (m.status === 'ambiguous') { e.customer = null; e.options = m.options.map(c => c.name); e.newName = m.name; }
  else { e.customer = withHonorific(m.name); e.options = null; }
}

const withHonorific = n => n; // keep exactly what was said ("Mohan", "Mohan ji")

function canMerge(a, b) {
  for (const f of ['amount', 'qty', 'item']) if (a[f] != null && b[f] != null) return false;
  if (a.customerStatus && b.customerStatus) return false;
  if (a.askType || b.askType) return false;
  if (a.type && b.type && a.type !== b.type) return false;
  const incomplete = x => x.amount == null || (!x.type && x.typeStrength === 0);
  return incomplete(a) || incomplete(b);
}

function mergeInto(a, b) {
  const out = { ...a };
  for (const f of ['amount', 'qty', 'unit', 'item', 'customer', 'customerStatus', 'options', 'newName']) {
    if (out[f] == null && b[f] != null) out[f] = b[f];
  }
  if (b.typeStrength > out.typeStrength) { out.type = b.type; out.typeStrength = b.typeStrength; }
  out._hasContent = true;
  return out;
}

export function computeMissing(e) {
  const missing = [];
  if (!e.type) missing.push('type');
  if (e.amount == null || !(e.amount > 0)) missing.push('amount');
  if (e.customerStatus === 'ambiguous') missing.push('customer_choice');
  else if ((e.type === 'udhaar' || e.type === 'jama') && !e.customer) missing.push('customer');
  return missing;
}

function finalize(e) {
  const { _hasContent, typeStrength, askType, ...rest } = e;
  const out = { ...rest };
  out.missing = computeMissing(out);
  return out;
}

// ---------------------------------------------------------------------------
// 7. Public API
// ---------------------------------------------------------------------------
// Returns {intent: 'entries'|'query_balance'|'query_sales'|'summary'|'remove'|'negated'|'unknown', entries, customer..., confidence}
export function parseUtterance(text, customers = []) {
  const raw = String(text || '').trim();
  if (!raw) return { intent: 'unknown', entries: [], confidence: 0, reason: 'empty' };
  const norm = prep(raw);
  const allToks = tokens(norm.replace(/[,;!?|.]/g, ' '));
  const has = set => allToks.some(t => set.has(t.k));
  const isQuestion = /\?/.test(raw) || has(Q_WORDS);

  if (has(SUMMARY_WORDS) || /din ka hisa+b|hisa+b kita+b/.test(norm)) {
    return { intent: 'summary', entries: [], confidence: 0.9 };
  }

  // Never turn "500 udhaar hata do" into another 500 udhaar.
  if (has(REMOVE)) return { intent: 'remove', entries: [], confidence: 0.9 };

  if (isQuestion) {
    const amounts = allNumbers(allToks);
    if (!amounts.length || has(Q_WORDS)) {
      if (has(SALES_WORDS) && !allToks.some(t => UDHAAR.has(t.k))) {
        return { intent: 'query_sales', period: 'today', entries: [], confidence: 0.9 };
      }
      if (has(BAL_WORDS) || has(Q_WORDS)) {
        const mention = findCustomerMention(allToks, customers);
        if (mention) {
          const m = matchCustomer(mention.name, customers);
          return { intent: 'query_balance', match: m, spokenName: mention.name, entries: [], confidence: 0.9 };
        }
        if (has(BAL_WORDS)) return { intent: 'query_balance', match: null, entries: [], confidence: 0.85 };
      }
    }
  }

  const segs = norm.split(SPLIT_RE).map(s => s.trim()).filter(Boolean);
  // "Sharma ji ne 500 nahi diye" is not an entry. A side remark without an amount is ignored.
  const negated = segs.filter(s => tokens(s).some(t => NEGATION.has(t.k)));
  if (negated.some(s => allNumbers(tokens(s)).length)) return { intent: 'negated', entries: [], confidence: 0.9 };
  let parts = segs.filter(s => !negated.includes(s)).map(s => analyseSegment(s, customers)).filter(e => e._hasContent);

  // Merge half-segments ("3 kilo chawal, 180 mein bika")
  const merged = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last && canMerge(last, p)) merged[merged.length - 1] = mergeInto(last, p);
    else merged.push(p);
  }
  // Inherit type from the previous entry ("Sharma ji ko 250 udhaar, Verma ji ko 300")
  for (let i = 1; i < merged.length; i++) {
    if (!merged[i].type && !merged[i].askType && merged[i - 1].type) { merged[i].type = merged[i - 1].type; merged[i].typeStrength = 1; }
  }
  const entries = merged.map(finalize);
  if (!entries.length) return { intent: 'unknown', entries: [], confidence: 0.2, reason: 'nothing_found' };
  const missingCount = entries.reduce((s, e) => s + e.missing.length, 0);
  return { intent: 'entries', entries, confidence: Math.max(0.3, 1 - 0.2 * missingCount) };
}

// Yes only when the whole reply is a yes. "Verma ji ko" or "300 likho" is a correction.
export function parseYesNo(text) {
  const toks = tokens(prep(text).replace(/[,;!?|.]/g, ' '));
  if (toks.some(t => NO.has(t.k))) return 'no';         // "nahi, sahi nahi hai" -> no
  if (toks.some(t => YES.has(t.k)) && toks.every(t => YES.has(t.k) || YES_FILLER.has(t.k))) return 'yes';
  return null;
}

// Answer to a follow-up question. field: amount | customer | customer_choice | type
// newName: the unsaved name being asked about, for customer_choice.
export function parseAnswer(field, text, customers = [], options = [], newName = null) {
  const toks = tokens(prep(text).replace(/[,;!?|]|\.(?!\d)/g, ' '));
  if (toks.some(t => CANCEL.has(t.k))) return { cancel: true };
  if (field === 'amount') {
    const nums = allNumbers(toks).filter(n => !UNITS.has(toks[n.end]?.k) && !cutShort(toks, n));
    const n = nums.find(x => CURRENCY.has(toks[x.end]?.k) || CURRENCY.has(toks[x.start - 1]?.k)) || nums[0];
    return n && n.value > 0 ? { amount: n.value } : null;
  }
  if (field === 'type') {
    if (toks.some(t => JAMA.has(t.k))) return { type: 'jama' };
    if (toks.some(t => UDHAAR.has(t.k))) return { type: 'udhaar' };
    if (toks.some(t => SALE_STRONG.has(t.k) || SALE_WEAK.has(t.k))) return { type: 'sale' };
    return null;
  }
  if (field === 'customer_choice') {
    if (toks.some(t => ['pehla', 'pahla', 'pehle', 'pahle', 'first', 'ek'].includes(t.k))) return { customer: options[0] };
    if (toks.some(t => ['dusra', 'dusre', 'second', 'do'].includes(t.k))) return { customer: options[1] };
    if (toks.some(t => ['naya', 'nayi', 'new'].includes(t.k))) return { customer: null, isNew: true };
    if (options.length === 1 && !newName && parseYesNo(text) === 'yes') return { customer: options[0] };
    const spoken = toks.filter(t => isNameLike(t) || HONORIFIC.has(t.k)).map(t => t.raw).join(' ');
    if (!spoken) return null;
    const m = matchCustomer(spoken, options.concat(newName || []).map(name => ({ name })));
    if (!m.customer) return null;
    return m.customer.name === newName ? { customer: null, isNew: true } : { customer: m.customer.name };
  }
  if (field === 'customer') {
    if (toks.some(t => NO.has(t.k))) return null; // "pata nahi" is not a name
    const mention = findCustomerMention(toks, customers) ||
      bareName(toks);
    if (!mention) return null;
    const m = matchCustomer(mention.name, customers);
    if (m.status === 'ambiguous') return { ambiguous: true, options: m.options.map(c => c.name), newName: m.name };
    return { customer: m.customer ? m.customer.name : m.name, isNew: m.status === 'new' };
  }
  return null;
}

// The first run of name-like words: "Ramesh Kumar".
function bareName(toks) {
  const end = toks.findIndex((t, i) => isNameLike(t) && !isNameLike(toks[i + 1]));
  return end < 0 ? null : { name: nameBefore(toks, end + 1) };
}

// Take entries from any source (rules or LLM) and re-check them against the
// transcript: customer fuzzy match, amount must appear in what was said.
export function sanitizeEntries(rawEntries, text, customers = []) {
  const said = new Set(numbersIn(text));
  return (rawEntries || []).map(r => {
    const e = { type: ['sale', 'udhaar', 'jama'].includes(r.type) ? r.type : null, customer: null, customerStatus: null,
      options: null, newName: null, item: r.item ? cap(String(r.item)) : null,
      qty: Number(r.qty) > 0 ? Number(r.qty) : null, unit: r.unit || null,
      amount: Number(r.amount) > 0 && said.has(Number(r.amount)) ? Number(r.amount) : null };
    if (r.customer) resolveCustomer(e, String(r.customer), customers);
    e.missing = computeMissing(e);
    return e;
  });
}

// ---------------------------------------------------------------------------
// 8. Spoken text
// ---------------------------------------------------------------------------
export const fmt = n => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export function describeEntry(e) {
  const amt = e.amount != null ? `${fmt(e.amount)} rupaye` : 'kitne rupaye';
  if (e.type === 'udhaar') return `${e.customer || 'Kis ko'} ka ${amt} udhaar.`;
  if (e.type === 'jama') return `${e.customer || 'Kis'} se ${amt} jama.`;
  const what = [e.item, e.qty != null ? `${fmt(e.qty)}${e.unit ? ' ' + e.unit : ''}` : null].filter(Boolean).join(' ');
  const who = e.customer ? `${e.customer} ko ` : '';
  return `${who}${what ? what + ', ' : ''}${amt} ki bikri.`;
}

export function readback(entries) {
  return entries.map(describeEntry).join(' ') + ' Sahi hai?';
}

export const QUESTIONS = {
  amount: 'Kitne rupaye?',
  customer: 'Kis ko?',
  type: 'Udhaar ya bikri?',
};
export const questionFor = (field, e) => {
  if (field !== 'customer_choice') return QUESTIONS[field];
  if (e.options.length === 1 && e.newName) return `${e.options[0]} ya naya grahak ${e.newName}?`;
  return `${e.options.join(' ya ')}?`;
};
