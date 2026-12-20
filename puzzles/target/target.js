// Target: the daily maths puzzle's page script (DOM). The rules, solver and
// generator are in logic.js; the contract is ../README.md.
import { ICONS, el, header, mount, openModal, resultPanel, statsView, track } from '../kit/ui.js';
import { addDays, dateKey, dayNumber, distribution, loadState, recordDay, saveState } from '../kit/core.js';
import {
  LEVELS,
  MARKS,
  OP_NAME,
  OPS,
  PUZZLE_ID,
  SYMBOL,
  explain,
  formatStep,
  generateDay,
  gridLabel,
  gridOf,
  hintFor,
  isFinished,
  markOf,
  replay,
  restoreLevels,
  scoreOf,
  shareFor,
  toBoardSteps,
  tryStep,
} from './logic.js';

/** "+ − × ÷" that never breaks across lines. */
const OPS_TEXT = '+\u00a0−\u00a0×\u00a0÷';
const KEY_OPS = { '+': '+', '-': '-', '*': '*', '/': '/', x: '*', X: '*' };
const SOLVED_PAUSE = 1500; // ms of celebration before the next target
const SHOW_STEP = 650; // ms between the steps of a shown solution
const EYE =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
const RINGS =
  '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true" class="pz-tg-rings"><circle cx="16" cy="16" r="14"/><circle cx="16" cy="16" r="8.5"/><circle cx="16" cy="16" r="3" class="pz-tg-bull"/></svg>';

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Restarts a one-off CSS animation class on [node]. */
function flash(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
  node.addEventListener('animationend', () => node.classList.remove(cls), { once: true });
}

/** A modal on the page's accent (dialogs sit outside .pz, where it is set). */
function modal(opts) {
  const m = openModal(opts);
  m.dialog.style.setProperty('--pz-accent', 'var(--c-math)');
  return m;
}

/** "Easy · make 24 from 2, 3, 4, 6", then the shortest way as chips. */
function wayItem(p, i, mark) {
  return el(
    'li',
    { class: 'pz-tg-way' },
    el(
      'p',
      { class: 'pz-tg-way-head' },
      mark && el('span', { class: 'pz-tg-way-mark', 'aria-hidden': 'true' }, mark),
      el('strong', {}, `${LEVELS[i].name}: ${p.target}`),
      el('span', { class: 'pz-tg-way-tiles' }, ` from ${p.tiles.join(', ')}`),
    ),
    el(
      'ol',
      { class: 'pz-tg-chips', 'aria-label': `A shortest way, ${p.solution.length} steps` },
      p.solution.map((s) => el('li', {}, formatStep(s.av, s.op, s.bv, s.value))),
    ),
  );
}

// ---------------------------------------------------------------------------

const root = mount(PUZZLE_ID);
const key = dateKey();
const number = dayNumber(key);
const day = generateDay(key);
const state = loadState(PUZZLE_ID);
const levels = restoreLevels(state.days[key]?.levels, day);

let cur = 0; // the level on the board
let slots = []; // the board: a number or null (used) per start tile
let sel = null; // the selected tile's slot
let op = null; // the chosen operation
let hinted = null; // [a, op, b] from the last hint, highlighted
let busy = false; // during a celebration or a shown solution
let drawn = null; // while a solution is being shown: its steps drawn so far
let timer = 0;

// The page.
const levelItems = LEVELS.map((lv) => el('li', { class: 'pz-tg-level' }, el('span', { class: 'pz-tg-level-name' }, lv.name), el('span', { class: 'pz-tg-level-mark' })));
const levelBar = el('ol', { class: 'pz-tg-levels', 'aria-label': "Today's three targets" }, levelItems);
const goalNum = el('strong', { class: 'pz-tg-goal-num' });
const goal = el('div', { class: 'pz-tg-goal' }, el('span', { class: 'pz-tg-goal-icon', html: RINGS }), el('span', { class: 'pz-tg-goal-label' }, 'Make'), goalNum);
const tilesRow = el('div', { class: 'pz-tg-tiles', role: 'group', 'aria-label': 'Number tiles' });
const opButtons = OPS.map((o) =>
  el('button', { class: 'pz-tg-op', type: 'button', 'aria-label': OP_NAME[o], 'aria-pressed': 'false', 'data-op': o, onclick: () => tapOp(o) }, SYMBOL[o]),
);
const opsRow = el('div', { class: 'pz-tg-ops', role: 'group', 'aria-label': 'Operations' }, opButtons);
const status = el('p', { class: 'pz-tg-status', role: 'status', 'aria-live': 'polite' });
const stepsList = el('ol', { class: 'pz-tg-chips pz-tg-steps', 'aria-label': 'Your steps' });
const action = (label, icon, onclick, name) =>
  el('button', { class: 'pz-tg-act', type: 'button', onclick, 'data-act': name }, el('span', { class: 'pz-tg-act-icon', html: icon }), el('span', {}, label));
