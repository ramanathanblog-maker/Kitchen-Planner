// Automatic Tamil names (PK, 2026-12: "tamil names must come automatically").
// Turns a romanised name someone types ("Poricha Kuzhambu") into Tamil script
// ("பொரிச்ச குழம்பு"), always as an editable suggestion, never silently.
//
// Three layers, best first:
//   1. Lexicon learned from this household's own bilingual names (dishes,
//      ingredients + aliases, styles): every word the taxonomy already spells
//      in both scripts. Two-word names are aligned using words already known,
//      so "Morkuzhambu Vendaikkai" ↔ "வெண்டைக்காய் மோர்குழம்பு" maps the right
//      words despite Tamil putting the vegetable first.
//   2. Compounds: an unknown word that ends in a known word ("Porichakootu" →
//      "poricha" + "kootu") keeps the known half exact.
//   3. Phonetic rules (Tanglish → Tamil) for whatever is still unknown.
// Lookups tolerate the usual spelling drift (Kozhambu/Kuzhambu, Kootu/Koottu,
// Pongal/Pongel) via a loose phonetic key.

const VOWELS = [
  // [latin, independent, sign]
  ['aa', 'ஆ', 'ா'], ['ai', 'ஐ', 'ை'], ['au', 'ஔ', 'ௌ'], ['ae', 'ஏ', 'ே'],
  ['ee', 'ஈ', 'ீ'], ['ii', 'ஈ', 'ீ'], ['oo', 'ஊ', 'ூ'], ['uu', 'ஊ', 'ூ'],
  ['a', 'அ', ''], ['i', 'இ', 'ி'], ['u', 'உ', 'ு'], ['e', 'எ', 'ெ'], ['o', 'ஒ', 'ொ'],
];
const LONG_E = ['ஏ', 'ே'];
const LONG_O = ['ஓ', 'ோ'];
const PULLI = '்';

// Consonant clusters, longest first. Each maps to Tamil consonant(s); the
// last consonant takes the following vowel sign (or a pulli).
const CONSONANTS = [
  ['ngk', ['ங', 'க']], ['nch', ['ஞ', 'ச']], ['ndh', ['ந', 'த']], ['nth', ['ந', 'த']],
  ['ng', ['ங', 'க']], ['nj', ['ஞ', 'ச']], ['nd', ['ண', 'ட']], ['mb', ['ம', 'ப']], ['mp', ['ம', 'ப']],
  ['chch', ['ச', 'ச']], ['cch', ['ச', 'ச']], ['tch', ['ச', 'ச']],
  ['kk', ['க', 'க']], ['pp', ['ப', 'ப']], ['tt', ['ட', 'ட']], ['rr', ['ற', 'ற']], ['ll', ['ல', 'ல']],
  ['nn', ['ன', 'ன']], ['mm', ['ம', 'ம']], ['ss', ['ஸ', 'ஸ']], ['yy', ['ய', 'ய']], ['vv', ['வ', 'வ']],
  ['zh', ['ழ']], ['sh', ['ஷ']], ['ch', ['ச']], ['th', ['த']], ['dh', ['த']], ['kh', ['க']], ['gh', ['க']], ['bh', ['ப']], ['ph', ['ஃப']],
  ['k', ['க']], ['g', ['க']], ['c', ['க']], ['q', ['க']], ['p', ['ப']], ['b', ['ப']], ['f', ['ஃப']],
  ['m', ['ம']], ['y', ['ய']], ['r', ['ர']], ['l', ['ல']], ['v', ['வ']], ['w', ['வ']], ['s', ['ச']],
  ['j', ['ஜ']], ['h', ['ஹ']], ['z', ['ஸ']], ['x', ['க', 'ஸ']], ['t', ['ட']], ['d', ['ட']], ['n', ['ன']],
];

function startsVowel(s, i) {
  return VOWELS.find(([lat]) => s.startsWith(lat, i)) || null;
}

