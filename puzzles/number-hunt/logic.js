// Number Hunt: tap the numbers 1 to 25 in order on a shuffled grid, against
// the clock. Everything but the DOM: layouts, a run's rules, the timing, the
// share. Tested in Node (logic.test.js); the page's code is number-hunt.js.
import { dailyRng, formatDuration, puzzlePath, rng, shareText } from '../kit/core.js';

export const ID = 'number-hunt';
export const NAME = 'Number Hunt';
export const SIZE = 5;
export const COUNT = SIZE * SIZE;
/** A wrong tap adds this to the time. */
export const PENALTY_MS = 1000;

/** A layout: the numbers 1–25 in a shuffled order (row by row), from generator [r]. */
export const makeLayout = (r) => r.shuffle(Array.from({ length: COUNT }, (_, i) => i + 1));

/** The daily layout on local date [key]: the same for everyone. */
export const dailyLayout = (key) => makeLayout(dailyRng(ID, key));

/** A practice layout from a random [seed] (a uint32). */
export const practiceLayout = (seed) => makeLayout(rng(seed));

// ---------------------------------------------------------------------------
// A run.

export const newHunt = (layout) => ({ layout, next: 1, misses: 0, done: false });

/**
 * A tap on the square showing [value]:
 * - 'found': the number to find (the next one comes up);
 * - 'done': 25, the last one;
 * - 'miss': any other number still to find (+1 s);
 * - 'ignored': a number already found (a double tap costs nothing), or the run is over.
 */
export function tapNumber(hunt, value) {
  if (hunt.done) return 'ignored';
  if (value === hunt.next) {
    hunt.next += 1;
    if (hunt.next <= COUNT) return 'found';
    hunt.done = true;
    return 'done';
  }
  if (value < hunt.next) return 'ignored';
  hunt.misses += 1;
  return 'miss';
}

/** The time that counts (whole ms): the clock plus a second for each miss. */
export const totalMs = (elapsedMs, misses) => Math.round(elapsedMs) + misses * PENALTY_MS;

// ---------------------------------------------------------------------------
// Today's run, saved as it goes: a reload carries on with the clock still
// running, never starts afresh (puzzles/README.md, "One daily per date").

/**
 * A daily run whose numbers first showed longer ago than this has been left:
 * it ends as it stands (on return, or on the open page once the clock gets
 * there) instead of carrying on.
 */
export const DAILY_LIMIT_MS = 30 * 60 * 1000;

/**
 * Today's day entry while the run goes on: [startedAt] is when its numbers
 * first showed (wall clock, `Date.now()`; null during the 3-2-1 count, when
 * nothing has shown yet), then the numbers found so far and the misses.
 */
export function progressEntry(hunt, { n, startedAt = null }) {
  return { n, done: false, started: true, ...(startedAt ? { startedAt } : {}), found: hunt.next - 1, misses: hunt.misses };
}

/**
 * Today's day entry once the run is over at [at] (wall clock): all 25 found
 * (`won`) in [ms] with the misses, or (`won: false`) a run left for longer
 * than DAILY_LIMIT_MS, ended as it stood: its numbers found, its misses and
 * the clock as it stood in `score`.
 */
export function finishedEntry(hunt, { n, startedAt, ms, at }) {
  return { n, done: true, started: true, won: hunt.done, score: ms, misses: hunt.misses, found: hunt.next - 1, startedAt, at };
}

/**
 * Today's run from its saved day entry [day] on [layout], at wall-clock time
 * [now]: null when there is nothing to carry on (not begun, finished, or left
 * during the count before any number showed: Start again), else
 * `{ hunt, startedAt, elapsed, timedOut }`: the clock counts from the saved
 * start, so time away counts, and the misses still add their seconds;
 * `timedOut` when that start is more than DAILY_LIMIT_MS ago.
 */