const undoBtn = action('Undo', ICONS.undo, () => undo(), 'undo');
const resetBtn = action('Reset', ICONS.restart, () => reset(), 'reset');
const hintBtn = action('Hint', ICONS.hint, () => hint(), 'hint');
const showBtn = action('Show me', EYE, () => askToShow(), 'show');
const actions = el('div', { class: 'pz-tg-actions' }, undoBtn, resetBtn, hintBtn, showBtn);
const nextBtn = el('button', { class: 'pz-btn pz-btn-primary pz-tg-next', type: 'button', onclick: () => next() });
const nextRow = el('div', { class: 'pz-tg-next-row', hidden: true }, nextBtn);
const board = el('div', { class: 'pz-tg-board' }, goal, tilesRow, opsRow, status, stepsList);
const play = el('div', { class: 'pz-tg-play' }, levelBar, board, actions, nextRow);
const resultSlot = el('div', { class: 'pz-tg-result' });

root.append(header({ number, key, onHelp: showHelp, onStats: showStats }), play, resultSlot);
const yday = yesterday();
if (yday) root.append(yday);

const entry = state.days[key];
if (entry?.done || levels.every(isFinished)) {
  if (!entry?.done) finishDay();
  showResult();
} else {
  startLevel(levels.findIndex((lv) => !isFinished(lv)), false);
}
document.addEventListener('keydown', onKey);

// ---------------------------------------------------------------------------
// Drawing.

function startLevel(i, animate = true) {
  // The new tiles replace the old ones (and the Next button goes): keep a
  // keyboard's place in the puzzle.
  const hadFocus = play.contains(document.activeElement);
  cur = i;
  slots = replay(day[i].tiles, levels[i].steps);
  sel = null;
  op = null;
  hinted = null;
  busy = false;
  const n = day[i].tiles.length;
  tilesRow.style.setProperty('--n', n);
  tilesRow.replaceChildren(
    ...day[i].tiles.map((_, slot) =>
      el(
        'button',
        { class: 'pz-tile pz-tg-tile', type: 'button', 'data-slot': slot, onclick: () => tapTile(slot) },
        el('span', { class: 'pz-tg-key', 'aria-hidden': 'true' }, String(slot + 1)),
        el('span', { class: 'pz-tg-val' }),
      ),
    ),
  );
  goalNum.textContent = String(day[i].target);
  goal.classList.remove('pz-tg-hit');
  actions.hidden = false;
  nextRow.hidden = true;
  refresh();
  setStatus(levels[i].steps.length ? 'Welcome back. Carry on from here.' : i === 0 ? `Tap a number, then ${OPS_TEXT}, then another number.` : `${LEVELS[i].name}: make ${day[i].target}.`);
  if (animate && !reducedMotion()) flash(board, 'pz-tg-enter');
  if (hadFocus) firstTile()?.focus();
}

function firstTile() {
  return tilesRow.querySelector('.pz-tg-tile:not(:disabled)');
}