// Tanglish word → Tamil script by rule. Heuristics that matter in practice:
// word-initial n/d/t → ந/த/த; e/o before a single consonant + vowel are long
// (ே/ோ, "sevai", "dosai"), before a cluster short (ெ/ொ, "vendai", "pongal").
function transliterateWord(word) {
  const raw = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!raw) return word;
  // Vegetable names end in -kai/-gai = காய் ("vendaikkai" வெண்டைக்காய்,
  // "kothavarangai" கொத்தவரங்காய்), never "கை".
  const kai = raw.match(/^(.*?)(kk|k|g)ai$/);
  if (kai && kai[1].length >= 2) return transliterateWord(kai[1]) + (kai[2] === 'kk' ? 'க்' : '') + 'காய்';
  const s = raw;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const v = startsVowel(s, i);
    if (v) {
      // independent vowel (word start, or vowel after vowel)
      const [lat, ind] = v;
      let letter = ind;
      if ((lat === 'e' || lat === 'o') && isOpenSyllable(s, i + 1)) letter = lat === 'e' ? LONG_E[0] : LONG_O[0];
      out += letter;
      i += lat.length;
      continue;
    }
    let match = CONSONANTS.find(([lat]) => s.startsWith(lat, i));
    if (!match) { i += 1; continue; }
    let [lat, letters] = match;
    letters = letters.slice();
    if (i === 0 && lat === 'n') letters = ['ந'];
    if (i === 0 && (lat === 'd' || lat === 't')) letters = ['த'];
    if (lat === 'n' && (s.startsWith('th', i + 1) || s.startsWith('dh', i + 1))) letters = ['ந'];
    const after = i + lat.length;
    const nextVowel = startsVowel(s, after);
    for (let k = 0; k < letters.length - 1; k += 1) out += letters[k] + PULLI;
    const last = letters[letters.length - 1];
    if (nextVowel) {
      const [vlat, , sign] = nextVowel;
      let vs = sign;
      if ((vlat === 'e' || vlat === 'o') && isOpenSyllable(s, after + 1)) vs = vlat === 'e' ? LONG_E[1] : LONG_O[1];
      out += last + vs;
      i = after + vlat.length;
    } else {
      out += last + PULLI;
      i = after;
    }
  }
  return out;
}

// Is s[i..] a single consonant followed by a vowel (an open syllable)?
function isOpenSyllable(s, i) {
  const c = CONSONANTS.find(([lat]) => s.startsWith(lat, i));
  if (!c) return i >= s.length;
  const [lat, letters] = c;
  if (letters.length > 1) return false;
  return !!startsVowel(s, i + lat.length);
}

// Everyday kitchen/grocery words that never appear in dish names but are
// typed on the shopping list. Standard Tamil, used only when the household's
// own lexicon doesn't already know the word.
const GLOSSARY = {
  milk: 'பால்', curd: 'தயிர்', yogurt: 'தயிர்', buttermilk: 'மோர்', ghee: 'நெய்', butter: 'வெண்ணெய்',
  oil: 'எண்ணெய்', coconut: 'தேங்காய்', coffee: 'காபி', tea: 'டீ', powder: 'பொடி', sugar: 'சர்க்கரை',
  jaggery: 'வெல்லம்', salt: 'உப்பு', rice: 'அரிசி', flour: 'மாவு', batter: 'மாவு', bread: 'பிரெட்',
  egg: 'முட்டை', eggs: 'முட்டை', paneer: 'பனீர்', tamarind: 'புளி', turmeric: 'மஞ்சள்', chilli: 'மிளகாய்',
  chili: 'மிளகாய்', pepper: 'மிளகு', cumin: 'சீரகம்', mustard: 'கடுகு', ginger: 'இஞ்சி', garlic: 'பூண்டு',
  onion: 'வெங்காயம்', lemon: 'எலுமிச்சை', coriander: 'கொத்தமல்லி', curry: 'கறிவேப்பிலை', leaves: 'இலை',
  water: 'தண்ணீர்', soap: 'சோப்', banana: 'வாழைப்பழம்', apple: 'ஆப்பிள்', dal: 'பருப்பு', biscuits: 'பிஸ்கட்',
};