export function resumeHunt(day, layout, now = Date.now()) {
  const startedAt = Number(day?.startedAt);
  if (!day?.started || day.done || !(startedAt > 0)) return null;
  const hunt = newHunt(layout);
  hunt.next = Math.min(COUNT - 1, Math.max(0, Math.floor(Number(day.found)) || 0)) + 1;
  hunt.misses = Math.max(0, Math.floor(Number(day.misses)) || 0);
  const elapsed = Math.max(0, now - startedAt);
  return { hunt, startedAt, elapsed, timedOut: elapsed > DAILY_LIMIT_MS };
}

/** "21.4 s" (or "1:05" from a minute). */
export const formatTime = (ms) => formatDuration(ms, { tenths: true });

const DEVANAGARI = '०१२३४५६७८९';

/** [n] in Devanagari digits: 25 → "२५". */
export const toDevanagari = (n) => String(n).replace(/\d/g, (d) => DEVANAGARI[d]);

/** [n] as shown in a grid of [digits] ('latin' or 'deva'). */
export const numberText = (n, digits = 'latin') => (digits === 'deva' ? toDevanagari(n) : String(n));

// ---------------------------------------------------------------------------
// Results.

export const missLine = (misses) => (misses === 0 ? 'No misses' : `${misses} ${misses === 1 ? 'miss' : 'misses'} (+${misses} s)`);

/**
 * A time in a "beat me" link, in seconds as it is shown: to the tenth under a
 * minute ("21.4"), whole seconds from a minute ("65"), so the friend sees the
 * same time (formatTime rounds those to the second).
 */
export const beatValue = (ms) => String(ms < 60000 ? Math.round(ms / 100) / 10 : Math.round(ms / 1000));

/** "Number Hunt #12 · ⏱ 21.4 s" (no number before puzzle #1). */
export const shareTitle = (n, ms) => `${NAME}${n > 0 ? ` #${n}` : ''} · ⏱ ${formatTime(ms)}`;

/** The share for daily puzzle [n]: the time, the misses, a link asking a friend to beat it. */
export function shareFor({ n, ms, misses }) {
  return shareText({ title: shareTitle(n, ms), lines: [missLine(misses)], path: `${puzzlePath(ID)}#beat=${beatValue(ms)}` });
}

/** The share of a daily run that ended unfinished (left too long): how far it got, no time to beat. */
export function shareForUnfinished({ n, found }) {
  return shareText({ title: `${NAME}${n > 0 ? ` #${n}` : ''} · ${found} of ${COUNT}`, path: puzzlePath(ID) });
}

/** The stats' buckets of daily times. */
export const TIME_BUCKETS = ['< 20 s', '20–30 s', '30–45 s', '45 s +'];

/** The bucket of a time, as shown (to the tenth: 19.96 s shows as 20.0 s, so it is 20–30 s). */
export function timeBucket(ms) {
  const s = Math.round(ms / 100) / 10;
  if (s < 20) return TIME_BUCKETS[0];
  if (s < 30) return TIME_BUCKETS[1];
  if (s < 45) return TIME_BUCKETS[2];
  return TIME_BUCKETS[3];
}

/** A finished day's time bucket; null (left out) for a run that ended unfinished. */
export const dayBucket = (day) => (day?.won === false ? null : timeBucket(Number(day?.score) || 0));

/** The times of the finished daily runs (not those that ended unfinished). */
const dailyTimes = (state, beforeKey) =>
  Object.entries(state.days)
    .filter(([k, day]) => day?.done && day.won !== false && Number(day.score) > 0 && (!beforeKey || k < beforeKey))
    .map(([, day]) => Number(day.score));

/** The fastest finished daily in [state] (optionally before date [beforeKey]), in ms, or null. */
export function bestDailyTime(state, beforeKey) {
  const times = dailyTimes(state, beforeKey);
  return times.length ? Math.min(...times) : null;
}

/** The average finished daily (ms), or null. */
export function averageDailyTime(state) {
  const times = dailyTimes(state);
  return times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;
}

/** The fastest run of any kind: daily or practice (`best.time`), or null. */
export function bestTime(state) {
  const times = [bestDailyTime(state), Number(state.best?.time) || null].filter((t) => t != null);
  return times.length ? Math.min(...times) : null;
}
