// Grid Recall: the page. Squares light up, go dark, and the player taps the
// ones that were lit. The rules, levels and patterns are in logic.js; the
// contract (state, events, shares) is puzzles/README.md.
import { beatFromHash, dateKey, dayNumber, distribution, loadState, markPlayed, recordDay, saveState } from '../kit/core.js';
import { el, header, mount, openModal, resultPanel, statsView, toast, track } from '../kit/ui.js';
import {
  ID,
  LEVEL_BUCKETS,
  LIVES,
  bestDaily,
  cellLabel,
  dailyPatterns,
  dayEntry,
  levelBucket,
  levelSpec,
  newRun,
  nextRound,
  practicePatterns,
  resumeRun,
  shareFor,
  shareGrid,
  tapCell,
} from './logic.js';

const READY_MS = 900; // "Get ready" before each pattern
const BIGGER_MS = 1400; // … longer when the grid has just grown
const PASS_MS = 900; // a passed level's squares stay a moment
const MISS_MS = 1800; // after a wrong tap the whole pattern shows
const END_MS = 1900; // the last miss shows before the result

const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true" class="ic"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true" class="ic"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';
const HEART =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 20.3s-7.6-4.5-9.4-9.4C1.3 7.4 3.5 4.2 6.9 4.2c2.1 0 3.8 1.2 5.1 3 1.3-1.8 3-3 5.1-3 3.4 0 5.6 3.2 4.3 6.7-1.8 4.9-9.4 9.4-9.4 9.4z"/></svg>';

/** Square looks: class, the words added to its label, its icon. */
const LOOKS = {
  lit: ['pz-gr-lit', 'lit', ''],
  found: ['pz-gr-found', 'found', ICON_CHECK],
  wrong: ['pz-gr-wrong', 'not lit', ICON_CROSS],
  missed: ['pz-gr-missed', 'was lit', ''],
};

const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
const reducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const root = mount(ID);
const key = dateKey();
const n = dayNumber(key);
const beat = beatFromHash();
let state = loadState(ID);

let mode = 'daily'; // or 'practice'
let run = newRun();
let patterns = null;
let pattern = [];
let phase = 'idle'; // idle → ready → show → tap → feedback … → over
let size = 0;
let cells = [];

const timers = new Set();
function later(ms, fn) {
  const t = setTimeout(() => {
    timers.delete(t);
    fn();
  }, ms);
  timers.add(t);
}
function clearTimers() {
  for (const t of timers) clearTimeout(t);
  timers.clear();
}

// ---------------------------------------------------------------------------
// The page's parts.

const head = header({ number: n > 0 ? n : null, key, onHelp: showHelp, onStats: showStats });
const dayLabel = head.querySelector('.pz-day');
const dayText = dayLabel.textContent;
const levelText = el('strong', { class: 'pz-gr-level' });
const countText = el('span', { class: 'pz-gr-count' });
const livesBox = el('span', { class: 'pz-gr-lives', role: 'img' });
const srText = el('span', { class: 'pz-gr-sr' });
const msgText = el('span');
const msg = el('p', { class: 'pz-gr-msg', 'aria-live': 'polite', 'aria-atomic': 'true' }, srText, msgText);
const timerFill = el('span');
const board = el('div', { class: 'pz-gr-board', role: 'group' });
const overlay = el('div', { class: 'pz-gr-overlay' });
const under = el('div', { class: 'pz-gr-under', hidden: true }, el('button', { class: 'pz-gr-link', type: 'button', onclick: stopPractice }, 'End practice'));
const play = el(
  'div',
  { class: 'pz-gr-play' },
  el('div', { class: 'pz-gr-bar' }, el('span', { class: 'pz-gr-where' }, levelText, countText), livesBox),
  msg,
  el('div', { class: 'pz-gr-timer', 'aria-hidden': 'true' }, timerFill),
  el('div', { class: 'pz-gr-stage' }, board, overlay),
  under,
);
const resultSlot = el('div', { class: 'pz-gr-result' });
root.append(head, play, resultSlot);

