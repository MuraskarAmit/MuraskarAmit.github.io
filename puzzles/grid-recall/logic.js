// Grid Recall: squares light up for a moment, then the player taps them back.
// Everything but the DOM: the levels, the patterns, a run's rules, the share.
// Tested in Node (logic.test.js); the page's code is grid-recall.js.
import { dailyRng, puzzlePath, rng, shareText } from '../kit/core.js';

export const ID = 'grid-recall';
export const NAME = 'Grid Recall';
export const LIVES = 3;

/**
 * Levels 1–15 as [grid size, lit squares]: more squares, then a bigger grid,
 * up to 6×6 with 14. Past level 15 the grid stays 6×6 with 14 squares and
 * they show a little more briefly at each level.
 */
export const LEVELS = [
  [3, 3], [3, 4],
  [4, 4], [4, 5], [4, 6],
  [5, 6], [5, 7], [5, 8], [5, 9],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
];

/** The shortest show time (ms), reached at level 29. */
export const MIN_SHOW_MS = 1100;

/**
 * Level [level]'s grid size, number of lit squares and how long they show
 * (ms): 1.16 s for 3 squares up to 2.48 s for 14, a little more for each.
 */
export function levelSpec(level) {
  const last = LEVELS.length;
  const [size, count] = LEVELS[Math.min(Math.max(level, 1), last) - 1];
  const past = Math.max(0, level - last);
  return { level, size, count, showMs: Math.max(MIN_SHOW_MS, 800 + 120 * count - 100 * past) };
}

/** [count] different squares of a [size]×[size] grid (indexes row by row, sorted), from generator [r]. */
export function makePattern(r, size, count) {
  const all = Array.from({ length: size * size }, (_, i) => i);
  return r.shuffle(all).slice(0, count).sort((a, b) => a - b);
}

const samePattern = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * A run's patterns: source(level, attempt), attempt 0 first, then 1 and 2
 * (a new pattern after each lost life; three lives make three at most).
 * They are made level by level from generator [r], three per level, so a
 * level's patterns never depend on how the player got there: on the same day
 * everyone sees the same ones. The tries at a level all differ.
 */
export function patternSource(r) {
  const levels = [];
  return (level, attempt = 0) => {
    while (levels.length < level) {
      const { size, count } = levelSpec(levels.length + 1);
      const tries = [];
      while (tries.length < LIVES) {
        const p = makePattern(r, size, count);
        if (!tries.some((t) => samePattern(t, p))) tries.push(p);
      }
      levels.push(tries);
    }
    return levels[level - 1][Math.min(Math.max(attempt, 0), LIVES - 1)];
  };
}

/** The daily run's patterns on local date [key]: the same for everyone. */
export const dailyPatterns = (key) => patternSource(dailyRng(ID, key));

/** A practice run's patterns from a random [seed] (a uint32). */
export const practicePatterns = (seed) => patternSource(rng(seed));

/** "Row 2, column 3" for square [cell] of a [size]×[size] grid. */
export const cellLabel = (cell, size) => `Row ${Math.floor(cell / size) + 1}, column ${(cell % size) + 1}`;

// ---------------------------------------------------------------------------
// A run: levels one after another until the lives run out.

/** A new run at level 1. `passed` (the score) is the highest level passed. */
export function newRun() {
  return { level: 1, attempt: 0, lives: LIVES, passed: 0, found: [], lost: [], roundOver: false, over: false };
}

/**
 * A tap on square [cell] while [pattern] is being recalled:
 * - 'found': one of the lit squares;
 * - 'repeat': one already found (nothing happens);
 * - 'complete': the last lit square, so the level is passed;
 * - 'wrong': a square that wasn't lit: a life is lost (`over` when none are left);
 * - 'ignored': the round or the run is over.
 */
export function tapCell(run, pattern, cell) {
  if (run.over || run.roundOver) return 'ignored';
  if (run.found.includes(cell)) return 'repeat';
  if (pattern.includes(cell)) {
    run.found.push(cell);
    if (run.found.length < pattern.length) return 'found';
    run.passed = run.level;
    run.roundOver = true;
    return 'complete';
  }
  run.lives -= 1;
  run.lost.push(run.level);
  run.roundOver = true;
  if (run.lives <= 0) run.over = true;
  return 'wrong';
}