/** Brings the board, the buttons and the step list up to date. */
function refresh() {
  const p = day[cur];
  const focused = play.contains(document.activeElement) ? document.activeElement : null;
  tilesRow.querySelectorAll('.pz-tg-tile').forEach((tile, slot) => {
    const v = slots[slot];
    const empty = v == null;
    tile.querySelector('.pz-tg-val').textContent = empty ? '' : String(v);
    tile.dataset.len = empty ? '0' : String(String(v).length);
    tile.disabled = empty;
    tile.classList.toggle('pz-tg-empty', empty);
    tile.classList.toggle('pz-tg-made', !empty && v !== p.tiles[slot]);
    tile.classList.toggle('pz-tg-hinted', Boolean(hinted && (hinted[0] === slot || hinted[2] === slot)));
    tile.setAttribute('aria-pressed', String(sel === slot));
    if (empty) tile.setAttribute('aria-hidden', 'true');
    else tile.removeAttribute('aria-hidden');
  });
  for (const b of opButtons) {
    b.setAttribute('aria-pressed', String(op === b.dataset.op));
    b.classList.toggle('pz-tg-idle', sel == null);
    b.classList.toggle('pz-tg-hinted', Boolean(hinted && hinted[1] === b.dataset.op));
  }
  levelItems.forEach((item, i) => {
    if (i === cur && !levels.every(isFinished)) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
    const mark = isFinished(levels[i]) ? markOf(levels[i]) : '';
    item.querySelector('.pz-tg-level-mark').textContent = mark;
    item.classList.toggle('pz-tg-done', Boolean(mark));
  });
  const steps = drawn == null ? levels[cur].steps : levels[cur].steps.slice(0, drawn);
  undoBtn.disabled = busy || steps.length === 0;
  resetBtn.disabled = busy || steps.length === 0;
  hintBtn.disabled = busy;
  showBtn.disabled = busy;
  // The steps so far, as "25 × 4 = 100".
  let s = p.tiles.slice();
  const items = steps.map(([a, o, b]) => {
    const r = tryStep(s, a, o, b);
    const text = formatStep(s[a], o, s[b], r.value);
    s = r.slots;
    return el('li', {}, text);
  });
  stepsList.replaceChildren(...(items.length ? items : [el('li', { class: 'pz-tg-steps-empty' }, 'Your steps show here')]));
  // A control that just went (an emptied tile; Undo or Reset with nothing
  // left to undo) hands the keyboard to the first tile.
  if (focused?.disabled) firstTile()?.focus();
}

function setStatus(text, kind = '', ...extra) {
  status.className = `pz-tg-status${kind ? ` pz-tg-${kind}` : ''}`;
  status.replaceChildren(text, ...extra);
}

function tileNode(slot) {
  return tilesRow.querySelector(`[data-slot="${slot}"]`);
}

// ---------------------------------------------------------------------------
// Moves.

/** The first move of the day: puzzle_start, and the day saved as begun. */
function started() {
  if (state.days[key]?.started) return;
  track('puzzle_start', { puzzle: PUZZLE_ID, day: number, mode: 'daily' });
  persist();
}

function persist() {
  recordDay(state, key, { n: number, done: false, started: true, levels });
  saveState(PUZZLE_ID, state);
}

function tapTile(slot) {
  if (busy || slots[slot] == null) return;
  started();
  hinted = null;
  if (sel == null) {
    sel = slot;
  } else if (sel === slot) {
    sel = null;
    op = null;
  } else if (op == null) {
    sel = slot;
  } else {
    return combine(sel, op, slot);
  }
  refresh();
  showChoice();
}

function tapOp(o) {
  if (busy) return;
  started();
  if (sel == null) {
    flash(tilesRow, 'pz-tg-nudge');
    setStatus('Pick a number first.');
    return;
  }
  op = op === o ? null : o;
  hinted = null;
  refresh();
  showChoice();
}

/** "25 ×, now a number" while a step is being made. */
function showChoice() {
  if (sel == null) setStatus('');
  else if (op == null) setStatus(`${slots[sel]}: now pick ${OPS_TEXT}`);
  else setStatus(`${slots[sel]} ${SYMBOL[op]} …: now pick another number`);
}

function combine(a, o, b) {
  const r = tryStep(slots, a, o, b);
  if (!r.ok) {
    const tile = tileNode(b);
    flash(tile, 'pz-shake');
    op = null;
    refresh();
    setStatus(explain(r.error, slots[a], o, slots[b]), 'err');
    return;
  }
  const text = formatStep(slots[a], o, slots[b], r.value);
  slots = r.slots;
  levels[cur].steps.push([a, o, b]);
  sel = null;
  op = null;
  hinted = null;
  if (r.value === day[cur].target) {
    levels[cur].solved = true;
    solvedNow(b);
    return;
  }
  persist();
  refresh();
  flash(tileNode(b), 'pz-pop');
  setStatus(text);
}

function solvedNow(slot) {
  busy = true;
  const done = levels.every(isFinished);
  if (done) finishDay();
  else persist();
  refresh();
  const tile = tileNode(slot);
  tile.classList.add('pz-good');
  flash(tile, 'pz-pop');
  goal.classList.add('pz-tg-hit');
  flash(goal, 'pz-tg-ring');
  const mark = markOf(levels[cur]);
  setStatus(`You made ${day[cur].target}! ${mark}`, 'win');
  clearTimeout(timer);
  timer = setTimeout(next, SOLVED_PAUSE);
}

