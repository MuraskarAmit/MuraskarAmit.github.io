// Target: the daily maths puzzle's logic (no DOM; Node's tests import it).
// Reach a target number from a few tiles with + − × ÷; each tile at most once;
// every result a positive whole number. Three targets a day: easy, medium, hard.
// The contract is ../README.md.
import { dailyRng, puzzlePath, shareText } from '../kit/core.js';

export const PUZZLE_ID = 'target';

/** The solver never makes a number above this (keeps the search small). */
export const CAP = 100000;

/** Operators as stored (ASCII) and as shown. */
export const OPS = ['+', '-', '*', '/'];
export const SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷' };
export const OP_NAME = { '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by' };

// ---------------------------------------------------------------------------
// The rules.

/**
 * [a] [op] [b] → `{ value }`, or `{ error }` when the step breaks a rule:
 * 'negative' (a − b below zero), 'zero' (a − a) or 'fraction' (not a whole number).
 */
export function applyOp(a, op, b) {
  switch (op) {
    case '+':
      return { value: a + b };
    case '-':
      if (a === b) return { error: 'zero' };
      return a > b ? { value: a - b } : { error: 'negative' };
    case '*':
      return { value: a * b };
    case '/':
      return a % b === 0 ? { value: a / b } : { error: 'fraction' };
    default:
      throw new Error(`Unknown operator ${op}`);
  }
}

/** One short line saying why a step isn't allowed. */
export function explain(error, a, op, b) {
  const sum = `${a} ${SYMBOL[op]} ${b}`;
  if (error === 'negative') return `${sum} goes below zero. Put the bigger number first.`;
  if (error === 'zero') return `${sum} makes zero, and zero isn't allowed.`;
  if (error === 'fraction') return `${sum} isn't a whole number.`;
  return `${sum} isn't allowed.`;
}

/** "25 × 4 = 100". */
export const formatStep = (a, op, b, value) => `${a} ${SYMBOL[op]} ${b} = ${value}`;

/**
 * The board after [steps] from the [start] tiles. A board keeps one slot per
 * start tile: a step `[a, op, b]` (slot numbers) empties slot a (null) and puts
 * the result in slot b, so tiles keep their places. Throws on a bad step.
 */
export function replay(start, steps) {
  let slots = start.slice();
  for (const step of steps) {
    const r = tryStep(slots, step[0], step[1], step[2]);
    if (!r.ok) throw new Error(`Bad step ${JSON.stringify(step)}: ${r.error}`);
    slots = r.slots;
  }
  return slots;
}

/** Tries a step on [slots]: `{ ok: true, slots, value }` or `{ ok: false, error }`. */
export function tryStep(slots, a, op, b) {
  if (a === b || !Number.isInteger(a) || !Number.isInteger(b) || slots[a] == null || slots[b] == null || !OPS.includes(op)) {
    return { ok: false, error: 'tile' };
  }
  const r = applyOp(slots[a], op, slots[b]);
  if (r.error) return { ok: false, error: r.error };
  const next = slots.slice();
  next[a] = null;
  next[b] = r.value;
  return { ok: true, slots: next, value: r.value };
}

/** The numbers still on the board, with their slots. */
export function liveTiles(slots) {
  const values = [];
  const at = [];
  slots.forEach((v, i) => {
    if (v != null) {
      values.push(v);
      at.push(i);
    }
  });
  return { values, at };
}

// ---------------------------------------------------------------------------
// The solver: for every subset of the tiles, the numbers it makes using each
// of its tiles once (the classic subset search). A number made from k tiles
// takes k − 1 steps, so the shortest way to a target uses the fewest tiles.
// Steps whose result equals one of their two numbers (× 1, ÷ 1, 6 − 3 = 3,
// 9 ÷ 3 = 3) are left out: a smaller subset makes that number already.

// Scratch space shared by every search: stamp[v] === gen marks v as already
// made for the subset being built; buf collects its numbers.
let stamp = null;
let buf = null;
let stampGen = 0;

function popcount(m) {
  let c = 0;
  for (; m; m &= m - 1) c++;
  return c;
}

