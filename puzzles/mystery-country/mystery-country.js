// Mystery Country: the page (DOM). Rules and data are in ./logic.js.
import { dateKey, dayNumber, distribution, loadState, recordDay, saveState } from '../kit/core.js';
import { el, header, mount, openModal, resultPanel, statsView, toast, track } from '../kit/ui.js';
import * as L from './logic.js';

const root = mount(L.ID);
const key = dateKey();
const n = dayNumber(key);
const state = loadState(L.ID);
const reduceMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const touch = () => globalThis.matchMedia?.('(pointer: coarse)').matches;

root.append(el('p', { class: 'pz-loading pz-mc-wait' }, 'Loading today’s puzzle…'));
fetch(L.DATA_URL)
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  .then((data) => start(L.prepare(data)))
  .catch(() => {
    root.replaceChildren(el('p', { class: 'pz-mc-error' }, 'Today’s puzzle couldn’t load. Check your connection, then reload the page.'));
  });

/** Outlines load once, when one is first shown. */
let outlines = null;
const loadOutlines = () =>
  (outlines ??= fetch(L.OUTLINES_URL)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j) => j.outlines)
    .catch(() => (outlines = null)));

/** An outline as an SVG silhouette (no labels), never drawn larger than its cap. */
function outlineFigure(id, label) {
  const fig = el('figure', { class: 'pz-mc-shape', 'aria-busy': 'true' }, el('span', { class: 'pz-mc-shape-wait' }, 'Drawing the outline…'));
  loadOutlines().then((all) => {
    const o = all?.[id];
    fig.removeAttribute('aria-busy');
    if (!o) {
      fig.replaceChildren(el('span', { class: 'pz-mc-shape-wait' }, 'The outline couldn’t load.'));
      return;
    }
    const pad = 6;
    const style = o.max ? ` style="max-width:${o.max}px;max-height:${o.max}px"` : '';
    fig.innerHTML = `<svg viewBox="${-pad} ${-pad} ${o.w + 2 * pad} ${o.h + 2 * pad}" role="img" aria-label="${label}"${style}><path d="${o.d}" fill-rule="evenodd"/></svg>`;
  });
  return fig;
}

