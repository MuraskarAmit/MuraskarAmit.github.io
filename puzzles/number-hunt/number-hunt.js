// Number Hunt: the page. Tap 1 to 25 in order on a shuffled grid, against
// the clock. The rules, layouts and timing are in logic.js; the contract
// (state, events, shares) is puzzles/README.md.
import { beatFromHash, dateKey, dayNumber, distribution, loadState, markPlayed, recordDay, saveState } from '../kit/core.js';
import { el, header, mount, openModal, resultPanel, statsView, toast, track } from '../kit/ui.js';
import {
  COUNT,
  DAILY_LIMIT_MS,
  ID,
  PENALTY_MS,
  SIZE,
  TIME_BUCKETS,
  averageDailyTime,
  beatValue,
  bestDailyTime,
  bestTime,
  dailyLayout,
  dayBucket,
  finishedEntry,
  formatTime,
  missLine,
  newHunt,
  numberText,
  practiceLayout,
  progressEntry,
  resumeHunt,
  shareFor,
  shareForUnfinished,
  tapNumber,
  totalMs,
} from './logic.js';

const COUNT_MS = 700; // each step of the 3-2-1 count
const BAD_MS = 450; // a wrong square stays marked this long
const DONE_MS = 800; // the finished grid shows before the daily result

const ICON_CLOCK =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="ic"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2.3 2.3M10 3h4M12 3v3"/></svg>';

const reducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const root = mount(ID);
const key = dateKey();
const n = dayNumber(key);
const beat = beatFromHash();
let state = loadState(ID);

let mode = 'daily'; // or 'practice'
let hunt = null;
let phase = 'idle'; // idle → count → play → over
let digits = 'latin'; // 'deva' in practice when chosen
let clockStart = 0; // performance.now() when the clock started (moved back on a resume)
let startedAt = null; // Date.now() then: today's run saves it, so a reload's clock goes on from it
let frame = 0;

const timers = new Set();
function later(ms, fn) {
  const t = setTimeout(() => {
    timers.delete(t);
    fn();
  }, ms);
  timers.add(t);
}
function stopAll() {
  for (const t of timers) clearTimeout(t);
  timers.clear();
  cancelAnimationFrame(frame);
  note.hidden = true;
}

// ---------------------------------------------------------------------------
// The page's parts.

const head = header({ number: n > 0 ? n : null, key, onHelp: showHelp, onStats: showStats });
const dayLabel = head.querySelector('.pz-day');
const dayText = dayLabel.textContent;
const findLabel = el('span', { class: 'pz-nh-find-label' });
const findNum = el('strong', { class: 'pz-nh-num' });
const find = el('p', { class: 'pz-nh-find', 'aria-live': 'polite', 'aria-atomic': 'true' }, findLabel, findNum);
const clockText = el('span', { class: 'pz-nh-time' });
const penalty = el('span', { class: 'pz-nh-pen', hidden: true });
const clock = el('p', { class: 'pz-nh-clock' }, el('span', { class: 'pz-nh-clock-icon', html: ICON_CLOCK }), clockText, penalty);
const sr = el('p', { class: 'pz-nh-sr', 'aria-live': 'assertive' });
const cells = Array.from({ length: COUNT }, (_, i) =>
  el('button', { type: 'button', class: 'pz-nh-cell', 'data-index': i, tabindex: i === 0 ? 0 : -1, onclick: () => onCell(i) }),
);
const board = el('div', { class: 'pz-nh-board', role: 'group', 'aria-label': 'Numbers 1 to 25' }, cells);
const overlay = el('div', { class: 'pz-nh-overlay' });
const under = el('div', { class: 'pz-nh-under', hidden: true }, el('button', { class: 'pz-nh-link', type: 'button', onclick: stopPractice }, 'End practice'));
// "Welcome back: the clock kept running" under the board (a toast would hide numbers while the clock runs).
const note = el('p', { class: 'pz-nh-note', hidden: true });
const play = el(
  'div',
  { class: 'pz-nh-play' },
  el('div', { class: 'pz-nh-bar' }, find, clock),
  el('div', { class: 'pz-nh-stage' }, board, overlay),
  under,
  note,
  sr,
);
const resultSlot = el('div', { class: 'pz-nh-result' });
root.append(head, play, resultSlot);

