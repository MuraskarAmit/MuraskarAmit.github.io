// Make Me Smarter daily puzzles: the shared kit's browser part (DOM).
// The contract is puzzles/README.md.
import {
  PUZZLES,
  dateKey,
  dayNumber,
  formatCountdown,
  formatDay,
  hooks,
  msUntilMidnight,
  puzzlePath,
  stats as computeStats,
} from './core.js';

/**
 * A tiny element builder: el('button', {class: 'pz-btn', onclick}, 'Share').
 * Attributes starting with "on" become listeners; `class`, `text`, `html`
 * (trusted markup only), `style` (object) and data-/aria- attributes work.
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') {
      // Custom properties (--pz-accent) need setProperty; Object.assign drops them.
      for (const [prop, value] of Object.entries(v)) {
        if (prop.startsWith('--')) node.style.setProperty(prop, value);
        else node.style[prop] = value;
      }
    }
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** Sends a GA4 event through the site's analytics.js (nothing when it isn't there). */
export function track(name, params = {}) {
  if (reloading) return;
  try {
    if (typeof globalThis.gtag === 'function') globalThis.gtag('event', name, params);
  } catch {
    // Analytics must never break a puzzle.
  }
}

let toastTimer = 0;
/** A short message at the bottom of the screen, read out by screen readers. */
export function toast(message, ms = 2400) {
  let node = document.querySelector('.pz-toast');
  if (!node) {
    node = el('div', { class: 'pz-toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(node);
  }
  node.textContent = message;
  node.classList.add('pz-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('pz-show'), ms);
}

/**
 * Shares [text]: the phone's share sheet where there is one (touch screens),
 * else copies it. Returns 'shared', 'copied', 'shown' or 'cancelled'.
 */
export async function share(text, { puzzleId } = {}) {
  track('share', { puzzle: puzzleId ?? '' });
  const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches;
  if (navigator.share && coarse) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied. Paste it to a friend.');
    return 'copied';
  } catch {
    // No clipboard (http, old browser): show the text to copy by hand.
    const area = el('textarea', { class: 'pz-share-text', rows: 6, readonly: true }, text);
    openModal({ title: 'Copy your result', body: area });
    area.select();
    return 'shown';
  }
}

/**
 * A modal dialog (native <dialog>: Esc and focus handled by the browser).
 * It sits on <body>, outside the puzzle, so it takes the puzzle's accent
 * (`--pz-accent` of the page's `.pz`, or [accent]). Returns { dialog, close }.
 */
export function openModal({ title, body, onClose, accent }) {
  const close = () => dialog.close();
  const root = document.querySelector('.pz');
  const colour = accent ?? (root ? getComputedStyle(root).getPropertyValue('--pz-accent').trim() : '');
  const dialog = el(
    'dialog',
    { class: 'pz-modal', 'aria-labelledby': 'pz-modal-title', style: colour ? { '--pz-accent': colour } : null },
    el(
      'div',
      { class: 'pz-modal-head' },
      el('h2', { id: 'pz-modal-title', text: title }),
      el('button', { class: 'pz-icon-btn', type: 'button', 'aria-label': 'Close', onclick: close, html: ICONS.close }),
    ),
    el('div', { class: 'pz-modal-body' }, body),
  );
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
  });
  // A click on the backdrop (outside the box) closes it.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

// The date of the puzzle on this page (set by `mount`).
let pageKey = null;
// Set when another tab finished the day first and the page will reload.
let reloading = false;

/** "Today's puzzle is ready. Play it" (the button reloads the page). */
function newDayLine(text = 'Today’s puzzle is ready.', cls = 'pz-countdown pz-newday') {
  return el('p', { class: cls }, `${text} `,
    el('button', { class: 'pz-linkbtn', type: 'button', onclick: () => location.reload() }, 'Play it'));
}

/**
 * "Next puzzle in 4:05:09", counting to the midnight after the puzzle's date
 * [key] (the page's); then it reloads the page for the new puzzle (unless
 * [onMidnight] is given). A puzzle finished after its day ended shows
 * "Today's puzzle is ready" instead. Returns the node.
 */
export function countdown({ label = 'Next puzzle in', onMidnight, key = pageKey ?? dateKey() } = {}) {
  if (dateKey() !== key) return newDayLine();
  const value = el('span', { class: 'pz-countdown-value' });
  const node = el('p', { class: 'pz-countdown' }, `${label} `, value);
  const startKey = key;
  const tick = () => {
    if (!node.isConnected && node.dataset.started) return clearInterval(timer);
    node.dataset.started = '1';
    if (dateKey() !== startKey) {
      clearInterval(timer);
      if (onMidnight) onMidnight();
      else location.reload();
      return;
    }
    value.textContent = formatCountdown(msUntilMidnight());
  };
  const timer = setInterval(tick, 1000);
  value.textContent = formatCountdown(msUntilMidnight());
  return node;
}

/**
 * The bar above a puzzle: "#12 · Sat 21 Dec", then How to play and Stats
 * buttons. [number] null leaves the number out (endless modes).
 */
export function header({ number = dayNumber(), key = dateKey(), onHelp, onStats, extra } = {}) {
  return el(
    'div',
    { class: 'pz-head' },
    el('p', { class: 'pz-day' }, number ? `#${number} · ${formatDay(key)}` : formatDay(key)),
    el(
      'div',
      { class: 'pz-head-actions' },
      extra,
      onHelp && el('button', { class: 'pz-icon-btn', type: 'button', 'aria-label': 'How to play', onclick: onHelp, html: ICONS.help }),
      onStats && el('button', { class: 'pz-icon-btn', type: 'button', 'aria-label': 'Your stats', onclick: onStats, html: ICONS.stats }),
    ),
  );
}

/**
 * The stats box: played, win %, streak, best streak, and an optional
 * distribution ([[label, count]]) drawn as bars, [highlight] marking today's.
 * [wonLabel] names the win % ("Solved"); false leaves it out (puzzles that
 * always finish).
 */
export function statsView(state, { dist, distTitle = 'Your results', highlight, extra, wonLabel = 'Solved' } = {}) {
  const s = computeStats(state);
  const cell = (n, label) => el('div', { class: 'pz-stat' }, el('strong', { text: String(n) }), el('span', { text: label }));
  const max = Math.max(1, ...(dist ?? []).map(([, c]) => c));
  return el(
    'div',
    { class: 'pz-stats' },
    el(
      'div',
      { class: `pz-stat-row${wonLabel === false ? ' pz-stat-row-3' : ''}` },
      cell(s.played, 'Played'),
      wonLabel !== false && cell(`${s.winPct}%`, wonLabel),
      cell(s.current, 'Streak'),
      cell(s.best, 'Best streak'),
    ),
    extra,
    dist &&
      el(
        'div',
        { class: 'pz-dist' },
        el('h3', { text: distTitle }),
        dist.map(([label, count]) =>
          el(
            'div',
            { class: `pz-dist-row${label === highlight ? ' pz-hl' : ''}` },
            el('span', { class: 'pz-dist-label', text: label }),
            el(
              'span',
              { class: 'pz-dist-track' },
              el('span', { class: 'pz-dist-bar', style: { width: `${Math.max(8, (100 * count) / max)}%` } }, String(count)),
            ),
          ),
        ),
      ),
  );
}

/**
 * Links to the other puzzles (with ✓ for those done today) and to the
 * full game. [current] is this puzzle's id.
 */
export function morePuzzles(current, { today = dateKey(), loadState } = {}) {
  const items = PUZZLES.filter((p) => p.id !== current).map((p) => {
    const done = loadState ? computeStats(loadState(p.id), today).doneToday : false;
    return el(
      'a',
      { class: 'pz-more-item', href: puzzlePath(p.id), style: { '--pz-accent': `var(${p.accent})` } },
      el('strong', { text: p.name }),
      el('span', { text: done ? 'Done today ✓' : p.blurb }),
    );
  });
  return el(
    'nav',
    { class: 'pz-more', 'aria-label': 'More puzzles' },
    el('h3', { text: 'More puzzles' }),
    el('div', { class: 'pz-more-grid' }, items),
    el('p', { class: 'pz-more-game' }, el('a', { href: '/play/' }, 'Play the full game: 96 levels of maths, memory and reasoning')),
  );
}

/**
 * The finished-puzzle panel: heading, lines, the share grid (read out as
 * [gridLabel]), Share, the countdown and more puzzles.
 */
export function resultPanel({ heading, lines = [], grid, gridLabel, shareTextValue, puzzleId, loadState, beat }) {
  return el(
    'section',
    { class: 'pz-result', 'aria-live': 'polite' },
    el('h2', { class: 'pz-result-title', text: heading }),
    lines.map((line) => el('p', { class: 'pz-result-line', text: line })),
    beat,
    grid && el('p', { class: 'pz-grid-text', role: 'img', 'aria-label': gridLabel ?? 'Your result' }, grid),
    shareTextValue &&
      el(
        'button',
        { class: 'pz-btn pz-btn-primary', type: 'button', onclick: () => share(shareTextValue, { puzzleId }) },
        el('span', { class: 'pz-btn-icon', html: ICONS.share }),
        'Share',
      ),
    countdown(),
    morePuzzles(puzzleId, { loadState }),
  );
}

/** Line icons (24 px grid, stroke = currentColor), matching the site's. */
export const ICONS = {
  help: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8"/><path d="M12 17.2h.01"/></svg>',
  stats: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><path d="M5 20V11M12 20V5M19 20v-6"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  share: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="ic"><circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1"/></svg>',
  undo: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  hint: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.8.6 1.1 1.4 1.1 2.2h5c0-.8.3-1.6 1.1-2.2A6 6 0 0 0 12 3z"/></svg>',
  restart: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" class="ic"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/></svg>',
};

/**
 * Starts a puzzle page: finds `[data-puzzle="<id>"]`, empties its static
 * placeholder and returns it; tracks puzzle_view. Call once per page.
 */
export function mount(puzzleId) {
  const root = document.querySelector(`[data-puzzle="${puzzleId}"]`);
  if (!root) throw new Error(`No [data-puzzle="${puzzleId}"] on this page`);
  root.replaceChildren();
  root.classList.add('pz-ready');
  pageKey = dateKey();
  // Another tab finished this day first: show its result (storage kept it).
  hooks.onStale = () => {
    reloading = true; // the page is about to reload: no events from it now
    toast('You finished this puzzle in another tab.');
    setTimeout(() => location.reload(), 1500);
  };
  watchDate(root, pageKey);
  track('puzzle_view', { puzzle: puzzleId, day: dayNumber(pageKey) });
  return root;
}

/**
 * Once the date moves past [key] while the page is open (a tab left open
 * overnight, a game played across midnight), a line above the puzzle says
 * the new one is out, with a button that loads it. The game on the page can
 * still be finished; it counts for its own date.
 */
function watchDate(root, key) {
  let shown = false;
  const check = () => {
    if (shown || dateKey() === key) return;
    shown = true;
    clearInterval(timer);
    const n = dayNumber();
    const line = newDayLine(n > 0 ? `Puzzle #${n} is out.` : 'Today’s puzzle is out.', 'pz-newday pz-newday-banner');
    line.setAttribute('role', 'status');
    root.before(line);
  };
  const timer = setInterval(check, 30_000);
  document.addEventListener('visibilitychange', () => document.hidden || check());
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, check, { capture: true, passive: true });
}