function start(db) {
  const answer = db.byId.get(L.answerFor(db, n));
  const clues = L.cluesFor(db, answer);
  const saved = state.days[key];
  let game = L.play(answer.id, (saved?.guesses ?? []).filter((id) => db.byId.has(id)));
  if (saved?.done && !game.done) game = { ...game, done: true }; // a finished day stays finished

  // The parts of the page.
  const input = el('input', {
    id: 'pz-mc-input',
    class: 'pz-mc-input',
    type: 'text',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': 'pz-mc-list',
    autocomplete: 'off',
    autocapitalize: 'words',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'go',
    placeholder: 'Type a country',
  });
  const listbox = el('ul', { id: 'pz-mc-list', class: 'pz-mc-list', role: 'listbox', 'aria-label': 'Countries', hidden: true });
  const go = el('button', { class: 'pz-btn pz-btn-primary pz-mc-go', type: 'button' }, 'Guess');
  const entry = el(
    'div',
    { class: 'pz-mc-entry' },
    el('label', { class: 'pz-mc-sr', for: 'pz-mc-input' }, 'Your guess: a country'),
    el('div', { class: 'pz-mc-combo' }, input, listbox),
    go,
  );
  const status = el('p', { class: 'pz-mc-status', 'aria-live': 'polite' });
  const clueList = el('ol', { class: 'pz-mc-clues', 'aria-label': 'Clues' });
  const guessList = el('ol', { class: 'pz-mc-guesses', 'aria-label': 'Your guesses' });
  const end = el('div', { class: 'pz-mc-end' });

  // The box sits between the clues and the guesses, so a wrong guess's new
  // clue (just above it) and feedback (just below) show next to it.
  root.replaceChildren(
    ...[header({ number: n, key, onHelp: showHelp, onStats: showStats }), clueList, entry, status, guessList, end, yesterday(db)].filter(Boolean),
  );

  // Clues: the shown ones, then what comes next.
  let shownClues = 0;
  function renderClues(animate) {
    const count = game.done ? L.MAX_GUESSES : game.clues;
    if (count < shownClues) {
      clueList.replaceChildren();
      shownClues = 0;
    }
    clueList.querySelector('.pz-mc-next')?.remove();
    for (const old of clueList.querySelectorAll('.pz-mc-new')) old.classList.remove('pz-mc-new', 'pz-pop');
    for (let i = shownClues; i < count; i++) {
      const c = clues[i];
      const body = c.kind === 'outline' ? outlineFigure(answer.id, 'The mystery country’s outline') : el('span', { class: 'pz-mc-clue-text' }, c.text);
      const li = el(
        'li',
        { class: `pz-mc-clue pz-mc-${c.kind}${animate && i === count - 1 ? ' pz-pop pz-mc-new' : ''}` },
        el('span', { class: 'pz-mc-clue-n', 'aria-hidden': 'true' }, String(i + 1)),
        el('div', { class: 'pz-mc-clue-body' }, el('span', { class: 'pz-mc-clue-label' }, c.label), body),
      );
      clueList.append(li);
    }
    shownClues = count;
    if (!game.done && count < L.MAX_GUESSES) {
      clueList.append(
        el(
          'li',
          { class: 'pz-mc-next', 'aria-hidden': 'true' },
          el('span', { class: 'pz-mc-clue-n' }, String(count + 1)),
          el('span', {}, `Next clue: ${clues[count].label.toLowerCase()}`),
        ),
      );
    }
    if (count >= L.MAX_GUESSES - 1) loadOutlines(); // get the outline ready for the last clue
  }

  function guessRow(id) {
    const g = db.byId.get(id);
    if (id === answer.id) {
      return el('li', { class: 'pz-mc-guess pz-mc-right' }, el('span', { class: 'pz-mc-guess-name' }, el('span', { 'aria-hidden': 'true' }, '✓ '), g.en), el('span', { class: 'pz-mc-chip pz-mc-yes' }, 'That’s it!'));
    }
    const f = L.feedbackText(L.feedback(g, answer));
    const chip = ([icon, text], cls) => el('span', { class: `pz-mc-chip ${cls}` }, el('span', { class: 'pz-mc-chip-icon', 'aria-hidden': 'true' }, icon), text);
    const regionClass = { '✓': 'pz-mc-yes', '≈': 'pz-mc-near', '✗': 'pz-mc-no' }[f.region[0]];
    return el(
      'li',
      { class: 'pz-mc-guess' },
      el('span', { class: 'pz-mc-guess-name' }, g.en),
      el('span', { class: 'pz-mc-chips' }, chip(f.region, regionClass), f.people && chip(f.people, 'pz-mc-dir'), f.area && chip(f.area, 'pz-mc-dir')),
    );
  }

  function renderGuesses() {
    guessList.replaceChildren(...[...game.guesses].reverse().map(guessRow));
    guessList.hidden = game.guesses.length === 0;
  }

  function renderStatus() {
    status.hidden = entry.hidden = game.done;
    if (game.done) {
      status.textContent = '';
      return;
    }
    const left = L.MAX_GUESSES - game.guesses.length;
    status.textContent = `Guess ${game.guesses.length + 1} of ${L.MAX_GUESSES}${left === 1 ? ': last chance' : ''}`;
  }

  // Suggestions.
  let options = [];
  let active = -1;
  let moved = false; // the arrows chose an option
  function openList() {
    options = L.suggest(db, input.value, { exclude: game.guesses });
    active = -1;
    moved = false;
    listbox.replaceChildren(
      ...options.map((s, i) =>
        el(
          'li',
          {
            id: `pz-mc-opt-${i}`,
            class: 'pz-mc-option',
            role: 'option',
            'aria-selected': 'false',
            onmousedown: (e) => e.preventDefault(), // keep the keyboard up
            onclick: () => submit(s.id),
          },
          el('span', { class: 'pz-mc-option-en' }, s.en),
          s.hi && el('span', { class: 'pz-mc-option-hi', lang: 'hi' }, s.hi),
          s.via && el('span', { class: 'pz-mc-option-via' }, s.via),
        ),
      ),
    );
    const open = options.length > 0;
    listbox.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    input.removeAttribute('aria-activedescendant');
    if (open) {
      fitList();
      highlight(0); // Enter picks the best match
    }
  }
  function closeList() {
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function highlight(i) {
    active = i;
    [...listbox.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === active)));
    const li = listbox.children[active];
    input.setAttribute('aria-activedescendant', li.id);
    li.scrollIntoView({ block: 'nearest' });
  }
  function move(delta) {
    if (listbox.hidden) return openList();
    if (options.length) {
      moved = true;
      highlight((active + delta + options.length) % options.length);
    }
  }
  /** The list stays above the phone's keyboard: no taller than the space under the input. */
  function fitList() {
    const vv = globalThis.visualViewport;
    const bottom = vv ? vv.offsetTop + vv.height : innerHeight;
    const room = bottom - input.getBoundingClientRect().bottom - 10;
    listbox.style.maxHeight = `${Math.max(132, Math.min(320, room))}px`;
  }
  globalThis.visualViewport?.addEventListener('resize', () => !listbox.hidden && fitList());

  input.addEventListener('input', openList);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // A whole name typed counts as typed (so a repeat says so); else the highlighted option.
      const typedName = !moved && L.resolve(db, input.value);
      if (!typedName && !listbox.hidden && options[active]) submit(options[active].id);
      else submit(input.value, true);
    } else if (e.key === 'Escape') {
      closeList();
    }
  });
  input.addEventListener('blur', () => setTimeout(closeList, 120));
  input.addEventListener('focus', () => {
    // On a phone, bring the box up so the list has room above the keyboard.
    if (touch()) {
      setTimeout(() => {
        // Just under the sticky header: the page's scroll-padding-top (the
        // site sets one for its header) counts towards the gap.
        const head = document.querySelector('.site-header')?.offsetHeight ?? 0;
        const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
        entry.style.scrollMarginTop = `${Math.max(0, head + 8 - pad)}px`;
        entry.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
        if (!listbox.hidden) setTimeout(fitList, 350);
      }, 300);
    }
  });
  go.addEventListener('click', () => submit(input.value, true));

  /** A guess: an id (from the list), or typed text when [typed]. */
  function submit(value, typed = false) {
    if (game.done) return;
    const check = typed ? L.checkGuess(db, value, game.guesses) : game.guesses.includes(value) ? L.checkGuess(db, db.byId.get(value).en, game.guesses) : { ok: true, id: value };
    if (!check.ok) {
      toast(check.message);
      entry.classList.remove('pz-shake');
      void entry.offsetWidth;
      entry.classList.add('pz-shake');
      return;
    }
    if (game.guesses.length === 0) track('puzzle_start', { puzzle: L.ID, day: n, mode: 'daily' });
    game = L.play(answer.id, [...game.guesses, check.id]);
    input.value = '';
    closeList();
    if (game.done) {
      finish(true);
      return;
    }
    recordDay(state, key, { n, done: false, guesses: game.guesses });
    saveState(L.ID, state);
    renderClues(true);
    renderGuesses();
    renderStatus();
    const clue = clues[game.clues - 1];
    status.textContent += ` · Not ${db.byId.get(check.id).en}. New clue: ${clue.label}.`;
    // On a phone the keyboard goes down so the new clue and the feedback
    // can be seen; with a keyboard, the next guess can be typed at once.
    if (touch()) input.blur();
    else input.focus({ preventScroll: true });
    requestAnimationFrame(() => keepInView([clueList, clueList.querySelector('.pz-mc-new') ?? entry], guessList.firstElementChild ?? status));
  }

  /**
   * Scrolls as little as it takes to show the first of [tops] that fits on
   * the screen with [last] (else the last of them), down to [last], under the
   * site's sticky header.
   */
  function keepInView(tops, last) {
    const head = Math.max(0, document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0);
    const bottom = last.getBoundingClientRect().bottom;
    const first = tops.find((t) => bottom - t.getBoundingClientRect().top <= innerHeight - head - 16) ?? tops[tops.length - 1];
    const above = first.getBoundingClientRect().top - head - 8;
    const below = bottom - innerHeight + 8;
    const dy = above < 0 ? above : below > 0 ? Math.min(below, above) : 0;
    if (dy) scrollBy({ top: dy, behavior: reduceMotion() ? 'auto' : 'smooth' });
  }

  function finish(now) {
    const score = L.scoreOf(game);
    if (now) {
      recordDay(state, key, { n, done: true, won: game.won, score, grid: L.gridOf(game), at: Date.now(), guesses: game.guesses, country: answer.id });
      saveState(L.ID, state);
      track('puzzle_finish', { puzzle: L.ID, day: n, won: game.won, score, mode: 'daily' });
    }
    renderClues(false);
    renderGuesses();
    renderStatus();
    const guessesWord = (k) => `${k} ${k === 1 ? 'guess' : 'guesses'}`;
    end.replaceChildren(
      answerCard(db, answer, game.won ? 'You found it' : 'Today’s country'),
      resultPanel({
        heading: game.won ? (score === 1 ? 'First guess!' : 'Found it!') : 'Not this time',
        lines: [game.won ? `You found ${answer.en} in ${guessesWord(score)}.` : `It was ${answer.en}. A new country tomorrow.`],
        grid: L.gridOf(game),
        gridLabel: game.won ? `Found in ${guessesWord(score)} of ${L.MAX_GUESSES}` : `Not found in ${L.MAX_GUESSES} guesses`,
        shareTextValue: L.shareFor(n, game),
        puzzleId: L.ID,
        loadState,
      }),
    );
    if (now) {
      end.querySelector('.pz-result-title')?.setAttribute('tabindex', '-1');
      end.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
      end.querySelector('.pz-result-title')?.focus({ preventScroll: true });
    }
  }

  function showHelp() {
    openModal({
      title: 'How to play',
      body: el(
        'div',
        {},
        el('p', {}, 'Guess today’s country in up to six tries. You start with one clue; each wrong guess shows the next one: where it is, people, area, highest point, coast and rivers, and its outline.'),
        el('p', {}, 'After each wrong guess you also see whether the mystery country is in the same region (✓), on the same continent (≈, as the UN groups them: Africa, the Americas, Asia, Europe, Oceania) or neither (✗), and whether it has more or fewer people (↑ ↓) and is bigger or smaller (↑ ↓).'),
        el('p', {}, 'Type a name in English or Hindi and pick it from the list. A new country every day at midnight.'),
      ),
    });
  }

  function showStats() {
    const entryToday = state.days[key];
    openModal({
      title: 'Your stats',
      body: statsView(state, {
        dist: distribution(state, L.DIST_LABELS, L.bucketOf),
        distTitle: 'Guesses',
        highlight: entryToday?.done ? L.bucketOf(entryToday) : undefined,
      }),
    });
  }

  renderClues(false);
  renderGuesses();
  renderStatus();
  if (game.done) finish(false);
}

