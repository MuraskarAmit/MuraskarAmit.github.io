// Mystery Country: the answer of the day, the clues, guess matching,
// feedback, scoring and the share text. No DOM (Node's tests import it).
// The data is ../data/countries.json, made by app/tool/puzzles/country_data.dart.
import { cycleItem, puzzlePath, shareText } from '../kit/core.js';

export const ID = 'mystery-country';
export const TITLE = 'Mystery Country';
export const MAX_GUESSES = 6;
export const DATA_URL = '/puzzles/data/countries.json';
export const OUTLINES_URL = '/puzzles/data/outlines.json';

/** The clues in the order they show: one at the start, one more after each wrong guess. */
export const CLUE_ORDER = ['region', 'people', 'area', 'peak', 'water', 'outline'];

/**
 * Lookups over countries.json: `byId`, `answers` (ids, in file order: the
 * daily cycle's list, so never reorder it after launch) and the search index.
 */
export function prepare(data) {
  const byId = new Map(data.countries.map((c) => [c.id, c]));
  const answers = data.countries.filter((c) => c.ans).map((c) => c.id);
  const index = [];
  const add = (key, id, kind) => {
    const k = norm(key);
    if (k) index.push({ k, words: k.split(' '), id, kind });
  };
  for (const c of data.countries) {
    add(c.en, c.id, 'en');
    if (c.hi) add(c.hi, c.id, 'hi');
  }
  for (const [alias, id] of Object.entries(data.alias ?? {})) if (byId.has(id)) add(alias, id, 'alias');
  return { data, byId, answers, index, regions: data.regions, continents: data.continents };
}

/** Day [n]'s country (an id): every answer once before any comes back. */
export const answerFor = (db, n) => cycleItem(ID, db.answers, n);

// ---------------------------------------------------------------------------
// Names.

/**
 * A name as guesses compare it: no case, accents or punctuation, "&" as
 * "and", without a leading "the", "St" as "Saint". Devanagari stays as it is.
 */
export function norm(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim()
    .replace(/^the /, '')
    .replace(/^st /, 'saint ');
}

/** The country a typed name means exactly (any name or alias), or null. */
export function resolve(db, text) {
  const k = norm(text);
  if (!k) return null;
  const hit = db.index.find((e) => e.k === k);
  return hit ? hit.id : null;
}

/**
 * Up to [limit] countries for what's typed so far, best first: names that
 * start with it, then names with a word that does, then Hindi names and
 * aliases. Each is `{id, en, hi, via}` (`via`: the alias matched, if that
 * was how). Countries in [exclude] (already guessed) are left out.
 */
export function suggest(db, text, { exclude = [], limit = 6 } = {}) {
  const q = norm(text);
  if (!q) return [];
  const skip = new Set(exclude);
  const best = new Map();
  for (const e of db.index) {
    if (skip.has(e.id)) continue;
    let score;
    if (e.k === q) score = 0;
    else if (e.k.startsWith(q)) score = e.kind === 'alias' ? 3 : 1;
    else if (e.words.some((w) => w.startsWith(q))) score = e.kind === 'alias' ? 4 : 2;
    else continue;
    if (e.kind === 'hi') score += 0.5;
    const prev = best.get(e.id);
    if (!prev || score < prev.score) best.set(e.id, { score, e });
  }
  // Best match first; on a tie, countries that can be the answer before the rest, then A to Z.
  const country = (x) => db.byId.get(x.e.id);
  return [...best.values()]
    .sort((a, b) => a.score - b.score || (country(b).ans ? 1 : 0) - (country(a).ans ? 1 : 0) || country(a).en.localeCompare(country(b).en))
    .slice(0, limit)
    .map(({ e }) => {
      const c = db.byId.get(e.id);
      return { id: c.id, en: c.en, hi: c.hi ?? '', via: e.kind === 'alias' ? aliasLabel(db, e) : '' };
    });
}

function aliasLabel(db, entry) {
  for (const alias of Object.keys(db.data.alias ?? {})) if (norm(alias) === entry.k) return alias;
  return '';
}

/**
 * Checks a guess: `{ok: true, id}`, or `{ok: false, reason, message}` for
 * text that names no country we have, or one already guessed.
 */
export function checkGuess(db, text, guesses) {
  const id = resolve(db, text);
  if (!id) {
    return { ok: false, reason: 'unknown', message: norm(text) ? 'That’s not on our list of countries. Pick one from the list.' : 'Type a country’s name first.' };
  }
  if (guesses.includes(id)) return { ok: false, reason: 'repeat', message: `You’ve already guessed ${db.byId.get(id).en}.` };
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// Numbers.

/** [n] to two significant figures (38,412,345 → 38,000,000). */
export function round2(n) {
  if (!n) return 0;
  const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(n))) - 1);
  return Math.round(n / p) * p;
}

/** "8,611" (international grouping, as the geography pages show figures). */
export const grouped = (n) => Math.round(n).toLocaleString('en-US');

/** Two significant figures in words: 1,463,865,525 → "1.5 billion", 38,412,345 → "38 million", 796,682 → "800,000". */
export function aboutNumber(n) {
  const r = round2(n);
  const unit = (v, word) => `${Number((r / v).toPrecision(2))} ${word}`;
  if (r >= 1e9) return unit(1e9, 'billion');
  if (r >= 1e6) return unit(1e6, 'million');
  return grouped(r);
}

// ---------------------------------------------------------------------------
// Clues.

/** Regions whose names would give the answer away: the clue names the continent only. */
const CONTINENT_ONLY = new Set(['oceania.australia-and-new-zealand']);

