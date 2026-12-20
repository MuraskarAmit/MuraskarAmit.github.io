// Make Me Smarter daily puzzles: the shared kit's DOM-free part.
// Plain ES module, no dependencies; Node's test runner imports it too.
// The contract is puzzles/README.md: change it there first.

/** Puzzle #1's local date. Shares quote puzzle numbers: never change it after launch. */
export const EPOCH = '2026-12-20';

/** The site, for links in shares. */
export const SITE = 'https://makemesmarter.in';

/** The puzzles, in the order the hub and "More puzzles" list them. */
export const PUZZLES = [
  { id: 'target', name: 'Target', blurb: 'Reach the number with + − × ÷', accent: '--c-math' },
  { id: 'mystery-country', name: 'Mystery Country', blurb: 'Guess the country from its clues', accent: '--c-geo' },
  { id: 'higher-lower', name: 'Higher or Lower', blurb: 'Which country has more?', accent: '--c-gk' },
  { id: 'grid-recall', name: 'Grid Recall', blurb: 'Remember the squares that light up', accent: '--c-memory' },
  { id: 'number-hunt', name: 'Number Hunt', blurb: 'Tap 1 to 25 in order, fast', accent: '--c-reasoning' },
];

export const puzzlePath = (id) => `/puzzles/${id}/`;

const pad2 = (n) => String(n).padStart(2, '0');