/** The country's card: names, outline, key facts and links. */
function answerCard(db, c, kicker) {
  const facts = [
    ['Where', L.regionText(db, c.r)],
    c.cap && ['Capital', c.cap],
    ['People', `About ${L.aboutNumber(c.pop)}`],
    ['Area', `${L.grouped(c.area)} km²`],
    c.peak && ['Highest point', `${c.peak[0]}, ${L.grouped(c.peak[1])} m`],
    c.rivers?.length && ['Long rivers', c.rivers.join(', ')],
    c.forest != null && ['Forest', `${L.forestText(c.forest)} of the land`],
  ].filter(Boolean);
  return el(
    'section',
    { class: 'pz-mc-answer', 'aria-label': `${c.en}: facts` },
    outlineFigure(c.id, `Outline of ${c.en}`),
    el(
      'div',
      { class: 'pz-mc-answer-body' },
      el('p', { class: 'pz-mc-kicker' }, kicker),
      el('h2', { class: 'pz-mc-answer-name' }, c.en, c.hi && el('span', { lang: 'hi' }, c.hi)),
      el('dl', { class: 'pz-mc-facts' }, facts.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v)))),
      el(
        'p',
        { class: 'pz-mc-links' },
        el('a', { href: L.pageLink(c) }, `Read about ${c.en}`),
        el('a', { href: L.mapLink(c) }, 'Explore it on the map'),
      ),
    ),
  );
}

/** "Yesterday's country", folded (no spoiler for today). */
function yesterday(db) {
  if (n - 1 < 1) return null;
  const c = db.byId.get(L.answerFor(db, n - 1));
  return el(
    'details',
    { class: 'pz-mc-yesterday' },
    el('summary', {}, 'Yesterday’s country'),
    el('p', {}, el('strong', {}, c.en), c.hi ? ` (${c.hi}) · ` : ' · ', el('a', { href: L.pageLink(c) }, `Read about ${c.en}`)),
  );
}