function undo() {
  if (busy || levels[cur].steps.length === 0) return;
  const [a, o, b] = levels[cur].steps.pop();
  slots = replay(day[cur].tiles, levels[cur].steps);
  sel = null;
  op = null;
  hinted = null;
  persist();
  refresh();
  setStatus(`Undone: ${slots[a]} ${SYMBOL[o]} ${slots[b]}`);
}

function reset() {
  if (busy || levels[cur].steps.length === 0) return;
  levels[cur].steps = [];
  slots = day[cur].tiles.slice();
  sel = null;
  op = null;
  hinted = null;
  persist();
  refresh();
  setStatus('Back to the starting tiles.');
}

function hint() {
  if (busy) return;
  started();
  const h = hintFor(slots, day[cur].target);
  sel = null;
  op = null;
  if (!h) {
    hinted = null;
    refresh();
    const again = el('button', { class: 'pz-tg-inline', type: 'button', onclick: () => reset() }, 'Reset');
    setStatus(`${day[cur].target} can't be made from these tiles. Undo, or `, 'err', again);
    return;
  }
  levels[cur].hint = true;
  hinted = h.step;
  persist();
  refresh();
  setStatus(`Hint: try ${h.text}${h.left > 1 ? ` (${h.left} steps to go)` : ''}.`, 'hint');
}

function askToShow() {
  if (busy) return;
  started();
  const { close } = modal({
    title: 'Show a shortest way?',
    body: [
      el('p', {}, `This target won't count as solved. You can't come back to it today.`),
      el(
        'div',
        { class: 'pz-tg-confirm' },
        el('button', { class: 'pz-btn', type: 'button', onclick: () => close() }, 'Keep trying'),
        el(
          'button',
          {
            class: 'pz-btn pz-btn-primary',
            type: 'button',
            onclick: () => {
              close();
              showSolution();
            },
          },
          'Show me',
        ),
      ),
    ],
  });
}

async function showSolution() {
  if (busy) return;
  busy = true;
  clearTimeout(timer);
  const p = day[cur];
  const steps = toBoardSteps(p.solution, p.tiles.map((_, i) => i));
  // Saved at once (a reload moves on), then drawn one step at a time.
  levels[cur] = { steps, hint: levels[cur].hint, solved: false, gaveUp: true };
  const lastOne = levels.every(isFinished);
  if (lastOne) finishDay();
  else persist();
  slots = p.tiles.slice();
  sel = null;
  op = null;
  hinted = null;
  drawn = 0;
  refresh();
  setStatus(`A shortest way to ${p.target}:`);
  for (const step of steps) {
    await wait(reducedMotion() ? 150 : SHOW_STEP);
    slots = tryStep(slots, ...step).slots;
    drawn++;
    refresh();
    flash(tileNode(step[2]), 'pz-pop');
  }
  drawn = null;
  tileNode(steps.at(-1)[2]).classList.add('pz-good');
  setStatus(`That's a shortest way: ${steps.length} step${steps.length > 1 ? 's' : ''}.`);
  actions.hidden = true;
  nextRow.hidden = false;
  nextBtn.textContent = lastOne ? 'See your result' : `Next: ${LEVELS[cur + 1]?.name ?? ''} target`;
  nextBtn.focus({ preventScroll: true });
}

function next() {
  clearTimeout(timer);
  const i = levels.findIndex((lv) => !isFinished(lv));
  if (i < 0) showResult(true);
  else startLevel(i);
}

// ---------------------------------------------------------------------------
// The end of the day.

function finishDay() {
  const score = scoreOf(levels);
  recordDay(state, key, { n: number, done: true, started: true, won: score === 3, score, grid: gridOf(levels), at: Date.now(), levels });
  saveState(PUZZLE_ID, state);
  track('puzzle_finish', { puzzle: PUZZLE_ID, day: number, won: score === 3, score, mode: 'daily' });
}