/** The region's text: "Southern Asia", "Americas · Caribbean". */
export function regionText(db, region) {
  const continent = db.continents[region.split('.')[0]] ?? '';
  if (CONTINENT_ONLY.has(region)) return continent;
  const name = db.regions[region] ?? region;
  return name.includes(continent) || !continent ? name : `${continent} · ${name}`;
}

const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/**
 * Country [c]'s six clues, in [CLUE_ORDER]: `{kind, label, text}` (the
 * outline's text says what it is; the page draws it).
 */
export function cluesFor(db, c) {
  const borders = c.nb.length;
  const water =
    c.coast === 0
      ? `It’s landlocked: no sea coast. It borders ${borders} ${borders === 1 ? 'country' : 'countries'}.`
      : c.coast === 2
        ? 'The sea surrounds it: it has no land borders.'
        : `It has a sea coast and borders ${borders} ${borders === 1 ? 'country' : 'countries'}.`;
  const rivers = (c.rivers ?? []).slice(0, 2);
  return [
    { kind: 'region', label: 'Where', text: regionText(db, c.r) },
    { kind: 'people', label: 'People', text: `About ${aboutNumber(c.pop)} people` },
    { kind: 'area', label: 'Area', text: `About ${aboutNumber(c.area)} km²` },
    c.peak
      ? { kind: 'peak', label: 'Highest point', text: `${c.peak[0]}, ${grouped(c.peak[1])} m` }
      : { kind: 'forest', label: 'Forest', text: `Forests cover ${forestText(c.forest)} of its land` },
    { kind: 'water', label: 'Coast and rivers', text: rivers.length ? `${water} Long ${rivers.length === 1 ? 'river' : 'rivers'}: ${list(rivers)}.` : water },
    { kind: 'outline', label: 'Outline', text: 'Its outline (not to scale)' },
  ];
}

/** 244 (tenths of a percent) → "24%"; under 1% → "0.4%". */
export function forestText(pct10) {
  if (pct10 == null) return 'an unknown share';
  return pct10 < 10 ? `${(pct10 / 10).toFixed(1)}%` : `${Math.round(pct10 / 10)}%`;
}

/** How many clues show after [wrong] wrong guesses (1 to 6). */
export const cluesShown = (wrong) => Math.min(MAX_GUESSES, 1 + wrong);

// ---------------------------------------------------------------------------
// Feedback on a wrong guess.

/**
 * How guess [g] compares with answer [a]: `region` 'same' (same region),
 * 'continent' (same continent) or 'other'; `people` and `area` 'more' (the
 * answer has more), 'fewer' or 'same', or null when either figure is
 * missing (then nothing is said about it).
 */
export function feedback(g, a) {
  const cmp = (x, y) => (typeof x !== 'number' || typeof y !== 'number' ? null : y > x ? 'more' : y < x ? 'fewer' : 'same');
  return {
    region: g.r === a.r ? 'same' : g.r.split('.')[0] === a.r.split('.')[0] ? 'continent' : 'other',
    people: cmp(g.pop, a.pop),
    area: cmp(g.area, a.area),
  };
}

/** The words for a feedback row (icon + text; never colour alone); null for a comparison left out. */
export function feedbackText(f) {
  return {
    region: { same: ['✓', 'Same region'], continent: ['≈', 'Same continent'], other: ['✗', 'Other continent'] }[f.region],
    people: { more: ['↑', 'More people'], fewer: ['↓', 'Fewer people'], same: ['=', 'Same people'] }[f.people] ?? null,
    area: { more: ['↑', 'Bigger'], fewer: ['↓', 'Smaller'], same: ['=', 'Same size'] }[f.area] ?? null,
  };
}

// ---------------------------------------------------------------------------
// A game.

/**
 * The state of a game from its guesses (ids): `{won, lost, done, wrong,
 * clues}`. Guesses after the end are ignored.
 */
export function play(answerId, guesses) {
  const used = [];
  for (const g of guesses) {
    if (used.length >= MAX_GUESSES || used.at(-1) === answerId) break;
    used.push(g);
  }
  const won = used.at(-1) === answerId;
  const wrong = used.length - (won ? 1 : 0);
  const lost = !won && used.length >= MAX_GUESSES;
  return { guesses: used, won, lost, done: won || lost, wrong, clues: cluesShown(wrong) };
}

/** The score: guesses used when found (1–6), 7 when not. */
export const scoreOf = (game) => (game.won ? game.guesses.length : MAX_GUESSES + 1);

/** One square per guess: 🟥 wrong, 🟩 right, ⬜ unused. */
export function gridOf(game) {
  const squares = game.guesses.map((_, i) => (game.won && i === game.guesses.length - 1 ? '🟩' : '🟥'));
  while (squares.length < MAX_GUESSES) squares.push('⬜');
  return squares.join('');
}

/** "Mystery Country #12 · 3/6", the squares, the link. Never the country. */
export function shareFor(n, game) {
  return shareText({
    title: `${TITLE} #${n} · ${game.won ? game.guesses.length : 'X'}/${MAX_GUESSES}`,
    grid: gridOf(game),
    path: puzzlePath(ID),
  });
}

/** The distribution's buckets for the stats: guesses 1–6 and ✗. */
export const DIST_LABELS = ['1', '2', '3', '4', '5', '6', '✗'];
export const bucketOf = (entry) => (entry.won ? String(entry.score) : '✗');

/** The page's links for country [c]. */
export const pageLink = (c) => `/geography/${c.slug}/`;
export const mapLink = (c) => `/play/#/geography/${c.id}`;