const bySizeCache = [];
/** The non-empty subsets (bit masks) of n tiles, grouped by size. */
function masksBySize(n) {
  if (!bySizeCache[n]) {
    const out = Array.from({ length: n + 1 }, () => []);
    for (let m = 1; m < 1 << n; m++) out[popcount(m)].push(m);
    bySizeCache[n] = out;
  }
  return bySizeCache[n];
}

/** True when the sorted [arr] holds [v]. */
function has(arr, v) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const x = arr[mid];
    if (x === v) return true;
    if (x < v) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

/** The first index of the sorted [arr] with a value ≥ [v]. */
function lowerBound(arr, v) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The numbers subset [mask] makes, from its smaller subsets' numbers. */
function buildSet(sets, mask) {
  if (!stamp) {
    stamp = new Int32Array(CAP + 1);
    buf = new Int32Array(CAP + 1);
  }
  if (stampGen > 0x7ffffff0) {
    stamp.fill(0);
    stampGen = 0;
  }
  const gen = ++stampGen;
  let len = 0;
  const low = mask & -mask;
  // Each split into two parts once: the part with the lowest tile is A.
  for (let A = (mask - 1) & mask; A > 0; A = (A - 1) & mask) {
    if (!(A & low)) continue;
    const SA = sets[A];
    const SB = sets[mask ^ A];
    for (let i = 0; i < SA.length; i++) {
      const a = SA[i];
      for (let j = 0; j < SB.length; j++) {
        const b = SB[j];
        // At most four results: a + b, a × b, big − small, big ÷ small.
        const hi = a > b ? a : b;
        const lo = a > b ? b : a;
        let v = a + b;
        if (v <= CAP && stamp[v] !== gen) {
          stamp[v] = gen;
          buf[len++] = v;
        }
        if (lo > 1) {
          v = a * b;
          if (v <= CAP && stamp[v] !== gen) {
            stamp[v] = gen;
            buf[len++] = v;
          }
        }
        v = hi - lo;
        if (v > 0 && v !== lo && v <= CAP && stamp[v] !== gen) {
          stamp[v] = gen;
          buf[len++] = v;
        }
        if (lo > 1 && hi % lo === 0) {
          v = hi / lo; // a ÷ a = 1 included
          if (v !== lo && v <= CAP && stamp[v] !== gen) {
            stamp[v] = gen;
            buf[len++] = v;
          }
        }
      }
    }
  }
  sets[mask] = buf.slice(0, len).sort();
}

/**
 * A solver for the numbers [values] (the tiles on the board). Subsets are
 * worked out when first needed, smallest first.
 */
export function makeSolver(values) {
  const n = values.length;
  const sets = new Array(1 << n);
  values.forEach((v, i) => {
    sets[1 << i] = Int32Array.of(v);
  });
  const bySize = masksBySize(n);
  const ensure = (m) => {
    if (!sets[m]) buildSet(sets, m);
    return sets[m];
  };

  /** Every subset with up to [k] tiles. */
  function buildUpTo(k) {
    for (let size = 2; size <= Math.min(k, n); size++) for (const m of bySize[size]) ensure(m);
  }

  /** The smallest subset (mask) that makes [target], or 0 when none does. */
  function smallestMask(target) {
    for (let size = 1; size <= n; size++) {
      for (const m of bySize[size]) if (has(ensure(m), target)) return m;
    }
    return 0;
  }

  /**
   * Steps making [target] from subset [mask] (it must make it). A step is
   * `{ a, op, b, av, bv, value }`: a and b refer to a tile (0…n−1) or an
   * earlier step's result (n + its index). + and × put the bigger number first.
   */
  function stepsFor(mask, target) {
    const steps = [];
    const make = (m, t) => {
      if ((m & (m - 1)) === 0) return 31 - Math.clz32(m); // one tile: its index
      for (let A = (m - 1) & m; A > 0; A = (A - 1) & m) {
        const B = m ^ A;
        const SA = sets[A];
        const SB = sets[B];
        for (let i = 0; i < SA.length; i++) {
          const a = SA[i];
          let b = t - a;
          let op = null;
          if (b >= 1 && has(SB, b)) op = '+';
          else if (a > t && a - t !== t && has(SB, a - t)) {
            op = '-';
            b = a - t;
          } else if (a > 1 && t % a === 0 && t / a > 1 && has(SB, t / a)) {
            op = '*';
            b = t / a;
          } else if (a % t === 0 && a / t > 1 && a / t !== t && has(SB, a / t)) {
            op = '/';
            b = a / t;
          }
          if (!op) continue;
          let ra = make(A, a);
          let rb = make(B, b);
          let av = a;
          let bv = b;
          if ((op === '+' || op === '*') && av < bv) {
            [ra, rb, av, bv] = [rb, ra, bv, av];
          }
          steps.push({ a: ra, op, b: rb, av, bv, value: t });
          return n + steps.length - 1;
        }
      }
      throw new Error(`Subset ${m} doesn't make ${t}`);
    };
    make(mask, target);
    return steps;
  }

  /** A shortest list of steps making [target] (see stepsFor), or null. */
  function solve(target) {
    const mask = smallestMask(target);
    return mask ? stepsFor(mask, target) : null;
  }

  return { n, sets, bySize, buildUpTo, smallestMask, stepsFor, solve };
}