// Loose key so spelling drift still finds the known word.
function phoneticKey(word) {
  return String(word || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/aa/g, 'a').replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u')
    .replace(/o/g, 'u').replace(/e/g, 'i')
    .replace(/h/g, '')
    .replace(/d/g, 't').replace(/b/g, 'p').replace(/g/g, 'k').replace(/j/g, 'c').replace(/w/g, 'v')
    .replace(/(.)\1+/g, '$1');
}

const TA_LETTER = /[஀-௿]/;
function splitWords(text) {
  return String(text || '').trim().split(/[\s_]+/).filter(Boolean);
}

// Builds the word lexicon from the household's own bilingual names.
function buildLexicon(db) {
  const pairs = [];
  const add = (en, ta) => { if (en && ta && TA_LETTER.test(ta)) pairs.push([String(en).replace(/\s+Family$/i, ''), ta]); };
  const ingredientTa = [];
  for (const r of db.prepare('SELECT name_en, name_ta, aliases FROM ingredients').all()) {
    add(r.name_en, r.name_ta);
    if (r.name_ta) ingredientTa.push(r.name_ta);
    try { for (const a of JSON.parse(r.aliases || '[]')) add(a, r.name_ta); } catch (e) { /* ignore bad aliases */ }
  }
  for (const r of db.prepare('SELECT name_en, name_ta FROM dish_families').all()) add(r.name_en, r.name_ta);
  for (const r of db.prepare('SELECT name_en, name_ta FROM dish_items').all()) add(r.name_en, r.name_ta);

  const words = new Map(); // phoneticKey(en word) -> ta word
  const ingredientWords = new Set(); // ta words that name an ingredient
  const phrases = new Map(); // phoneticKey(whole en) -> ta
  const learn = (en, ta) => { const k = phoneticKey(en); if (k.length >= 2 && !words.has(k)) words.set(k, ta); };
  for (const [en, ta] of pairs) phrases.set(splitWords(en).map(phoneticKey).join(' '), ta);
  // Pass 1: single words on both sides.
  for (const [en, ta] of pairs) {
    const ew = splitWords(en); const tw = splitWords(ta);
    if (ew.length === 1 && tw.length === 1) learn(ew[0], tw[0]);
  }
  // Passes 2-3: equal word counts, aligned straight or reversed using any word
  // already known.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [en, ta] of pairs) {
      const ew = splitWords(en); const tw = splitWords(ta);
      if (ew.length !== tw.length || ew.length < 2) continue;
      const known = ew.map((w) => words.get(phoneticKey(w)));
      let order = null;
      if (ew.length === 2) {
        if ((known[0] && known[0] === tw[1]) || (known[1] && known[1] === tw[0])) order = [1, 0];
        else if ((known[0] && known[0] === tw[0]) || (known[1] && known[1] === tw[1])) order = [0, 1];
      } else if (known.some((k, idx) => k && k === tw[idx])) {
        order = ew.map((_, idx) => idx);
      }
      if (!order && pass === 1) order = ew.map((_, idx) => idx);
      if (!order) continue;
      ew.forEach((w, idx) => learn(w, tw[order[idx]]));
    }
  }
  // Pass 4: compound halves. "Porichakootu" ↔ "பொரிச்சகூட்டு" with "kootu" ↔
  // "கூட்டு" known teaches "poricha" ↔ "பொரிச்ச" (and the same for prefixes).
  for (const [en, ta] of pairs) {
    const ew = splitWords(en); const tw = splitWords(ta);
    if (ew.length !== 1 || tw.length !== 1) continue;
    const key = phoneticKey(ew[0]);
    for (const [k, t] of [...words.entries()]) {
      if (k.length < 3 || k === key || t === tw[0]) continue;
      if (key.endsWith(k) && tw[0].endsWith(t) && key.length - k.length >= 3) {
        const head = key.slice(0, key.length - k.length);
        if (!words.has(head)) words.set(head, tw[0].slice(0, tw[0].length - t.length));
      } else if (key.startsWith(k) && tw[0].startsWith(t) && key.length - k.length >= 3) {
        const tail = key.slice(k.length);
        if (!words.has(tail)) words.set(tail, tw[0].slice(t.length));
      }
    }
  }
  for (const ta of ingredientTa) if (!/\s/.test(ta)) ingredientWords.add(ta);
  return { words, phrases, ingredientWords };
}