/** The local date of [d] as `yyyy-mm-dd`. Puzzles change at the player's midnight. */
export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function utcDays(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function keyOfUtcDays(days) {
  const d = new Date(days * 86400000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** [key] moved by [delta] days. */
export const addDays = (key, delta) => keyOfUtcDays(utcDays(key) + delta);

/** The puzzle number of [key]: 1 on [EPOCH]. Before it, 0 or less. */
export const dayNumber = (key = dateKey()) => utcDays(key) - utcDays(EPOCH) + 1;

/** The date of puzzle number [n]. */
export const keyForDay = (n) => keyOfUtcDays(utcDays(EPOCH) + n - 1);

/** Milliseconds until the next local midnight (daylight-saving safe). */
export function msUntilMidnight(now = new Date()) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(0, next.getTime() - now.getTime());
}

// ---------------------------------------------------------------------------
// Seeded random numbers. 32-bit integer maths only (Math.imul, >>> 0), so
// every browser and Node give the same sequence: everyone gets the same puzzle.

/** A 32-bit hash of [str] (FNV-1a, then murmur3's finaliser). */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * A seeded generator (mulberry32). [seed] is a string (hashed) or a number.
 * Never use Math.random() for anything a daily puzzle depends on.
 */
export function rng(seed) {
  let a = (typeof seed === 'string' ? hashString(seed) : seed) | 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const float = () => next() / 4294967296;
  const int = (n) => Math.floor(float() * n);
  return {
    /** A uint32. */
    next,
    /** In [0, 1). */
    float,
    /** An integer in [0, n). */
    int,
    /** An integer in [lo, hi], both included. */
    range: (lo, hi) => lo + int(hi - lo + 1),
    pick: (list) => list[int(list.length)],
    /** A shuffled copy (Fisher–Yates). */
    shuffle: (list) => {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

/** The generator for [puzzleId]'s puzzle on local date [key]. */
export const dailyRng = (puzzleId, key) => rng(`${puzzleId}:${key}`);

/**
 * The item for day [n] from [list], going through the whole list in a fixed
 * shuffled order before any item comes back; each round has its own order.
 */
export function cycleItem(puzzleId, list, n) {
  const len = list.length;
  const i = ((n - 1) % len + len) % len;
  const round = Math.floor((n - 1) / len);
  return rng(`${puzzleId}:round:${round}`).shuffle(list)[i];
}

// ---------------------------------------------------------------------------
// Saved state: localStorage `mms.puzzles.<id>`, schema in puzzles/README.md.
// The game (Flutter) reads `lastPlayed` and `days` too: keep the shape.

export const STORAGE_PREFIX = 'mms.puzzles.';

export const emptyState = () => ({ v: 1, days: {}, best: {}, lastPlayed: null });

function storageOrNull(storage) {
  try {
    return storage ?? globalThis.localStorage ?? null;
  } catch {
    return null; // Access can throw (blocked storage).
  }
}

/** [id]'s saved state, or an empty one when there is none or it is unreadable. */
export function loadState(id, storage) {
  const state = readState(id, storage);
  noteSeen(id, state.days);
  return state;
}

function readState(id, storage) {
  try {
    const raw = storageOrNull(storage)?.getItem(STORAGE_PREFIX + id);
    const state = raw ? JSON.parse(raw) : null;
    if (state && state.v === 1 && state.days && typeof state.days === 'object') {
      state.best ??= {};
      state.lastPlayed ??= null;
      return state;
    }
  } catch {
    // Fall through: start afresh rather than fail.
  }
  return emptyState();
}

// The finish times (`at`) of the days this page has read or written. A day
// stored as done with a finish time not in here was finished in another tab.
const seen = new Set();
const seenId = (id, key, at) => `${id}\n${key}\n${at}`;
function noteSeen(id, days, keys = Object.keys(days ?? {})) {
  for (const k of keys) if (days[k]?.at != null) seen.add(seenId(id, k, days[k].at));
}

/** What the page sets (ui.js `mount`): `onStale(id, keys)` when another tab finished a day first. */
export const hooks = { onStale: null };

/**
 * The stored state joined with this page's copy, so that a save never loses
 * what another tab saved meanwhile:
 * - days only in storage stay (a tab left open since yesterday keeps today's);
 * - a day stored as done by another run (a finish time this page has not
 *   seen: [isSeen]) stays as stored, and its key is listed in `stale`; so
 *   does a finished day this copy would make unfinished (a finished daily
 *   never goes back);
 * - other days take this page's copy;
 * - bests keep the better value (`time`: the lower; other numbers: the higher);
 *   `lastPlayed` the later date; other fields this page's copy.
 */
export function mergeStates(stored, mine, isSeen = () => false) {
  const days = { ...stored.days };
  const stale = [];
  for (const [k, d] of Object.entries(mine.days ?? {})) {
    const s = stored.days?.[k];
    if (s?.done && (!d?.done || (s.at !== d.at && !isSeen(k, s.at)))) stale.push(k);
    else days[k] = d;
  }
  const best = { ...(stored.best ?? {}) };
  for (const [k, v] of Object.entries(mine.best ?? {})) {
    const s = best[k];
    best[k] = typeof v === 'number' && typeof s === 'number' ? (k === 'time' ? Math.min(s, v) : Math.max(s, v)) : v;
  }
  const lastPlayed = [stored.lastPlayed, mine.lastPlayed].filter(Boolean).sort().pop() ?? null;
  return { merged: { ...stored, ...mine, days, best, lastPlayed }, stale };
}

/**
 * Saves [state], joined with what is stored now (`mergeStates`: another tab
 * may have saved since this page loaded). [state] then holds the joined days
 * and bests, except a day another tab finished first: the page keeps its own
 * copy of that one, storage keeps the other tab's, and `hooks.onStale` is
 * called. False when the browser refuses (private mode, full, no storage).
 */
export function saveState(id, state, storage) {
  try {
    const store = storageOrNull(storage);
    if (!store) return false;
    const { merged, stale } = mergeStates(readState(id, storage), state, (k, at) => seen.has(seenId(id, k, at)));
    store.setItem(STORAGE_PREFIX + id, JSON.stringify(merged));
    const mine = Object.keys(state.days ?? {}).filter((k) => !stale.includes(k));
    noteSeen(id, merged.days, mine);
    state.days = { ...merged.days, ...Object.fromEntries(stale.map((k) => [k, state.days[k]])) };
    state.best = merged.best;
    state.lastPlayed = merged.lastPlayed;
    if (stale.length) hooks.onStale?.(id, stale);
    return true;
  } catch {
    return false;
  }
}

/**
 * Merges [entry] into the day [key] of [state] (returns [state]).
 * A finished entry (`done: true`) also moves `lastPlayed` (see `markPlayed`).
 */
export function recordDay(state, key, entry, today = dateKey()) {
  state.days[key] = { ...(state.days[key] ?? {}), ...entry };
  if (entry.done) markPlayed(state, key, today);
  return state;
}

/**
 * Notes a finished game (any mode, endless runs too) in `lastPlayed`: the
 * later of the puzzle's date [key] and [today], so a puzzle begun before
 * midnight and finished after it counts for the new day (the game's goal
 * "Play a puzzle" reads it).
 */
export function markPlayed(state, key = dateKey(), today = dateKey()) {
  const k = key > today ? key : today;
  if (!state.lastPlayed || state.lastPlayed < k) state.lastPlayed = k;
  return state;
}

/**
 * Played, won, streaks. The streak counts days in a row with the daily
 * puzzle finished (won or not), ending today, or yesterday while today's is
 * still to play: friendlier than losing it on a hard day.
 */
export function stats(state, today = dateKey()) {
  const finished = Object.keys(state.days)
    .filter((k) => k <= today && state.days[k]?.done)
    .sort();
  const won = finished.filter((k) => state.days[k].won).length;
  let current = 0;
  let k = state.days[today]?.done ? today : addDays(today, -1);
  while (state.days[k]?.done) {
    current++;
    k = addDays(k, -1);
  }
  let best = 0;
  let run = 0;
  let prev = null;
  for (const key of finished) {
    run = prev && addDays(prev, 1) === key ? run + 1 : 1;
    best = Math.max(best, run);
    prev = key;
  }
  return {
    played: finished.length,
    won,
    winPct: finished.length ? Math.round((100 * won) / finished.length) : 0,
    current,
    best,
    doneToday: Boolean(state.days[today]?.done),
  };
}

/**
 * Counts finished days per bucket: [bucketOf] maps a day entry to a bucket
 * label or null (left out). Returns [[label, count]] in [labels] order.
 */
export function distribution(state, labels, bucketOf) {
  const counts = new Map(labels.map((l) => [l, 0]));
  for (const entry of Object.values(state.days)) {
    if (!entry?.done) continue;
    const label = bucketOf(entry);
    if (counts.has(label)) counts.set(label, counts.get(label) + 1);
  }
  return labels.map((l) => [l, counts.get(l)]);
}

// ---------------------------------------------------------------------------
// Text.

/**
 * A share: "Target #12", the result lines, the no-spoiler grid, the link.
 * [path] is the puzzle's own path (e.g. puzzlePath('target')), plus an
 * optional `#beat=…` for "beat my score" links.
 */
export function shareText({ title, number, lines = [], grid = '', path }) {
  const head = number ? `${title} #${number}` : title;
  return [head, ...lines, grid, `${SITE}${path}`].filter((s) => s !== '' && s != null).join('\n');
}

/** 65 s → "1:05"; under a minute with tenths → "18.4 s". */
export function formatDuration(ms, { tenths = false } = {}) {
  if (tenths && ms < 60000) return `${(Math.round(ms / 100) / 10).toFixed(1)} s`;
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
}

/** A countdown: "4:05:09". */
export function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  return `${h}:${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`;
}

/** "Sat 21 Dec" for [key] (English, as the site is). */
export function formatDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${days[date.getUTCDay()]} ${d} ${months[m - 1]}`;
}

/** Reads `#beat=<n>` (a friend's score from a shared link), or null. */
export function beatFromHash(hash = globalThis.location?.hash ?? '') {
  const m = /(?:^#|&)beat=(\d{1,7}(?:\.\d{1,2})?)(?:&|$)/.exec(hash);
  return m ? Number(m[1]) : null;
}