// Arrow keys move between the squares (the grid is one tab stop); Enter or
// Space taps (they are buttons).
board.addEventListener('keydown', (e) => {
  const i = cells.indexOf(e.target);
  if (i < 0) return;
  const row = Math.floor(i / size);
  const col = i % size;
  const moves = {
    ArrowLeft: col > 0 ? i - 1 : i,
    ArrowRight: col < size - 1 ? i + 1 : i,
    ArrowUp: row > 0 ? i - size : i,
    ArrowDown: row < size - 1 ? i + size : i,
    Home: row * size,
    End: row * size + size - 1,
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

function buildBoard(newSize) {
  if (newSize === size) return;
  const hadFocus = board.contains(document.activeElement);
  size = newSize;
  board.dataset.size = String(size);
  board.style.setProperty('--n', String(size));
  board.setAttribute('aria-label', `Grid of ${size} by ${size} squares`);
  cells = Array.from({ length: size * size }, (_, i) =>
    el('button', { type: 'button', class: 'pz-gr-cell', 'data-cell': i, tabindex: i === 0 ? 0 : -1, onclick: () => onCell(i) }),
  );
  board.replaceChildren(...cells);
  if (hadFocus) focusCell(0, { preventScroll: true });
}

function setCell(i, look) {
  const c = cells[i];
  const [cls, words, icon] = look ? LOOKS[look] : ['', '', ''];
  c.className = cls ? `pz-gr-cell ${cls}` : 'pz-gr-cell';
  c.setAttribute('aria-label', words ? `${cellLabel(i, size)}, ${words}` : cellLabel(i, size));
  c.innerHTML = icon;
}
const clearCells = () => cells.forEach((_, i) => setCell(i, null));

function setPhase(p) {
  phase = p;
  root.dataset.phase = p;
  for (const c of cells) c.setAttribute('aria-disabled', String(p !== 'tap'));
}

/** The message under the bar (read out); [sr] is extra text for screen readers only. */
function say(text, sr = '') {
  srText.textContent = sr;
  msgText.textContent = text;
}

function renderBar() {
  const { count } = levelSpec(run.level);
  levelText.textContent = `Level ${run.level}`;
  countText.textContent = phase === 'tap' || phase === 'feedback' ? `${run.found.length} of ${count}` : plural(count, 'square', 'squares');
  livesBox.replaceChildren(
    ...Array.from({ length: LIVES }, (_, i) => el('span', { class: i < run.lives ? 'pz-gr-heart' : 'pz-gr-heart pz-gr-heart-lost', html: HEART })),
  );
  livesBox.setAttribute('aria-label', `${plural(run.lives, 'life', 'lives')} left`);
}

/** The thin bar above the board empties while the squares show (still under reduced motion). */
function showTimer(ms) {
  timerFill.style.transition = 'none';
  timerFill.style.transform = 'scaleX(1)';
  if (ms == null || reducedMotion()) return;
  void timerFill.offsetWidth; // restart the transition
  timerFill.style.transition = `transform ${ms}ms linear`;
  timerFill.style.transform = 'scaleX(0)';
}
function hideTimer() {
  timerFill.style.transition = 'none';
  timerFill.style.transform = 'scaleX(0)';
}

const todayDone = () => Boolean(state.days[key]?.done);

// ---------------------------------------------------------------------------
// Today's run is saved as it goes, from Start on: a reload carries on where
// it was and never gives a fresh try (puzzles/README.md, "Daily rules").

/**
 * Saves today's run as it stands; [inRound] once a round's squares have
 * shown, so that a reload counts the round as a miss. False, with the result
 * shown instead, when the page has meanwhile read (stats, Carry on) that
 * another tab finished the day. A finish the page hasn't read is the kit's
 * job: saveState keeps it, and mount()'s hook shows a toast and reloads.
 */
function saveDay(inRound = false) {
  if (todayDone()) {
    finishedElsewhere();
    return false;
  }
  recordDay(state, key, dayEntry(run, { n, inRound }));
  saveState(ID, state);
  return true;
}

/** Today's run is over: its result is saved at once (a reload in the pause shows it). */
function saveResult() {
  if (!saveDay()) return false;
  track('puzzle_finish', { puzzle: ID, day: n, won: true, score: run.passed, mode: 'daily' });
  return true;
}

function finishedElsewhere() {
  clearTimers();
  toast('You finished this puzzle in another tab.');
  showDailyResult();
}

/** Today's run: its result, the card to carry on where it was left, or the start card. */
function openDaily() {
  mode = 'daily';
  if (todayDone()) showDailyResult();
  else if (state.days[key]?.started) resumeDaily(state.days[key]);
  else showStart();
}

/**
 * Today's run where [day] left it (a reload, or back from practice). A round
 * under way counts as a miss, saved at once so it counts once; when that was
 * the last life, the run ends at the level reached.
 */
function resumeDaily(day) {
  const { run: back, missed } = resumeRun(day);
  run = back;
  if (run.over) {
    if (saveResult()) showDailyResult({ note: 'Leaving mid-round cost your last life.' });
    return;
  }
  if (missed && !saveDay()) return;
  showStart({ carryOn: true, missed });
}

// ---------------------------------------------------------------------------
// Start, rounds, the end.

/** Shows or hides the card layer. Under a card the board is inert: no Tab stop, out of the accessibility tree. */
function cover(on) {
  overlay.hidden = !on;
  board.inert = on;
}

function card(...children) {
  overlay.replaceChildren(el('div', { class: 'pz-gr-card' }, ...children));
  cover(true);
}

/** The card before a run: today's run (new, or [carryOn] where it was left) or a practice run. */
function showStart({ carryOn = false, missed = false } = {}) {
  clearTimers();
  const daily = mode === 'daily';
  if (!carryOn) run = newRun();
  pattern = [];
  play.hidden = false;
  under.hidden = true;
  resultSlot.replaceChildren();
  dayLabel.textContent = daily ? dayText : 'Practice';
  buildBoard(levelSpec(run.level).size);
  clearCells();
  setPhase('idle');
  renderBar();
  hideTimer();
  say('');
  const best = state.best.endless;
  let text = `New random patterns every time.${best ? ` Your best: level ${best}.` : ''}`;
  if (carryOn) text = `Carry on from level ${run.level}, with ${plural(run.lives, 'life', 'lives')} left.`;
  else if (daily) text = 'Squares light up, then go dark. Tap the ones that were lit. You have 3 lives.';
  card(
    el('h2', { class: 'pz-gr-card-title', text: carryOn ? 'Welcome back' : daily ? 'Today’s run' : 'Practice run' }),
    el('p', { text }),
    missed && el('p', { class: 'pz-gr-note', text: 'Leaving mid-round cost a life.' }),
    daily && beat > 0 && el('p', { class: 'pz-beat', text: `Beat level ${beat}` }),
    el('button', { class: 'pz-btn pz-btn-primary', type: 'button', 'data-action': 'start', onclick: start }, carryOn ? 'Carry on' : 'Start'),
    daily
      ? el('button', { class: 'pz-gr-link', type: 'button', 'data-action': 'practice', onclick: () => switchMode('practice') }, 'Practise instead')
      : el('button', { class: 'pz-gr-link', type: 'button', 'data-action': 'daily', onclick: backToDaily }, todayDone() ? 'Today’s result' : 'Back to today’s run'),
  );
}

function switchMode(next) {
  mode = next;
  showStart();
}

function backToDaily() {
  openDaily();
}

function stopPractice() {
  if (mode === 'practice') showStart();
}

function start() {
  state = loadState(ID); // what other tabs saved meanwhile
  if (mode === 'daily') {
    if (todayDone()) return finishedElsewhere();
    const day = state.days[key];
    if (day?.started) {
      // Carry on from what is stored: another tab may have played on.
      const { run: back, missed } = resumeRun(day);
      run = back;
      if (run.over) {
        if (saveResult()) showDailyResult();
        return;
      }
      if (missed && !saveDay()) return;
    } else {
      if (dateKey() !== key) {
        location.reload(); // Left open past midnight, not begun: today's puzzle is a new one.
        return;
      }
      run = newRun();
      saveDay();
      track('puzzle_start', { puzzle: ID, day: n, mode });
    }
    patterns = dailyPatterns(key);
  } else {
    run = newRun();
    patterns = practicePatterns((Math.random() * 2 ** 32) >>> 0);
    track('puzzle_start', { puzzle: ID, day: n, mode });
  }
  cover(false);
  under.hidden = mode !== 'practice';
  round();
  focusCell(0, { preventScroll: true }); // Keep focus in the grid (the Start button is gone) without moving the page.
}

function round() {
  const spec = levelSpec(run.level);
  const grown = run.attempt === 0 && run.level > 1 && levelSpec(run.level - 1).size < spec.size;
  pattern = patterns(run.level, run.attempt);
  buildBoard(spec.size);
  clearCells();
  board.classList.remove('pz-gr-passed');
  setPhase('ready');
  renderBar();
  hideTimer();
  say(grown ? `Bigger grid: ${spec.size} × ${spec.size}` : 'Get ready…', `Level ${run.level}, ${plural(spec.count, 'square', 'squares')}. `);
  later(grown ? BIGGER_MS : READY_MS, () => {
    // The squares show: from now on a reload counts this round as a miss.
    if (mode === 'daily' && !saveDay(true)) return;
    setPhase('show');
    for (const i of pattern) setCell(i, 'lit');
    say('Remember these squares');
    showTimer(spec.showMs);
    later(spec.showMs, () => {
      clearCells();
      hideTimer();
      setPhase('tap');
      renderBar();
      say('Now tap them');
    });
  });
}

function onCell(i) {
  rove(i);
  if (phase !== 'tap') return;
  const result = tapCell(run, pattern, i);
  if (result === 'found' || result === 'complete') {
    setCell(i, 'found');
    renderBar();
  }
  if (result === 'complete') {
    setPhase('feedback');
    board.classList.add('pz-gr-passed');
    say(`Level ${run.level} passed!`);
    if (mode === 'daily' && !saveDay()) return; // saved as the next level
    later(PASS_MS, () => {
      nextRound(run);
      round();
    });
  } else if (result === 'wrong') {
    setPhase('feedback');
    setCell(i, 'wrong');
    for (const j of pattern) if (!run.found.includes(j)) setCell(j, 'missed');
    cells[i].classList.add('pz-shake');
    renderBar();
    // Saved now, not after the pause: a reload meanwhile carries on (or shows the result).
    if (mode === 'daily' && !(run.over ? saveResult() : saveDay())) return;
    if (run.over) {
      say('Out of lives');
      later(END_MS, finish);
    } else {
      say(`Not that one: ${plural(run.lives, 'life', 'lives')} left`);
      later(MISS_MS, () => {
        nextRound(run);
        round();
      });
    }
  }
}

function finish() {
  setPhase('over');
  under.hidden = true;
  if (mode === 'daily') {
    showDailyResult({ fresh: true }); // saved at the last miss (saveResult)
    return;
  }
  const score = run.passed;
  state = loadState(ID);
  const before = Number(state.best.endless) || 0;
  if (score > before) state.best.endless = score;
  markPlayed(state, key);
  saveState(ID, state);
  track('puzzle_finish', { puzzle: ID, day: n, won: true, score, mode });
  showPracticeResult(score, before);
}

function beatLine(score) {
  if (score > beat) return `You beat your friend’s level ${beat}!`;
  if (score === beat) return `You matched your friend’s level ${beat}.`;
  return `Your friend’s level: ${beat}. Another go tomorrow!`;
}

/** Today's result; [note] adds a line (why a run ended on reload). */
function showDailyResult({ fresh = false, note = '' } = {}) {
  clearTimers();
  mode = 'daily';
  dayLabel.textContent = dayText;
  play.hidden = true;
  const score = Number(state.days[key]?.score) || 0;
  const before = bestDaily(state, key);
  const lines = [score > 0 ? `You passed ${plural(score, 'level', 'levels')} today.` : 'No levels passed this time. New patterns tomorrow!'];
  if (note) lines.push(note);
  if (before !== null) {
    if (score > before) lines.push('Your best day yet!');
    else if (score === before) lines.push('That equals your best day.');
    else lines.push(`Your best day: level ${before}.`);
  }
  const panel = resultPanel({
    heading: score > 0 ? `Level ${score}` : 'Out of lives',
    lines,
    grid: shareGrid(score) || null,
    gridLabel: `${plural(score, 'level', 'levels')} passed`,
    shareTextValue: shareFor({ n, level: score }),
    puzzleId: ID,
    loadState,
    beat: beat > 0 ? el('p', { class: 'pz-beat', text: beatLine(score) }) : null,
  });
  // Share and a practice run side by side, before the countdown.
  const practice = el('button', { class: 'pz-btn', type: 'button', 'data-action': 'practice', onclick: () => switchMode('practice') }, 'Practice run');
  const row = el('div', { class: 'pz-row pz-gr-actions' }, panel.querySelector('.pz-btn-primary'), practice);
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

function showPracticeResult(score, before) {
  const best = Math.max(before, score);
  card(
    el('h2', { class: 'pz-gr-card-title', text: score > 0 ? `${plural(score, 'level', 'levels')} passed` : 'Out of lives' }),
    el('p', { text: score > before && before > 0 ? 'A new practice best!' : best > 0 ? `Your best practice run: level ${best}.` : 'Have another go?' }),
    el('button', { class: 'pz-btn pz-btn-primary', type: 'button', 'data-action': 'again', onclick: start }, 'Play again'),
    el('button', { class: 'pz-gr-link', type: 'button', 'data-action': 'daily', onclick: backToDaily }, todayDone() ? 'Today’s result' : 'Today’s run'),
  );
  overlay.querySelector('button').focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// How to play and stats.

function showHelp() {
  const rules = document.querySelector('.pz-rules [data-help]');
  const body = rules ? rules.cloneNode(true) : el('p', { text: 'Remember the squares that light up, then tap them.' });
  body.removeAttribute?.('data-help');
  openModal({ title: 'How to play', body });
}

function showStats() {
  state = loadState(ID);
  const today = state.days[key];
  const best = bestDaily(state);
  const stat = (value, label) => el('div', { class: 'pz-stat' }, el('strong', { text: String(value) }), el('span', { text: label }));
  const extra = el('div', { class: 'pz-gr-bests' }, stat(best ?? '–', 'Best daily level'), stat(state.best.endless || '–', 'Best practice level'));
  openModal({
    title: 'Your stats',
    body: statsView(state, {
      dist: distribution(state, LEVEL_BUCKETS, (e) => levelBucket(Number(e.score) || 0)),
      distTitle: 'Levels on your daily runs',
      wonLabel: false,
      highlight: today?.done ? levelBucket(Number(today.score) || 0) : undefined,
      extra,
    }),
  });
}

openDaily();