/** The day's result; [now] when it has just been reached (not on a reload). */
function showResult(now = false) {
  // The board goes: the keyboard moves to the result's heading, unless it is
  // somewhere else (a dialog, the site's menu).
  const active = document.activeElement;
  const moveFocus = now && !document.querySelector('dialog[open]') && (!active || active === document.body || play.contains(active));
  busy = true;
  play.hidden = true;
  const score = scoreOf(levels);
  const hints = levels.filter((lv) => lv.solved && lv.hint).length;
  const heading = ['A tricky day', 'One target hit', 'Two out of three', 'All three targets!'][score];
  const withHints = !hints ? '' : hints === 1 && score === 1 ? ' with a hint' : hints === score ? ', all with a hint' : `, ${hints} with a hint`;
  const line =
    score === 0
      ? 'See the shortest ways below, and try again tomorrow.'
      : score === 3 && !hints
        ? 'Every target solved, no hints needed.'
        : `You solved ${score} of 3${withHints}.`;
  const panel = resultPanel({
    heading,
    lines: [line],
    grid: gridOf(levels),
    gridLabel: gridLabel(levels),
    shareTextValue: shareFor(number, levels),
    puzzleId: PUZZLE_ID,
    loadState,
  });
  const ways = el(
    'section',
    { class: 'pz-tg-ways' },
    el('h3', {}, 'Shortest ways'),
    el('ol', { class: 'pz-tg-way-list' }, day.map((p, i) => wayItem(p, i, markOf(levels[i])))),
  );
  panel.insertBefore(ways, panel.querySelector('.pz-countdown'));
  resultSlot.replaceChildren(panel);
  if (moveFocus) {
    const title = panel.querySelector('.pz-result-title');
    title.setAttribute('tabindex', '-1');
    title.focus({ preventScroll: true });
    // Its top just under the site's sticky header, if it is above the screen.
    const head = Math.max(0, document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0);
    const dy = panel.getBoundingClientRect().top - head - 8;
    if (dy < 0) scrollBy({ top: dy, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
}

/** "Yesterday's targets", worked out when opened (null before puzzle #2). */
function yesterday() {
  const yKey = addDays(key, -1);
  if (dayNumber(yKey) < 1) return null;
  const body = el('div', { class: 'pz-tg-yday-body' });
  const details = el('details', { class: 'pz-tg-yday' }, el('summary', {}, "Yesterday's targets"), body);
  details.addEventListener('toggle', () => {
    if (!details.open || body.childElementCount) return;
    const yDay = generateDay(yKey);
    body.append(el('p', { class: 'pz-tg-yday-note' }, `Target #${dayNumber(yKey)}, with a shortest way for each:`), el('ol', { class: 'pz-tg-way-list' }, yDay.map((p, i) => wayItem(p, i, ''))));
  });
  return details;
}

// ---------------------------------------------------------------------------
// Keys, help and stats.

function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || busy || play.hidden) return;
  if (document.querySelector('dialog[open]')) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
  const k = e.key;
  if (/^[1-9]$/.test(k)) {
    const slot = Number(k) - 1;
    if (slot < slots.length) {
      e.preventDefault();
      tapTile(slot);
    }
  } else if (KEY_OPS[k]) {
    e.preventDefault();
    tapOp(KEY_OPS[k]);
  } else if (k === 'Backspace') {
    e.preventDefault();
    undo();
  } else if (k === 'Escape') {
    sel = null;
    op = null;
    refresh();
    showChoice();
  }
}

function showHelp() {
  modal({
    title: 'How to play',
    body: [
      el('p', {}, 'Make the target number from the tiles.'),
      el(
        'ul',
        {},
        el('li', {}, `Tap a number, then ${OPS_TEXT}, then another number. The two become one new tile.`),
        el('li', {}, 'Use each tile once at most. You don’t need them all.'),
        el('li', {}, 'Whole numbers above zero only: no fractions, no negatives.'),
        el('li', {}, 'Three targets a day: easy, medium and hard.'),
        el('li', {}, `${MARKS.solved} solved, ${MARKS.hint} solved with a hint, ${MARKS.none} not solved.`),
      ),
      el('p', { class: 'pz-tg-keys' }, 'Keys: 1–6 pick tiles, + − * / pick the operation, Backspace undoes, Esc clears.'),
    ],
  });
}

function showStats() {
  const today = state.days[key];
  modal({
    title: 'Your stats',
    body: statsView(state, {
      dist: distribution(state, ['0', '1', '2', '3'], (e) => String(e.score)),
      distTitle: 'Targets solved per day',
      highlight: today?.done ? String(today.score) : undefined,
      extra: el('p', { class: 'pz-tg-stats-note' }, 'Solved counts the days with all three targets hit.'),
    }),
  });
}
