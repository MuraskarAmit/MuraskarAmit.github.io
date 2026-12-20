// Higher or Lower: the page (DOM). Rounds, scoring and texts are in ./logic.js.
import { beatFromHash, dateKey, dayNumber, distribution, loadState, markPlayed, recordDay, rng, saveState } from '../kit/core.js';
import { ICONS, el, header, mount, openModal, resultPanel, share, statsView, track } from '../kit/ui.js';
import * as L from './logic.js';

const root = mount(L.ID);
const key = dateKey();
const n = dayNumber(key);
const state = loadState(L.ID);
const beat = beatFromHash();
const reduceMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

root.append(el('p', { class: 'pz-loading pz-hl-wait' }, 'Loading today’s puzzle…'));
fetch(L.DATA_URL)
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  .then((data) => start(L.poolOf(data)))
  .catch(() => {
    root.replaceChildren(el('p', { class: 'pz-hl-error' }, 'Today’s puzzle couldn’t load. Check your connection, then reload the page.'));
  });

/** Counts a value up from 0 (skipped under reduced motion). */
function countUp(node, target, text) {
  return new Promise((done) => {
    if (reduceMotion()) {
      node.textContent = text(target);
      return done();
    }
    const t0 = performance.now();
    const ms = 650;
    let finished = false;
    const end = () => {
      if (finished) return;
      finished = true;
      node.textContent = text(target);
      done();
    };
    const step = (t) => {
      if (finished) return;
      const p = Math.min(1, (t - t0) / ms);
      node.textContent = text(Math.round(target * (1 - (1 - p) ** 3)));
      if (p < 1) requestAnimationFrame(step);
      else end();
    };
    requestAnimationFrame(step);
    setTimeout(end, ms + 400); // in case frames are paused
  });
}

