// Higher or Lower: Countries. The rounds (pairs far enough apart, getting
// closer), the categories, scoring and the share text. No DOM (Node's
// tests import it). The data is ../data/countries.json.
import { dailyRng, puzzlePath, shareText } from '../kit/core.js';

export const ID = 'higher-lower';
export const TITLE = 'Higher or Lower';
export const ROUNDS = 10;
export const WIN_AT = 8;
export const DATA_URL = '/puzzles/data/countries.json';

/** Two values closer than this (bigger ÷ smaller) are never paired: no near-ties. */
export const MIN_RATIO = 1.15;

/** International grouping, as the geography pages show figures. */
export const grouped = (n) => Math.round(n).toLocaleString('en-US');

/** [n] to three significant figures in words: "1.46 billion", "213 million", "797,000". */
export function figure(n) {
  if (n >= 1e9) return `${Number((n / 1e9).toPrecision(3))} billion`;
  if (n >= 1e6) return `${Number((n / 1e6).toPrecision(3))} million`;
  if (n >= 1000) return grouped(Number(n.toPrecision(3)));
  return grouped(n);
}

/** 244 (tenths of a percent) → "24.4%". */
export const percent = (pct10) => `${(pct10 / 10).toFixed(1)}%`;

/**
 * The categories: what's compared, the question, and how a value reads.
 * `value(c)` is null where the data has none (the country sits that one out).
 */
export const CATEGORIES = {
  people: {
    label: 'People',
    question: 'More or fewer people?',
    value: (c) => c.pop ?? null,
    text: (v) => `${figure(v)} people`,
    more: 'more people',
    less: 'fewer people',
  },
  area: {
    label: 'Area',
    question: 'Bigger or smaller?',
    value: (c) => c.area ?? null,
    text: (v) => `${figure(v)} km²`,
    more: 'more land',
    less: 'less land',
  },
  peak: {
    label: 'Highest point',
    question: 'Is its highest point higher or lower?',
    value: (c) => c.peak?.[1] ?? null,
    text: (v) => `${grouped(v)} m`,
    note: (c) => c.peak?.[0] ?? '',
    more: 'a higher highest point',
    less: 'a lower highest point',
  },
  forest: {
    label: 'Forest',
    question: 'A bigger or smaller share of forest?',
    value: (c) => c.forest ?? null,
    text: (v) => `${percent(v)} forest`,
    note: () => 'of its land',
    more: 'a bigger share of forest',
    less: 'a smaller share of forest',
  },
};
export const CATEGORY_IDS = Object.keys(CATEGORIES);

/** The countries in play: the well-known ones (Mystery Country's answers). */
export const poolOf = (data) => data.countries.filter((c) => c.ans);

/** Bigger ÷ smaller (Infinity when one is 0). */
export function ratio(a, b) {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return lo <= 0 ? (hi > 0 ? Infinity : 1) : hi / lo;
}

/**
 * How far apart two values of [cat] feel (bigger ÷ smaller): forest shares
 * count 5 points more each, so 0% against 3% isn't "far apart".
 */
export const apart = (cat, a, b) => (cat === 'forest' ? ratio(a + 50, b + 50) : ratio(a, b));

/** Whether two values of [cat] are far enough apart to ask about (forest: also 2 points apart). */
export const farEnough = (cat, a, b) => apart(cat, a, b) >= MIN_RATIO && (cat !== 'forest' || Math.abs(a - b) >= 20);

/** How far apart round [k]'s values are (bigger ÷ smaller): far first, closer as the run goes on. */
export function band(k) {
  if (k < 2) return [3, Infinity];
  if (k < 4) return [2, 4];
  if (k < 6) return [1.5, 2.5];
  if (k < 8) return [1.3, 1.8];
  return [MIN_RATIO, 1.5];
}

/**
 * Round [k] after country [cur]: a category [cur] has a value for (not
 * [prevCat] when another will do) and a second country from [pool], not in
 * [recent], its value in the round's band. `answer` is 'higher' or 'lower'.
 */
export function nextRound(r, pool, cur, k, prevCat = null, recent = []) {
  const usable = CATEGORY_IDS.filter((id) => CATEGORIES[id].value(cur) != null);
  const fresh = usable.filter((id) => id !== prevCat);
  const cat = r.pick(fresh.length ? fresh : usable);
  const value = CATEGORIES[cat].value;
  const a = value(cur);
  const ok = pool.filter((c) => c.id !== cur.id && !recent.includes(c.id) && value(c) != null && farEnough(cat, a, value(c)));
  const [lo, hi] = band(k);
  const inBand = ok.filter((c) => apart(cat, a, value(c)) >= lo && apart(cat, a, value(c)) <= hi);
  const wider = ok.filter((c) => apart(cat, a, value(c)) >= lo);
  const b = r.pick(inBand.length ? inBand : wider.length ? wider : ok);
  return { k, cat, a: cur, b, answer: value(b) > a ? 'higher' : 'lower' };
}

/** [count] rounds from generator [r]: each round's second country is the next round's first. */
export function makeRounds(r, pool, count) {
  let cur = r.pick(pool);
  const seen = [cur.id];
  const out = [];
  let prev = null;
  for (let k = 0; k < count; k++) {
    const round = nextRound(r, pool, cur, k, prev, seen.slice(-14));
    out.push(round);
    seen.push(round.b.id);
    prev = round.cat;
    cur = round.b;
  }
  return out;
}

/** The daily's ten rounds for local date [key] (the same for everyone). */
export const dailyRounds = (pool, key) => makeRounds(dailyRng(ID, key), pool, ROUNDS);

/** Right or wrong for each answer given ('higher' / 'lower'), and the score. */
export function scoreOf(rounds, picks) {
  const marks = picks.slice(0, rounds.length).map((p, i) => p === rounds[i].answer);
  return { marks, score: marks.filter(Boolean).length, done: picks.length >= rounds.length };
}

/** 🟩 right, 🟥 wrong. */
export const gridOf = (marks) => marks.map((m) => (m ? '🟩' : '🟥')).join('');

/** "Higher or Lower #12 · 8/10", the marks, the link. */
export const shareDaily = (n, marks) =>
  shareText({ title: `${TITLE} #${n} · ${marks.filter(Boolean).length}/${ROUNDS}`, grid: gridOf(marks), path: puzzlePath(ID) });

/** An endless run's share, with a "beat my score" link. */
export const shareEndless = (run) =>
  shareText({ title: TITLE, lines: [`${run} in a row in endless mode. Can you beat it?`], path: `${puzzlePath(ID)}#beat=${run}` });

/** The words for a round's result: "Brazil has 213 million people." */
export function revealText(round) {
  const cat = CATEGORIES[round.cat];
  const v = cat.value(round.b);
  const note = round.cat === 'peak' ? ` (${cat.note(round.b)})` : '';
  return `${round.b.en}: ${cat.text(v)}${note}, ${round.answer === 'higher' ? cat.more : cat.less} than ${round.a.en}.`;
}

/** The distribution's buckets for the stats: 0–10 right, grouped. */
export const DIST_LABELS = ['10', '9', '8', '7', '6', '0–5'];
export const bucketOf = (entry) => (entry.score >= 6 ? String(entry.score) : '0–5');