/** A shortest solution from the numbers [values] to [target], or null. */
export const solve = (values, target) => makeSolver(values).solve(target);

/**
 * Turns solver steps (refs to tiles and earlier results) into board steps
 * `[a, op, b]` (slot numbers), the tiles being in slots [at] (default 0…n−1).
 */
export function toBoardSteps(steps, at) {
  const slotOf = [...at]; // then one entry per step: the slot of its result
  return steps.map((s) => {
    const a = slotOf[s.a];
    const b = slotOf[s.b];
    slotOf.push(b); // a step's result sits in b's slot
    return [a, s.op, b];
  });
}

/**
 * The hint from a board: the first step of a shortest way from its numbers,
 * as `{ step: [a, op, b], text, left }` (left: steps still needed), or null
 * when the target can't be reached from them.
 */
export function hintFor(slots, target) {
  const { values, at } = liveTiles(slots);
  const steps = solve(values, target);
  if (!steps || steps.length === 0) return null;
  const s = steps[0];
  const [a, op, b] = toBoardSteps(steps, at)[0];
  return { step: [a, op, b], text: `${s.av} ${SYMBOL[op]} ${s.bv}`, left: steps.length };
}

// ---------------------------------------------------------------------------
// The daily targets.

/**
 * [count] tiles from two of each number 1–10 (a pair now and then, never
 * three alike), one copy fewer of [big] when it is one of them.
 */
function smallTiles(r, count, big = 0) {
  const pool = [];
  for (let v = 1; v <= 10; v++) pool.push(...(v === big ? [v] : [v, v]));
  return r.shuffle(pool).slice(0, count);
}

/**
 * The three levels. A target needs between minOps and maxOps steps (the
 * fewest possible); [weights] (one per step count) say how often each comes.
 */
export const LEVELS = [
  {
    id: 'easy',
    name: 'Easy',
    lo: 10,
    hi: 60,
    minOps: 2,
    maxOps: 3,
    weights: [3, 1],
    draw: (r) => r.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).slice(0, 4),
  },
  {
    id: 'medium',
    name: 'Medium',
    lo: 50,
    hi: 250,
    minOps: 3,
    maxOps: 4,
    weights: [4, 1],
    draw: (r) => {
      const big = r.pick([10, 15, 20, 25]);
      return [...smallTiles(r, 4, big), big];
    },
  },
  {
    id: 'hard',
    name: 'Hard',
    lo: 101,
    hi: 999,
    minOps: 3,
    maxOps: 4,
    weights: [1, 1],
    draw: (r) => [...smallTiles(r, 4), ...r.shuffle([25, 50, 75, 100]).slice(0, 2)],
  },
];