function start(pool) {
  const rounds = L.dailyRounds(pool, key);
  const saved = state.days[key];
  let picks = (saved?.picks ?? []).filter((p) => p === 'higher' || p === 'lower').slice(0, L.ROUNDS);
  let mode = 'daily';
  let busy = false;
  let current = null; // the round on screen
  let endless = null; // {r, run, prevCat, seen}

  const progress = el('div', { class: 'pz-hl-progress' });
  const question = el('p', { class: 'pz-hl-q' });
  const cards = el('div', { class: 'pz-hl-cards' });
  const higher = el('button', { class: 'pz-btn pz-hl-pick', type: 'button', 'data-pick': 'higher' }, el('span', { 'aria-hidden': 'true', class: 'pz-hl-arrow' }, '⬆'), 'Higher');
  const lower = el('button', { class: 'pz-btn pz-hl-pick', type: 'button', 'data-pick': 'lower' }, el('span', { 'aria-hidden': 'true', class: 'pz-hl-arrow' }, '⬇'), 'Lower');
  const actions = el('div', { class: 'pz-hl-actions' }, higher, lower);
  const say = el('p', { class: 'pz-hl-say', 'aria-live': 'polite' });
  const board = el('div', { class: 'pz-hl-board' }, progress, question, cards, actions, say);
  const end = el('div', { class: 'pz-hl-end' });
  const switcher = el('p', { class: 'pz-hl-switch' });

  root.replaceChildren(...[header({ number: n, key, onHelp: showHelp, onStats: showStats }), beatBanner(), board, end, switcher].filter(Boolean));

  function beatBanner() {
    if (beat == null) return null;
    return el(
      'div',
      { class: 'pz-beat pz-hl-beat' },
      el('strong', {}, `Beat ${beat} in a row`),
      el('span', {}, ' A friend’s endless run. '),
      el('button', { class: 'pz-btn pz-btn-primary pz-hl-small', type: 'button', onclick: () => startEndless() }, 'Play endless'),
    );
  }

  function card(c, cat, hidden) {
    const info = L.CATEGORIES[cat];
    const v = info.value(c);
    return el(
      'div',
      { class: 'pz-hl-card' },
      el('p', { class: 'pz-hl-name' }, c.en),
      c.hi && el('p', { class: 'pz-hl-hi', lang: 'hi' }, c.hi),
      el('p', { class: 'pz-hl-label' }, info.label),
      el('p', { class: 'pz-hl-value' }, hidden ? '?' : info.text(v)),
      el('p', { class: 'pz-hl-note' }, info.note && !hidden ? info.note(c) : '\u00a0'),
    );
  }

  function renderProgress() {
    if (mode === 'daily') {
      const { marks } = L.scoreOf(rounds, picks);
      progress.replaceChildren(
        el('span', { class: 'pz-hl-round' }, `Round ${Math.min(picks.length + 1, L.ROUNDS)} of ${L.ROUNDS}`),
        el(
          'ol',
          { class: 'pz-hl-dots', 'aria-label': `${marks.filter(Boolean).length} right so far` },
          rounds.map((_, i) =>
            el('li', { class: i < marks.length ? (marks[i] ? 'pz-hl-ok' : 'pz-hl-miss') : i === picks.length ? 'pz-hl-now' : '' }, i < marks.length ? (marks[i] ? '✓' : '✗') : ''),
          ),
        ),
      );
    } else {
      progress.replaceChildren(
        el('span', { class: 'pz-hl-round' }, `Endless · ${endless.run} in a row`),
        el('span', { class: 'pz-hl-best' }, `Best: ${Math.max(state.best.endless ?? 0, endless.run)}`),
      );
    }
  }

  function show(round) {
    current = round;
    const info = L.CATEGORIES[round.cat];
    question.textContent = info.question;
    cards.replaceChildren(card(round.a, round.cat, false), el('span', { class: 'pz-hl-vs', 'aria-hidden': 'true' }, 'vs'), card(round.b, round.cat, true));
    higher.setAttribute('aria-label', `Higher: ${round.b.en} has ${info.more} than ${round.a.en}`);
    lower.setAttribute('aria-label', `Lower: ${round.b.en} has ${info.less} than ${round.a.en}`);
    waiting(false);
    renderProgress();
  }

  async function pick(choice) {
    if (busy || !current) return;
    busy = true;
    waiting(true);
    const round = current;
    const right = choice === round.answer;
    if (mode === 'daily') {
      if (picks.length === 0) track('puzzle_start', { puzzle: L.ID, day: n, mode: 'daily' });
      picks = [...picks, choice];
      recordDay(state, key, picks.length >= L.ROUNDS ? { n, picks, ...finishedEntry() } : { n, done: false, picks });
      saveState(L.ID, state);
      if (picks.length >= L.ROUNDS) track('puzzle_finish', { puzzle: L.ID, day: n, won: state.days[key].won, score: state.days[key].score, mode: 'daily' });
    } else if (endless.run === 0 && !endless.started) {
      endless.started = true;
      track('puzzle_start', { puzzle: L.ID, day: n, mode: 'practice' });
    }
    const b = cards.lastElementChild;
    const info = L.CATEGORIES[round.cat];
    await countUp(b.querySelector('.pz-hl-value'), info.value(round.b), info.text);
    if (info.note) b.querySelector('.pz-hl-note').textContent = info.note(round.b);
    b.classList.add(right ? 'pz-hl-right' : 'pz-hl-wrong', 'pz-pop');
    b.append(el('p', { class: 'pz-hl-mark' }, right ? '✓ Right' : '✗ Not quite'));
    say.textContent = `${right ? 'Right!' : 'Not quite.'} ${L.revealText(round)}`;
    if (mode === 'endless') {
      if (right) endless.run++;
      renderProgress();
    } else {
      renderProgress();
    }
    await sleep(reduceMotion() ? 1300 : 1100);
    busy = false;
    if (mode === 'daily') {
      if (picks.length >= L.ROUNDS) return showDailyResult(true);
      show(rounds[picks.length]);
    } else if (right) {
      nextEndless(round.b);
    } else {
      endEndless();
    }
  }

  /** Greys the buttons during a reveal; aria-disabled (not disabled) keeps a keyboard user's focus. */
  function waiting(on) {
    for (const b of [higher, lower]) b.setAttribute('aria-disabled', String(on));
  }

  function finishedEntry() {
    const { marks, score } = L.scoreOf(rounds, picks);
    return { done: true, won: score >= L.WIN_AT, score, grid: L.gridOf(marks), at: Date.now() };
  }

  higher.addEventListener('click', () => pick('higher'));
  lower.addEventListener('click', () => pick('lower'));
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea, dialog') || board.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    // H and L anywhere; the arrows only on the board, so they still scroll the page.
    const onBoard = board.contains(document.activeElement);
    if (e.key === 'h' || e.key === 'H' || (onBoard && e.key === 'ArrowUp')) {
      e.preventDefault();
      pick('higher');
    } else if (e.key === 'l' || e.key === 'L' || (onBoard && e.key === 'ArrowDown')) {
      e.preventDefault();
      pick('lower');
    }
  });

  // The daily.
  function playDaily() {
    mode = 'daily';
    end.replaceChildren();
    say.textContent = '';
    if (picks.length >= L.ROUNDS) return showDailyResult(false);
    board.hidden = false;
    show(rounds[picks.length]);
    switcher.replaceChildren(el('button', { class: 'pz-hl-link', type: 'button', onclick: () => startEndless() }, 'Or play endless: how many in a row?'));
  }

  function showDailyResult(now) {
    const { marks, score } = L.scoreOf(rounds, picks);
    board.hidden = true;
    switcher.replaceChildren();
    const heading = score === L.ROUNDS ? 'Perfect 10!' : score >= L.WIN_AT ? 'Great run!' : score >= 5 ? 'Good going!' : 'A tricky one today';
    const panel = resultPanel({
      heading,
      lines: [`${score} of ${L.ROUNDS} right.`],
      grid: L.gridOf(marks),
      gridLabel: `${score} of ${L.ROUNDS} right`,
      shareTextValue: L.shareDaily(n, marks),
      puzzleId: L.ID,
      loadState,
    });
    const keepGoing = el('button', { class: 'pz-btn pz-hl-keep', type: 'button', onclick: () => startEndless() }, 'Keep going: endless');
    panel.querySelector('.pz-countdown')?.before(el('div', { class: 'pz-row' }, keepGoing));
    end.replaceChildren(panel, review(marks));
    if (now) {
      const title = panel.querySelector('.pz-result-title');
      title.setAttribute('tabindex', '-1');
      title.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
    }
  }

  /** The ten rounds with their answers (the facts are the fun part). */
  function review(marks) {
    return el(
      'details',
      { class: 'pz-hl-review' },
      el('summary', {}, 'See all ten answers'),
      el(
        'ol',
        {},
        rounds.map((round, i) => {
          const info = L.CATEGORIES[round.cat];
          return el(
            'li',
            {},
            el('span', { 'aria-label': marks[i] ? 'Right' : 'Wrong' }, marks[i] ? '✓ ' : '✗ '),
            `${round.a.en} ${info.text(info.value(round.a))} · ${round.b.en} ${info.text(info.value(round.b))}`,
          );
        }),
      ),
    );
  }

  // Endless: random pairs until the first miss.
  function startEndless() {
    mode = 'endless';
    const r = rng((Math.random() * 4294967296) >>> 0);
    const first = r.pick(pool);
    endless = { r, run: 0, prevCat: null, seen: [first.id], started: false };
    end.replaceChildren();
    say.textContent = '';
    board.hidden = false;
    root.querySelector('.pz-hl-beat')?.remove();
    switcher.replaceChildren(el('button', { class: 'pz-hl-link', type: 'button', onclick: () => playDaily() }, picks.length >= L.ROUNDS ? 'Back to today’s result' : 'Back to today’s ten'));
    nextEndless(first);
    higher.focus({ preventScroll: true });
  }

  function nextEndless(cur) {
    const round = L.nextRound(endless.r, pool, cur, endless.run, endless.prevCat, endless.seen.slice(-30));
    endless.prevCat = round.cat;
    endless.seen.push(round.b.id);
    show(round);
  }

  function endEndless() {
    const run = endless.run;
    const before = state.best.endless ?? 0;
    state.best.endless = Math.max(before, run);
    markPlayed(state, dateKey());
    saveState(L.ID, state);
    track('puzzle_finish', { puzzle: L.ID, day: n, won: run > before, score: run, mode: 'practice' });
    board.hidden = true;
    const lines = [];
    if (run > before && run > 0) lines.push('A new best!');
    else if (state.best.endless > 0) lines.push(`Your best: ${state.best.endless} in a row.`);
    if (beat != null) lines.push(run > beat ? `You beat ${beat}!` : run === beat ? `You matched ${beat}. One more next time!` : `Your friend’s ${beat} still stands. Try again?`);
    end.replaceChildren(
      el(
        'section',
        { class: 'pz-result', 'aria-live': 'polite' },
        el('h2', { class: 'pz-result-title', tabindex: '-1' }, `${run} in a row`),
        lines.map((t) => el('p', { class: 'pz-result-line' }, t)),
        el(
          'div',
          { class: 'pz-row' },
          el('button', { class: 'pz-btn pz-btn-primary', type: 'button', onclick: () => share(L.shareEndless(run), { puzzleId: L.ID }) }, el('span', { class: 'pz-btn-icon', html: ICONS.share }), 'Share'),
          el('button', { class: 'pz-btn', type: 'button', onclick: () => startEndless() }, el('span', { class: 'pz-btn-icon', html: ICONS.restart }), 'Play again'),
        ),
      ),
    );
    end.querySelector('.pz-result-title').focus({ preventScroll: true });
  }

  function showHelp() {
    openModal({
      title: 'How to play',
      body: el(
        'div',
        {},
        el('p', {}, 'Two countries. You can see the first one’s figure: does the second have more or less? Tap Higher ⬆ or Lower ⬇ (on a keyboard, press H or L).'),
        el('p', {}, 'Each round asks about people, area, the highest point or the share of land under forest. The second country then moves up and a new one arrives.'),
        el('p', {}, 'The daily has ten rounds, the same for everyone; 8 or more right is a win. Endless goes on until your first miss.'),
      ),
    });
  }

  function showStats() {
    const today = state.days[key];
    openModal({
      title: 'Your stats',
      body: statsView(state, {
        dist: distribution(state, L.DIST_LABELS, L.bucketOf),
        distTitle: 'Daily scores (out of 10)',
        wonLabel: 'Won (8+)',
        highlight: today?.done ? L.bucketOf(today) : undefined,
        extra: el('p', { class: 'pz-hl-stat-best' }, `Best endless run: ${state.best.endless ?? 0} in a row`),
      }),
    });
  }

  playDaily();
}