// Arrow keys move between the squares (the grid is one tab stop); Enter or
// Space taps (they are buttons).
board.addEventListener('keydown', (e) => {
  const i = cells.indexOf(e.target);
  if (i < 0) return;
  const row = Math.floor(i / SIZE);
  const col = i % SIZE;
  const moves = {
    ArrowLeft: col > 0 ? i - 1 : i,
    ArrowRight: col < SIZE - 1 ? i + 1 : i,
    ArrowUp: row > 0 ? i - SIZE : i,
    ArrowDown: row < SIZE - 1 ? i + SIZE : i,
    Home: row * SIZE,
    End: row * SIZE + SIZE - 1,
  };
  if (!(e.key in moves)) return;
  e.preventDefault();
  focusCell(moves[e.key]);
});

function rove(i) {
  cells.forEach((c, k) => {
    c.tabIndex = k === i ? 0 : -1;
  });
}
/** Focuses square [i] (the page scrolls to it for arrow keys; [options] can say not to). */
function focusCell(i, options) {
  rove(i);
  cells[i].focus(options);
}

function setPhase(p) {
  phase = p;
  root.dataset.phase = p;
  for (const c of cells) c.setAttribute('aria-disabled', String(p !== 'play'));
}

/** Hidden numbers (before the start and during the count). */
function hideNumbers() {
  for (const c of cells) {
    c.className = 'pz-nh-cell';
    c.textContent = '';
    c.removeAttribute('data-value');
    c.setAttribute('aria-label', 'Hidden number');
  }
}

/** The run's numbers in the chosen digits, those already found marked. */
function showNumbers() {
  play.classList.toggle('pz-nh-deva', digits === 'deva');
  cells.forEach((c, i) => {
    const v = hunt.layout[i];
    const found = v < hunt.next;
    c.className = found ? 'pz-nh-cell pz-nh-found' : 'pz-nh-cell';
    c.dataset.value = String(v);
    c.textContent = numberText(v, digits);
    c.setAttribute('aria-label', found ? `${numberText(v, digits)}, found` : numberText(v, digits));
  });
}

function renderFind() {
  if (hunt?.done) {
    findLabel.textContent = 'All 25 found';
    findNum.textContent = '';
  } else {
    findLabel.textContent = 'Find';
    findNum.textContent = numberText(hunt ? hunt.next : 1, digits);
  }
}

function renderClock(ms) {
  const t = formatTime(ms);
  if (clockText.textContent !== t) clockText.textContent = t;
}

function renderPenalty() {
  penalty.hidden = !hunt?.misses;
  penalty.textContent = hunt?.misses ? `+${hunt.misses} s` : '';
}

const todayDone = () => Boolean(state.days[key]?.done);
const savedDigits = () => (state.settings?.digits === 'deva' ? 'deva' : 'latin');

// ---------------------------------------------------------------------------
// Today's run is saved as it goes, from Start on: a reload carries on with
// the clock still running and never gives a fresh try (puzzles/README.md).

/**
 * Saves today's day [entry]. False, with the result shown instead, when the
 * page has meanwhile read (stats, Start) that another tab finished the day.
 * A finish the page hasn't read is the kit's job: saveState keeps it, and
 * mount()'s hook shows a toast and reloads.
 */
function saveDay(entry) {
  if (todayDone()) {
    finishedElsewhere();
    return false;
  }
  recordDay(state, key, entry);
  saveState(ID, state);
  return true;
}

/** Today's run so far: begun, when the clock started, the numbers found, the misses. */
const saveProgress = () => saveDay(progressEntry(hunt, { n, startedAt }));

function finishedElsewhere() {
  stopAll();
  toast('You finished this puzzle in another tab.');
  showDailyResult();
}

/** Today's grid: its result, the run carried on where it was left, or the start card. */
function openDaily({ focus = false } = {}) {
  mode = 'daily';
  if (todayDone()) return showDailyResult();
  const back = resumeHunt(state.days[key], dailyLayout(key));
  if (back) resumeDaily(back, { focus });
  else showStart();
}

/**
 * Today's run where it was left (a reload): the clock counts from the saved
 * start, so the time away counts, and the misses still add their seconds.
 * A run whose numbers showed over DAILY_LIMIT_MS ago ends as it stands.
 */
function resumeDaily(back, { focus = false } = {}) {
  stopAll();
  mode = 'daily';
  hunt = back.hunt;
  startedAt = back.startedAt;
  digits = 'latin';
  dayLabel.textContent = dayText;
  if (back.timedOut) {
    endUnfinished(back.elapsed);
    return;
  }
  play.hidden = false;
  play.classList.remove('pz-nh-deva');
  resultSlot.replaceChildren();
  cover(false);
  overlay.removeAttribute('tabindex');
  under.hidden = true;
  showNumbers();
  setPhase('play');
  renderFind();
  renderPenalty();
  renderClock(back.elapsed + hunt.misses * PENALTY_MS);
  note.textContent = 'Welcome back: the clock kept running.';
  note.hidden = false;
  sr.textContent = `${note.textContent} Find ${numberText(hunt.next, digits)}.`;
  if (focus) focusCell(0, { preventScroll: true }); // the Start button that had focus is gone
  clockStart = performance.now() - back.elapsed;
  runClock();
}