function withinOneEdit(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1; else if (b.length > a.length) j += 1; else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// One word: known → exact; else known suffix/prefix compound; else rules.
function wordToTamil(word, lexicon) {
  const key = phoneticKey(word);
  if (lexicon.words.has(key)) return { ta: lexicon.words.get(key), known: true };
  const plain = String(word).toLowerCase().replace(/[^a-z]/g, '');
  if (GLOSSARY[plain]) return { ta: GLOSSARY[plain], known: true };
  // A one-letter slip on a longer word ("vendakkai" for "vendaikkai") still
  // finds it; only when exactly one known word is that close.
  if (key.length >= 6) {
    const near = [...lexicon.words.keys()].filter((k) => Math.abs(k.length - key.length) <= 1 && withinOneEdit(k, key));
    if (near.length === 1) return { ta: lexicon.words.get(near[0]), known: true };
  }
  for (let cut = 3; cut <= key.length - 3; cut += 1) {
    const tailKey = key.slice(cut);
    const headKey = key.slice(0, cut);
    if (lexicon.words.has(tailKey)) {
      // find the latin split point that produces headKey
      for (let j = 1; j < word.length; j += 1) {
        if (phoneticKey(word.slice(0, j)) === headKey && phoneticKey(word.slice(j)) === tailKey) {
          const head = lexicon.words.get(headKey) || transliterateWord(word.slice(0, j));
          return { ta: head + lexicon.words.get(tailKey), known: false };
        }
      }
    }
  }
  return { ta: transliterateWord(word), known: false };
}

// Romanised name → Tamil suggestion.
// source: 'known' (whole name or every word known), 'mixed', or 'guess'.
function toTamil(text, lexicon) {
  const ew = splitWords(text);
  if (!ew.length) return { name_ta: '', source: 'guess' };
  const whole = lexicon.phrases.get(ew.map(phoneticKey).join(' '));
  if (whole) return { name_ta: whole, source: 'known' };
  let parts = ew.map((w) => wordToTamil(w, lexicon));
  const knownCount = parts.filter((p) => p.known).length;
  // Tamil names put the vegetable first ("Morkuzhambu Vendaikkai" →
  // "வெண்டைக்காய் மோர்குழம்பு"): move known ingredient words to the front,
  // keeping the rest in order.
  // Only the "<style> <vegetable>" shape is reordered (the vegetable is the
  // last word and everything before it is a known non-vegetable word);
  // "Sweet Corn Thuruval" or "Irupuli Mango Kozhambu" keep their order.
  if (parts.length > 1 && lexicon.ingredientWords) {
    const isIng = (p) => p.known && lexicon.ingredientWords.has(p.ta);
    const last = parts[parts.length - 1];
    const rest = parts.slice(0, -1);
    if (isIng(last) && rest.every((p) => p.known && !isIng(p))) parts = [last, ...rest];
  }
  return {
    name_ta: parts.map((p) => p.ta).join(' '),
    source: knownCount === parts.length ? 'known' : knownCount > 0 ? 'mixed' : 'guess',
  };
}

// Small per-db cache; the lexicon only changes when names change, and a stale
// suggestion is harmless (it's editable), so a short TTL is plenty.
const cache = new WeakMap();
function lexiconFor(db) {
  const hit = cache.get(db);
  if (hit && Date.now() - hit.at < 60_000) return hit.lexicon;
  const lexicon = buildLexicon(db);
  cache.set(db, { at: Date.now(), lexicon });
  return lexicon;
}

function suggestTamil(db, text) {
  return toTamil(text, lexiconFor(db));
}

module.exports = { suggestTamil, toTamil, buildLexicon, transliterateWord, phoneticKey, withinOneEdit };