/** Picks a step count from [weights] among those with candidates. */
function pickOps(r, level, byOps) {
  const options = [];
  let total = 0;
  for (let ops = level.minOps; ops <= level.maxOps; ops++) {
    const w = level.weights[ops - level.minOps] ?? 0;
    if (w > 0 && byOps[ops]?.length) {
      options.push([ops, w]);
      total += w;
    }
  }
  if (!total) return null;
  let x = r.int(total);
  for (const [ops, w] of options) {
    if (x < w) return ops;
    x -= w;
  }
  return null;
}

/** One level's puzzle: `{ level, tiles, target, ops, solution }`. */
export function generateLevel(r, level) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const tiles = level.draw(r).sort((x, y) => x - y);
    const s = makeSolver(tiles);
    const maxTiles = level.maxOps + 1;
    s.buildUpTo(maxTiles);
    // The fewest tiles making each number in the target range.
    const fewest = new Uint8Array(level.hi + 1);
    for (let k = 1; k <= maxTiles; k++) {
      for (const m of s.bySize[k]) {
        const arr = s.sets[m];
        for (let i = lowerBound(arr, level.lo); i < arr.length && arr[i] <= level.hi; i++) {
          if (!fewest[arr[i]]) fewest[arr[i]] = k;
        }
      }
    }
    const byOps = [];
    for (let v = level.lo; v <= level.hi; v++) {
      const ops = fewest[v] - 1;
      if (ops >= level.minOps && ops <= level.maxOps && !tiles.includes(v)) (byOps[ops] ??= []).push(v);
    }
    const ops = pickOps(r, level, byOps);
    if (ops == null) continue;
    const target = r.pick(byOps[ops]);
    const solution = s.solve(target);
    return { level: level.id, tiles, target, ops, solution };
  }
  throw new Error(`No ${level.id} target found`);
}

/** The day's three targets (the same for everyone on local date [key]). */
export function generateDay(key) {
  const r = dailyRng(PUZZLE_ID, key);
  return LEVELS.map((level) => generateLevel(r, level));
}

// ---------------------------------------------------------------------------
// Scores and shares.

export const MARKS = { solved: '🎯', hint: '💡', none: '⬜' };

/** A level's progress: `{ steps, hint, solved, gaveUp }`. */
export const freshLevel = () => ({ steps: [], hint: false, solved: false, gaveUp: false });

export const isFinished = (lv) => Boolean(lv?.solved || lv?.gaveUp);

export const markOf = (lv) => (lv?.solved ? (lv.hint ? MARKS.hint : MARKS.solved) : MARKS.none);

/** Targets solved (with or without a hint): 0–3. */
export const scoreOf = (levels) => levels.filter((lv) => lv?.solved).length;

export const gridOf = (levels) => levels.map(markOf).join('');

/** "Easy solved, medium solved with a hint, hard not solved" (the grid read out). */
export function gridLabel(levels) {
  return levels
    .map((lv, i) => {
      const name = LEVELS[i].name;
      const what = lv?.solved ? (lv.hint ? 'solved with a hint' : 'solved') : 'not solved';
      return `${i === 0 ? name : name.toLowerCase()} ${what}`;
    })
    .join(', ');
}

/** The share: "Target #12 · 2/3", the marks, the link. */
export function shareFor(number, levels) {
  const score = scoreOf(levels);
  const title = number >= 1 ? `Target #${number} · ${score}/3` : `Target · ${score}/3`;
  return shareText({ title, grid: gridOf(levels), path: puzzlePath(PUZZLE_ID) });
}

/**
 * Checks saved progress against the day's puzzles: levels whose steps no
 * longer replay start afresh. Returns three levels.
 */
export function restoreLevels(saved, day) {
  return day.map((p, i) => {
    const lv = saved?.[i];
    if (!lv || !Array.isArray(lv.steps)) return freshLevel();
    try {
      // A board showing the target is finished: solved, unless it was shown.
      const reached = replay(p.tiles, lv.steps).includes(p.target);
      const gaveUp = reached && Boolean(lv.gaveUp);
      return { steps: lv.steps, hint: Boolean(lv.hint), solved: reached && !gaveUp, gaveUp };
    } catch {
      return freshLevel();
    }
  });
}