/** After a round: the next level once one is passed, else a new pattern at the same level. */
export function nextRound(run) {
  if (run.over) return run;
  if (run.passed === run.level) {
    run.level += 1;
    run.attempt = 0;
  } else {
    run.attempt += 1;
  }
  run.found = [];
  run.roundOver = false;
  return run;
}

// ---------------------------------------------------------------------------
// Today's run, saved as it goes: a reload carries on, never starts afresh
// (puzzles/README.md, "One daily per date").

/**
 * What a daily run saves between moves: the level to play (a round just
 * passed is saved as the next level), the lives left, the levels where a
 * life went, and [inRound] once a round's squares have shown (until its
 * end): a reload then counts that round as a miss (resumeRun).
 */
export function runProgress(run, inRound = false) {
  const level = run.roundOver && run.passed === run.level ? run.level + 1 : run.level;
  return { level, lives: run.lives, lost: [...run.lost], inRound: Boolean(inRound) && !run.roundOver };
}

/**
 * Today's day entry for [run] (n: the puzzle number): its progress while it
 * goes on, the result (`done`, `score`, `grid`, finish time [at]) once over.
 */
export function dayEntry(run, { n, inRound = false, at = Date.now() }) {
  const progress = runProgress(run, inRound);
  if (!run.over) return { n, done: false, started: true, ...progress };
  return { n, done: true, started: true, won: true, score: run.passed, grid: shareGrid(run.passed), at, ...progress };
}

/**
 * Today's run where a saved day entry [day] left it. The tries made at the
 * level come from `lost` (a level's patterns are fixed per try, so carrying
 * on is fair). A round under way when the page went (`inRound`) counts as a
 * miss: a life goes and the level's next pattern comes up, or the run is
 * over at the level reached when that was the last life. Returns
 * `{ run, missed }`; save the run again at once, so the miss counts once.
 */
export function resumeRun(day) {
  const run = newRun();
  const level = Math.max(1, Math.floor(Number(day?.level)) || 1);
  const lost = (Array.isArray(day?.lost) ? day.lost : []).filter((l) => Number.isInteger(l) && l >= 1 && l <= level).slice(0, LIVES);
  Object.assign(run, { level, passed: level - 1, lost, lives: LIVES - lost.length, attempt: lost.filter((l) => l === level).length });
  const missed = Boolean(day?.inRound) && run.lives > 0;
  if (missed) {
    run.lives -= 1;
    run.lost.push(level);
    run.attempt += 1;
  }
  if (run.lives <= 0) {
    run.over = true;
    run.roundOver = true;
  }
  return { run, missed };
}

// ---------------------------------------------------------------------------
// Results.

/** At most this many squares in a share (three rows, then "+N"). */
export const SHARE_CAP = 15;

/** A 🟩 per level passed, in rows of five (easy to count; no odd wrapping), at most [SHARE_CAP]. */
export function shareGrid(passed) {
  let out = '';
  for (let i = 0; i < Math.min(passed, SHARE_CAP); i++) out += (i > 0 && i % 5 === 0 ? '\n' : '') + '🟩';
  if (passed > SHARE_CAP) out += ` +${passed - SHARE_CAP}`;
  return out;
}

/** "Grid Recall #12 · level 9" (no number before puzzle #1). */
export const shareTitle = (n, level) => `${NAME}${n > 0 ? ` #${n}` : ''} · level ${level}`;

/** The share for daily puzzle [n] with [level] passed; the link asks a friend to beat it. */
export function shareFor({ n, level }) {
  return shareText({
    title: shareTitle(n, level),
    grid: shareGrid(level),
    path: puzzlePath(ID) + (level > 0 ? `#beat=${level}` : ''),
  });
}

/** The stats' buckets of daily levels. */
export const LEVEL_BUCKETS = ['0–3', '4–6', '7–9', '10–12', '13+'];

export function levelBucket(level) {
  if (level <= 3) return '0–3';
  if (level <= 6) return '4–6';
  if (level <= 9) return '7–9';
  if (level <= 12) return '10–12';
  return '13+';
}

/** The best level of the finished daily runs in [state] (optionally before date [beforeKey]), or null. */
export function bestDaily(state, beforeKey) {
  let best = null;
  for (const [k, day] of Object.entries(state.days)) {
    if (!day?.done || (beforeKey && k >= beforeKey)) continue;
    const score = Number(day.score) || 0;
    if (best === null || score > best) best = score;
  }
  return best;
}