/** Today's run, left for longer than DAILY_LIMIT_MS ([elapsed] ms since its numbers showed), ends as it stands. */
function endUnfinished(elapsed, { fresh = false } = {}) {
  stopAll();
  setPhase('over');
  under.hidden = true;
  const ms = totalMs(elapsed, hunt.misses);
  if (!saveDay(finishedEntry(hunt, { n, startedAt, ms, at: Date.now() }))) return;
  track('puzzle_finish', { puzzle: ID, day: n, won: false, score: ms, mode: 'daily' });
  showDailyResult({ fresh });
}

/** The clock while playing (a daily run left too long ends as it stands when the page is back). */
function runClock() {
  cancelAnimationFrame(frame);
  const step = () => {
    if (phase !== 'play') return;
    const elapsed = performance.now() - clockStart;
    if (mode === 'daily' && elapsed > DAILY_LIMIT_MS) {
      endUnfinished(elapsed, { fresh: true });
      return;
    }
    renderClock(elapsed + hunt.misses * PENALTY_MS);
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}

// ---------------------------------------------------------------------------
// Start, the count, play, the end.

/** Shows or hides the card layer. Under a card (or the count) the board is inert: no Tab stop, out of the accessibility tree. */
function cover(on) {
  overlay.hidden = !on;
  board.inert = on;
}

function card(...children) {
  overlay.className = 'pz-nh-overlay';
  overlay.replaceChildren(el('div', { class: 'pz-nh-card' }, ...children));
  cover(true);
}

/** Latin or Devanagari digits (practice only; saved in the state's settings). */
function digitsToggle() {
  const choice = (value, label, attrs) =>
    el('button', { type: 'button', class: 'pz-nh-seg', 'aria-pressed': String(digits === value), 'data-digits': value, onclick: () => setDigits(value), ...attrs }, label);
  return el(
    'div',
    { class: 'pz-nh-digits', role: 'group', 'aria-label': 'Digits' },
    choice('latin', '1 2 3', { 'aria-label': 'Digits 1 2 3' }),
    choice('deva', '१ २ ३', { 'aria-label': 'Devanagari digits', lang: 'hi' }),
  );
}

function setDigits(value) {
  digits = value;
  state = loadState(ID);
  state.settings = { ...(state.settings ?? {}), digits: value };
  saveState(ID, state);
  for (const b of overlay.querySelectorAll('[data-digits]')) b.setAttribute('aria-pressed', String(b.dataset.digits === value));
  play.classList.toggle('pz-nh-deva', value === 'deva');
  if (hunt && phase === 'over') showNumbers(); // the finished grid under the end card
  renderFind();
}

function showStart() {
  stopAll();
  const daily = mode === 'daily';
  digits = daily ? 'latin' : savedDigits();
  hunt = null;
  play.hidden = false;
  play.classList.toggle('pz-nh-deva', digits === 'deva');
  under.hidden = true;
  resultSlot.replaceChildren();
  dayLabel.textContent = daily ? dayText : 'Practice';
  hideNumbers();
  setPhase('idle');
  renderFind();
  renderClock(0);
  renderPenalty();
  const best = Number(state.best.time) || 0;
  card(
    el('h2', { class: 'pz-nh-card-title', text: daily ? 'Today’s grid' : 'Practice' }),
    el('p', {
      text: daily
        ? 'Tap 1 to 25 in order. The clock starts when the numbers show.'
        : `A new grid every time.${best ? ` Your best: ${formatTime(best)}.` : ''}`,
    }),
    daily && beat > 0 && el('p', { class: 'pz-beat', text: `Beat ${formatTime(beat * 1000)}` }),
    !daily && digitsToggle(),
    el('button', { class: 'pz-btn pz-btn-primary', type: 'button', 'data-action': 'start', onclick: start }, 'Start'),
    daily
      ? el('button', { class: 'pz-nh-link', type: 'button', 'data-action': 'practice', onclick: () => switchMode('practice') }, 'Practise instead')
      : el('button', { class: 'pz-nh-link', type: 'button', 'data-action': 'daily', onclick: backToDaily }, todayDone() ? 'Today’s result' : 'Back to today’s grid'),
  );
}

function switchMode(next) {
  mode = next;
  showStart();
}

function backToDaily() {
  openDaily({ focus: true });
}

function stopPractice() {
  if (mode === 'practice') showStart();
}

function start() {
  state = loadState(ID); // what other tabs saved meanwhile
  stopAll();
  if (mode === 'daily') {
    if (todayDone()) return finishedElsewhere();
    const back = resumeHunt(state.days[key], dailyLayout(key));
    if (back) return resumeDaily(back, { focus: true }); // begun in another tab: its clock runs on
    if (dateKey() !== key) {
      location.reload(); // Left open past midnight, not begun: today's grid is a new one.
      return;
    }
    hunt = newHunt(dailyLayout(key));
    digits = 'latin';
    startedAt = null; // set when the numbers show
    if (!state.days[key]?.started) track('puzzle_start', { puzzle: ID, day: n, mode });
    if (!saveProgress()) return; // begun: a reload during the count gives the same Start
  } else {
    hunt = newHunt(practiceLayout((Math.random() * 2 ** 32) >>> 0));
    digits = savedDigits();
    track('puzzle_start', { puzzle: ID, day: n, mode });
  }
  hideNumbers();
  setPhase('count');
  renderFind();
  renderClock(0);
  renderPenalty();
  sr.textContent = 'Get ready';
  overlay.className = 'pz-nh-overlay pz-nh-counting';
  cover(true);
  let k = 3;
  const tick = () => {
    if (k === 0) {
      go();
      return;
    }
    overlay.replaceChildren(el('div', { class: 'pz-nh-count', 'aria-hidden': 'true' }, String(k)));
    k -= 1;
    later(COUNT_MS, tick);
  };
  tick();
  overlay.tabIndex = -1;
  overlay.focus({ preventScroll: true }); // Keep focus in the puzzle while the Start button is gone.
}

function go() {
  cover(false);
  overlay.removeAttribute('tabindex');
  showNumbers();
  setPhase('play');
  renderFind();
  sr.textContent = '';
  under.hidden = mode !== 'practice';
  focusCell(0, { preventScroll: true }); // Keep focus in the grid without moving the page.
  clockStart = performance.now();
  if (mode === 'daily') {
    startedAt = Date.now();
    if (!saveProgress()) return; // the clock's start: a reload carries on from it
  }
  runClock();
}

function onCell(i) {
  rove(i);
  if (phase !== 'play') return;
  const away = performance.now() - clockStart;
  if (mode === 'daily' && away > DAILY_LIMIT_MS) return endUnfinished(away, { fresh: true }); // (before a frame noticed)
  const value = hunt.layout[i];
  const result = tapNumber(hunt, value);
  const c = cells[i];
  if (result === 'found' || result === 'done') {
    c.classList.add('pz-nh-found');
    c.setAttribute('aria-label', `${numberText(value, digits)}, found`);
    renderFind();
  }
  if (result === 'done') return finish();
  if (result === 'ignored') return;
  if (mode === 'daily' && !saveProgress()) return; // found or missed: a reload carries on from here
  if (result === 'miss') {
    c.classList.remove('pz-shake');
    void c.offsetWidth; // restart the shake
    c.classList.add('pz-shake', 'pz-nh-bad');
    later(BAD_MS, () => c.classList.remove('pz-nh-bad', 'pz-shake'));
    renderPenalty();
    if (!reducedMotion()) {
      penalty.classList.remove('pz-pop');
      void penalty.offsetWidth;
      penalty.classList.add('pz-pop');
    }
    sr.textContent = `Not ${numberText(value, digits)}: plus 1 second`;
  }
}

function finish() {
  const elapsed = performance.now() - clockStart;
  setPhase('over');
  cancelAnimationFrame(frame);
  const ms = totalMs(elapsed, hunt.misses);
  renderClock(ms);
  under.hidden = true;
  if (mode === 'daily') {
    const prevBest = bestTime(state); // (the page's state: joined with storage at every save)
    if (!saveDay(finishedEntry(hunt, { n, startedAt, ms, at: Date.now() }))) return;
    track('puzzle_finish', { puzzle: ID, day: n, won: true, score: ms, mode });
    sr.textContent = `All 25 in ${formatTime(ms)}`;
    later(DONE_MS, () => showDailyResult({ fresh: true, prevBest }));
  } else {
    state = loadState(ID);
    const before = Number(state.best.time) || null;
    if (before === null || ms < before) state.best.time = ms;
    markPlayed(state, key);
    saveState(ID, state);
    track('puzzle_finish', { puzzle: ID, day: n, won: true, score: ms, mode });
    showPracticeResult(ms, before);
  }
}

/** The line for a friend's "beat me" link; [ms] null for a run that ended unfinished. */
function beatLine(ms) {
  const mine = ms == null ? Infinity : Number(beatValue(ms));
  const theirs = formatTime(beat * 1000);
  if (mine < beat) return `You beat your friend’s ${theirs}!`;
  if (mine === beat) return `You matched your friend’s ${theirs}.`;
  return `Your friend’s time: ${theirs}. Another go tomorrow!`;
}

function showDailyResult({ fresh = false, prevBest = null } = {}) {
  stopAll();
  mode = 'daily';
  dayLabel.textContent = dayText;
  play.hidden = true;
  const day = state.days[key];
  const ms = Number(day?.score) || 0;
  const misses = Number(day?.misses) || 0;
  // A run left for longer than DAILY_LIMIT_MS ended as it stood: how far it got, no time.
  const unfinished = day?.won === false;
  const found = Math.max(0, Math.floor(Number(day?.found)) || 0);
  let lines;
  if (unfinished) {
    lines = [`The clock ran past ${DAILY_LIMIT_MS / 60000} minutes, so today’s run ended with ${found} of ${COUNT} found.`, 'A new grid tomorrow!'];
  } else {
    lines = [misses === 0 ? 'All 25 with no misses.' : `All 25, with ${missLine(misses)}.`];
    if (fresh && prevBest !== null && ms < prevBest) lines.push('A new best time!');
    else {
      const best = bestTime(state);
      if (best !== null && best < ms) lines.push(`Your best time: ${formatTime(best)}.`);
    }
  }
  const panel = resultPanel({
    heading: unfinished ? `${found} of ${COUNT}` : formatTime(ms),
    lines,
    shareTextValue: unfinished ? shareForUnfinished({ n, found }) : shareFor({ n, ms, misses }),
    puzzleId: ID,
    loadState,
    beat: beat > 0 ? el('p', { class: 'pz-beat', text: beatLine(unfinished ? null : ms) }) : null,
  });
  // Share and a practice run side by side, before the countdown.
  const practice = el('button', { class: 'pz-btn', type: 'button', 'data-action': 'practice', onclick: () => switchMode('practice') }, 'Practice run');
  const row = el('div', { class: 'pz-row pz-nh-actions' }, panel.querySelector('.pz-btn-primary'), practice);
  panel.insertBefore(row, panel.querySelector('.pz-countdown'));
  resultSlot.replaceChildren(panel);
  if (fresh) {
    const title = panel.querySelector('.pz-result-title');
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    // The panel takes the board's place; bring it into view if the page was scrolled past it.
    if (panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
}

function showPracticeResult(ms, before) {
  const note = before === null ? '' : ms < before ? ' A new practice best!' : ` Your best: ${formatTime(before)}.`;
  card(
    el('h2', { class: 'pz-nh-card-title', text: formatTime(ms) }),
    el('p', { text: `${missLine(hunt.misses)}.${note}` }),
    digitsToggle(),
    el('button', { class: 'pz-btn pz-btn-primary', type: 'button', 'data-action': 'again', onclick: start }, 'Play again'),
    el('button', { class: 'pz-nh-link', type: 'button', 'data-action': 'daily', onclick: backToDaily }, todayDone() ? 'Today’s result' : 'Today’s grid'),
  );
  overlay.querySelector('[data-action="again"]').focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// How to play and stats.

function showHelp() {
  const rules = document.querySelector('.pz-rules [data-help]');
  const body = rules ? rules.cloneNode(true) : el('p', { text: 'Tap the numbers 1 to 25 in order, as fast as you can.' });
  body.removeAttribute?.('data-help');
  openModal({ title: 'How to play', body });
}

function showStats() {
  state = loadState(ID);
  const today = state.days[key];
  const best = bestTime(state);
  const average = averageDailyTime(state);
  const stat = (value, label) => el('div', { class: 'pz-stat' }, el('strong', { text: value }), el('span', { text: label }));
  const extra = el(
    'div',
    { class: 'pz-nh-bests' },
    stat(best ? formatTime(best) : '–', 'Best time'),
    stat(bestDailyTime(state) ? formatTime(bestDailyTime(state)) : '–', 'Best daily'),
    stat(average ? formatTime(average) : '–', 'Daily average'),
  );
  openModal({
    title: 'Your stats',
    body: statsView(state, {
      dist: distribution(state, TIME_BUCKETS, dayBucket),
      distTitle: 'Your daily times',
      wonLabel: false,
      highlight: (today?.done && dayBucket(today)) || undefined,
      extra,
    }),
  });
}

openDaily();
