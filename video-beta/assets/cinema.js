import { playableFilms, filterFilms, artworkURL, escapeHTML, trustedMediaURL, playbackState, continueRows, continueChoice, createProgressWriter } from './library.js?v=5';

const $ = id => document.getElementById(id);
const forms = ['signin-form', 'signup-form', 'reset-form'].map($);
const authDialog = $('auth-dialog'), details = $('details-dialog'), player = $('player-dialog');
const video = $('native-player');
let client, authRedirect, apiURL, apiKey, ready = false, user = null;
let films = [], rows = new Map(), collection = 'all', current, playing, didPlay = false, restored = false;
let generation = 0, authRun = 0, authMode = 'signin', toastTimer, lastSave = 0, accessToken = '';
let checking = false, queuedCheck = false, detailFilm = null;
const continuePending = new Map(), continueIntents = new Map(), suppressed = new Set();
let undoAction = null;
const openers = new Map();
const RESET_KEY = 'netvista-watch-reset-after';
for (const id of ['account-controls', 'authenticated-app', 'auth-dialog', 'details-dialog', 'player-dialog']) $(id).setAttribute('data-clarity-mask', '');

// Fail closed before loading the shared remote SDK: never native-submit passwords.
forms.forEach(form => form.addEventListener('submit', event => event.preventDefault()));
$('year').textContent = new Date().getFullYear();
// Button, keyboard and swipe navigation share the same index. Never start
// a movie (or swap artwork on a timer) while someone is reading the page.
function spotlight(id, labels, select) {
  const controls = $(id);
  const surface = controls.closest('.billboard');
  controls.hidden = labels.length < 2;
  controls.innerHTML = `<button type="button" data-step="-1" aria-label="Previous slide"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    ${labels.map((label, index) => `<button type="button" data-slide="${index}" aria-label="${escapeHTML(label)}" aria-pressed="false"></button>`).join('')}
    <button type="button" data-step="1" aria-label="Next slide"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>`;
  let index = -1, start;
  const dots = [...controls.querySelectorAll('[data-slide]')];
  function show(next) {
    if (index === next || !labels.length) return;
    const old = index;
    index = (next + labels.length) % labels.length;
    dots.forEach((dot, n) => dot.setAttribute('aria-pressed', String(n === index)));
    select(index);
    if (old !== -1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      surface.querySelector('.billboard-copy').animate?.([{ opacity: .55, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], 275);
    }
  }
  controls.onclick = event => {
    const button = event.target.closest('button');
    if (button) show(button.hasAttribute('data-step') ? index + Number(button.dataset.step) : Number(button.dataset.slide));
  };
  controls.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    show(index + (event.key === 'ArrowRight' ? 1 : -1));
    dots[index].focus({preventScroll: true});
  };
  surface.ontouchstart = event => {
    start = event.touches.length === 1 && !event.target.closest('button,a') ? event.touches[0] : null;
  };
  surface.ontouchend = event => {
    if (!start) return;
    const end = event.changedTouches[0], dx = end.clientX - start.clientX, dy = end.clientY - start.clientY;
    start = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 2) show(index + (dx < 0 ? 1 : -1));
  };
  show(0);
}
// Public collection artwork is separate from the authenticated catalogue.
const highlights = [
  ['', 'Originals', $('welcome-text').textContent],
  ['mystery', 'Mystery', 'An old broadcast breaks the silence. Somewhere in the static is a clue to what happened to a missing town.'],
  ['drama', 'Drama', 'The last class of the day starts like any other. By the time it ends, nobody will remember it that way.'],
  ['suspense', 'Suspense', 'A voice on the radio. A discovery in a classroom. Follow the clues in two independent films.'],
  ['historical', 'Historical', 'In 1939, a town disappears. A recording survives. Listen closely to what was left behind.']
];
spotlight('welcome-selector', highlights.map(([,name]) => name), index => {
  const [genre, name, text] = highlights[index];
  $('welcome-title').textContent = name;
  $('welcome').dataset.theme = genre;
  $('start-watching').dataset.genre = genre;
  $('welcome-text').textContent = text;
  document.querySelectorAll('.scenery img').forEach((img, n) => img.classList.toggle('is-current', index === n));
});
let destination = '', requestedGenre = '';
function byGenre(film) {
  const genre = $('genre-filter').value;
  if (!genre) return true;
  const groups = {
    'dark-echoes-1939': ['historical', 'mystery', 'suspense'],
    'final-lesson-ap-1': ['drama', 'mystery', 'suspense']
  };
  return groups[film.id]?.includes(genre) ?? false;
}
// Use the smaller, matching cover on the catalogue and spotlight.
function cover(film) {
  const artwork = artworkURL(film);
  // The supplied thumbnail for this film contains an embedded gallery strip.
  if (artwork === '/assets/images/photos/dark-echoes.jpg') return '/video-beta/assets/village.webp';
  return artwork === '/assets/images/photos/final-lesson.jpg' ? '/assets/images/photos/final-lesson-cover-1280.jpg' : artwork;
}
function updateHeroProgress() {
  if (!current) return;
  const row = rowFor(current.id), resume = !row.completed && row.position_seconds > 0;
  $('hero-watch-label').textContent = resume ? ' Resume' : row.completed ? ' Play again' : ' Play film';
  $('hero-progress').hidden = !resume && !row.completed;
  $('hero-progress').textContent = row.completed ? 'Watched' : time(row.position_seconds);
}
function status(message, error = false) {
  $('auth-status').textContent = message;
  $('auth-status').hidden = !message;
  $('auth-status').classList.toggle('is-error', error);
}
function notify(message, undo = null) {
  clearTimeout(toastTimer);
  undoAction = undo;
  $('toast').textContent = message;
  if (undo) {
    const button = document.createElement('button');
    button.id = 'toast-undo'; button.type = 'button'; button.className = 'text-link';
    button.textContent = 'Undo';
    button.addEventListener('click', () => { const action = undoAction; undoAction = null; action?.(); });
    $('toast').append(' ', button);
  }
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; undoAction = null; }, undo ? 12000 : 6000);
}
function mode(value) {
  authMode = ['signin', 'signup', 'reset'].includes(value) ? value : 'signin';
  forms.forEach(form => { form.hidden = form.id !== authMode + '-form'; });
  document.querySelectorAll('[data-auth-mode]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.authMode === authMode));
    button.classList.toggle('is-active', button.dataset.authMode === authMode);
  });
  $('auth-title').textContent = authMode === 'signup' ? 'Join Watch for free.' : authMode === 'reset' ? 'Reset your password.' : 'Welcome back.';
  $('auth-description').textContent = authMode === 'signup' ? 'Create one account for watching films and using NetVista Editor.' : authMode === 'reset' ? 'Enter your account email. The reset link opens the secure NetVista account page.' : 'Sign in to Watch with your NetVista account.';
}
function openAuth(value) {
  mode(value); status(ready ? '' : 'Connecting securely…');
  openers.set(authDialog, document.activeElement);
  if (!authDialog.open) authDialog.showModal();
}
function lock() {
  // Erase all previous-account data, not just hide the old account's library.
  if (player.open) player.close();
  if (details.open) details.close();
  video.pause(); video.removeAttribute('src'); video.load();
  user = null; accessToken = ''; films = []; rows.clear(); current = null; playing = null; detailFilm = null;
  continuePending.clear(); continueIntents.clear(); suppressed.clear();
  clearTimeout(toastTimer); undoAction = null; $('toast').hidden = true; $('toast').textContent = '';
  generation++;
  if ($('nav-toggle').getAttribute('aria-expanded') === 'true') $('nav-toggle').click();
  for (const id of ['film-grid', 'continue-grid', 'saved-grid']) $(id).replaceChildren();
  $('hero-art').removeAttribute('src'); video.removeAttribute('poster');
  $('details-art').removeAttribute('src');
  $('hero-selector').onclick = $('hero-selector').onkeydown = null;
  $('home').ontouchstart = $('home').ontouchend = null;
  for (const id of ['hero-selector', 'hero-title', 'hero-description', 'hero-progress', 'details-title', 'details-description', 'player-title']) $(id).replaceChildren();
  delete $('home').dataset.film; delete details.dataset.film;
  for (const id of ['hero-save', 'details-save']) {
    const button = $(id);
    delete button.dataset.save;
    button.removeAttribute('aria-label');
    button.setAttribute('aria-pressed', 'false');
    button.textContent = id === 'hero-save' ? '+' : '+ My List';
  }
  for (const id of ['hero-watch', 'details-watch']) delete $(id).dataset.watch;
  delete $('hero-details').dataset.details;
  for (const id of ['details-continue', 'player-continue']) {
    $(id).dataset.continue = ''; $(id).checked = false;
  }
  $('list-count').textContent = '0';
  $('hero-watch-label').textContent = 'Play film';
  $('details-watch').textContent = '▶ Play film';
  $('film-search').value = ''; $('genre-filter').value = ''; collection = 'all';
  $('account-email').textContent = '';
  $('authenticated-app').hidden = true; $('welcome').hidden = false;
  $('home').hidden = true;
  for (const id of ['primary-nav', 'browse-search', 'account-controls', 'nav-toggle']) $(id).hidden = true;
  $('guest-controls').hidden = false;
  document.querySelector('meta[name="robots"]').content = 'index, follow';
  $('site-header').classList.remove('is-watching');
  updatePlan();
}
function updatePlan() {
  const action = $('free-plan-action'); if (!action) return;
  action.disabled = Boolean(user); action.textContent = user ? 'Current plan' : 'Join for free';
  if (user) action.removeAttribute('data-auth'); else action.dataset.auth = 'signup';
}
async function deadline(operation) {
  let timer;
  try { return await Promise.race([operation(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Connection timed out. Please try again.')), 20000); })]); }
  finally { clearTimeout(timer); }
}
async function writeDeadline(operation) {
  // Abort the request itself, not only a Promise.race: otherwise a timed-out
  // old write can land after the next queued membership change.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try { return await operation(controller.signal); }
  finally { clearTimeout(timer); }
}
function rowFor(id) { return rows.get(id) || { film_id: id, position_seconds: 0, duration_seconds: 0, completed: false, saved: false, last_watched_at: null }; }
function savedIds() { return new Set([...rows.values()].filter(row => row.saved).map(row => row.film_id)); }
function time(value) {
  const seconds = Math.max(0, Math.floor(value || 0));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function card(film, continued = false) {
  const id = escapeHTML(film.id), row = rowFor(film.id);
  const percentage = row.duration_seconds > 0 ? Math.min(100, row.position_seconds / row.duration_seconds * 100) : 0;
  const resume = !row.completed && row.position_seconds > 0;
  return `<article class="film-card" data-film="${id}"><button class="film-art" type="button" data-watch="${id}" aria-label="${resume ? 'Resume' : 'Watch'} ${escapeHTML(film.title)}"><img src="${escapeHTML(cover(film))}" alt="" loading="lazy" decoding="async"><span class="card-play" aria-hidden="true"><svg class="play-icon" viewBox="0 0 24 24"><path d="m7 4 13 8-13 8Z"/></svg></span><span class="card-original" aria-hidden="true">${escapeHTML(film.title)}</span></button>${continued ? `<div class="progress-track" role="progressbar" aria-label="Playback progress" aria-valuenow="${Math.round(percentage)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percentage}%"></span></div>` : ''}<div class="card-copy"><h3>${escapeHTML(film.title)}</h3><p class="card-label">${resume ? 'Resume at ' + time(row.position_seconds) : row.completed ? 'Watched' : escapeHTML(film.format)}</p><div class="card-actions"><button class="text-link" data-watch="${id}" type="button">${resume ? 'Resume' : 'Play'} <span aria-hidden="true">▶</span></button><button class="text-link" data-details="${id}" type="button">Details</button><button class="text-link save-link" data-save="${id}" type="button" aria-pressed="${row.saved}">${row.saved ? '✓ Saved' : '+ My List'}</button></div>${continued ? `<label class="continue-choice"><input class="continue-toggle" type="checkbox" data-continue="${id}" checked aria-label="Keep ${escapeHTML(film.title)} in Continue watching"><span>Keep in Continue watching</span></label>` : ''}</div></article>`;
}
function updateContinueControls() {
  for (const [element, film] of [[$('details-continue'), detailFilm], [$('player-continue'), playing]]) {
    if (!element) continue;
    const row = film && rowFor(film.id);
    element.dataset.continue = film?.id || '';
    const available = row && !row.completed && (row.duration_seconds > 0 || row.position_seconds > 0 || row.last_watched_at || playing?.id === film.id);
    element.closest('.continue-choice').hidden = !available;
  }
  document.querySelectorAll('[data-continue]').forEach(input => {
    const id = input.dataset.continue; if (!id) return;
    input.checked = Boolean(rowFor(id).last_watched_at) && !rowFor(id).completed;
    input.disabled = continuePending.has(id);
    input.closest('.continue-choice')?.setAttribute('aria-busy', String(input.disabled));
  });
}
function updateSavedControls() {
  $('list-count').textContent = savedIds().size;
  document.querySelectorAll('[data-save]').forEach(button => {
    const film = films.find(item => item.id === button.dataset.save);
    if (!film) return;
    const active = rowFor(film.id).saved;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', `${active ? 'Remove' : 'Save'} ${film.title} ${active ? 'from' : 'to'} My List`);
    button.textContent = button.classList.contains('round-button') ? (active ? '✓' : '+') : (active ? '✓ Saved' : '+ My List');
  });
}
function renderLibrary() {
  if (!user) return;
  const saved = savedIds(), matches = filterFilms(films.filter(byGenre), $('film-search').value, saved, collection === 'saved');
  $('film-grid').innerHTML = matches.map(film => card(film)).join('');
  const recent = continueRows([...rows.values()]).map(row => films.find(film => film.id === row.film_id)).filter(Boolean);
  $('continue-grid').innerHTML = recent.map(film => card(film, true)).join('');
  $('continue-empty').hidden = recent.length > 0;
  $('continue-watching').classList.toggle('is-empty', !recent.length);
  updateHeroProgress();
  const savedFilms = films.filter(film => saved.has(film.id));
  $('saved-grid').innerHTML = savedFilms.map(film => card(film)).join('');
  $('saved-empty').hidden = savedFilms.length > 0;
  const genreName = highlights.find(([key]) => key && key === $('genre-filter').value)?.[1];
  $('library-title').textContent = collection === 'saved' ? 'My List' : genreName || 'NetVista Originals';
  $('library-eyebrow').textContent = collection === 'saved' ? 'YOUR COLLECTION' : 'INDEPENDENT CINEMA';
  $('library-note').textContent = `${matches.length} film${matches.length === 1 ? '' : 's'}`;
  $('results-status').textContent = `${matches.length} film${matches.length === 1 ? '' : 's'} found.`;
  $('film-empty').hidden = matches.length > 0;
  $('empty-title').textContent = collection === 'saved' && !saved.size ? 'Make it your list.' : 'No films found.';
  $('empty-copy').textContent = collection === 'saved' && !saved.size ? 'Save a film with + My List to find it here.' : 'Try another title or clear your search.';
  document.querySelectorAll('[data-collection]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.collection === collection)));
  updateSavedControls();
  updateContinueControls();
}
function featureFilm(id) {
  const film = films.find(item => item.id === id); if (!film) return;
  current = film;
  $('home').dataset.film = id;
  $('hero-art').src = cover(film);
  $('hero-title').textContent = film.title; $('hero-description').textContent = film.description;
  $('hero-format').textContent = film.format;
  $('hero-watch').dataset.watch = id; $('hero-details').dataset.details = id; $('hero-save').dataset.save = id;
  updateHeroProgress();
  updateSavedControls();
}
const progressWriter = createProgressWriter({
  identity: () => user ? { id: user.id, generation, accessToken } : null,
  rowFor,
  async write(row, owner, { keepalive = false } = {}) {
    const snapshot = { user_id: owner.id, film_id: row.film_id, position_seconds: row.position_seconds, duration_seconds: row.duration_seconds, completed: row.completed, saved: row.saved, last_watched_at: row.last_watched_at };
    if (keepalive) {
      // Keepalives share the same queue as SDK writes; they must never race a
      // removal or carry an older full-row snapshot over a newer user choice.
      const response = await writeDeadline(signal => fetch(apiURL + '/rest/v1/watch_progress?on_conflict=user_id,film_id', {
        method: 'POST', keepalive: true, signal, headers: { apikey: apiKey, Authorization: 'Bearer ' + owner.accessToken,
          'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(snapshot)
      }));
      if (!response.ok) throw new Error('Playback sync failed.');
    } else {
      const result = await writeDeadline(signal => {
        const request = client.from('watch_progress').upsert(snapshot, { onConflict: 'user_id,film_id' });
        return typeof request.abortSignal === 'function' ? request.abortSignal(signal) : request;
      });
      if (result.error) throw result.error;
    }
  }
});
async function persist(row, options = {}) {
  if (options === true) options = { message: true };
  const result = await progressWriter.enqueue(row.film_id, options);
  if (result.stale) return false;
  if (result.ok) {
    $('player-status').textContent = 'Playback position saved to your account.';
    if (options.message) notify('My List saved to your account.');
  } else if (!options.quiet) {
    $('player-status').textContent = 'Could not sync yet. Keep this page open and try again.';
    notify('Account sync failed. Please try again when connected.');
  }
  return result.ok;
}
function restoreContinueFocus(original, id) {
  // Undo is about to be replaced by the success message. Return its focus to
  // the restored shelf control instead of leaving focus on a detached button.
  if (original?.id !== 'toast-undo' && original?.isConnected && original.getClientRects().length && !original.disabled) { original.focus(); return; }
  const visible = [...document.querySelectorAll('[data-continue]')].find(input => input.dataset.continue === id && input.getClientRects().length && !input.disabled);
  if (visible) visible.focus();
  else if (!details.open && !player.open) ($('continue-grid').querySelector('button') || $('continue-empty')).focus();
}
async function chooseContinue(id, keep, { undo = false } = {}) {
  if (!user || !films.some(film => film.id === id)) return;
  const owner = user.id, version = generation, intent = (continueIntents.get(id) || 0) + 1;
  continueIntents.set(id, intent);
  const original = document.activeElement, previous = rowFor(id).last_watched_at;
  const wasSuppressed = suppressed.has(id);
  if (keep) suppressed.delete(id); else suppressed.add(id);
  const next = continueChoice(rowFor(id), keep);
  rows.set(id, next); continuePending.set(id, intent);
  renderLibrary();
  // The card disappears immediately, so keyboard focus moves to the next
  // available resume control. Detail/player checkboxes stay in place.
  restoreContinueFocus(original, id);
  const ok = await persist(next, { quiet: true });
  if (!user || user.id !== owner || generation !== version || continueIntents.get(id) !== intent) return;
  continuePending.delete(id);
  if (!ok) {
    // Restore only membership, retaining playback/checkpoint and My List edits
    // made while the network request was in flight.
    rows.set(id, { ...rowFor(id), last_watched_at: previous });
    if (wasSuppressed) suppressed.add(id); else suppressed.delete(id);
    renderLibrary();
    restoreContinueFocus(original, id);
    notify('Could not save that change. Your Continue watching choice was restored; please try again.');
    return;
  }
  renderLibrary();
  restoreContinueFocus(original, id);
  if (keep) notify(undo ? 'Restored to Continue watching.' : 'Added to Continue watching.');
  else notify('Removed from Continue watching. Your resume point and My List are unchanged.', () => {
    if (user?.id === owner && generation === version && continueIntents.get(id) === intent) chooseContinue(id, true, { undo: true });
  });
}
async function saveFilm(id) {
  if (!user || !films.some(film => film.id === id)) return;
  const row = { ...rowFor(id), saved: !rowFor(id).saved }; rows.set(id, row);
  const original = document.activeElement;
  const focused = original?.dataset.save === id;
  const grid = original?.closest?.('.film-grid');
  renderLibrary();
  if (focused) {
    if (original.isConnected) original.focus();
    else [...(grid || document).querySelectorAll('[data-save]')].find(button => button.dataset.save === id && button.getClientRects().length)?.focus();
  }
  await persist(row, true);
}
function openDetails(id) {
  const film = films.find(item => item.id === id); if (!film || !user) return;
  detailFilm = film; details.dataset.film = id;
  openers.set(details, document.activeElement);
  $('details-title').textContent = film.title; $('details-description').textContent = film.description;
  $('details-format').textContent = film.format; $('details-art').src = cover(film); $('details-art').alt = '';
  $('details-watch').dataset.watch = id; $('details-save').dataset.save = id;
  $('details-watch').textContent = rowFor(id).position_seconds > 0 && !rowFor(id).completed ? '▶ Resume film' : '▶ Play film';
  updateSavedControls(); updateContinueControls(); details.showModal();
}
function snapshotPlayback(ended = video.ended) {
  if (!user || !playing || !didPlay) return null;
  const row = { ...rowFor(playing.id), ...playbackState(video.currentTime, video.duration, ended), last_watched_at: suppressed.has(playing.id) ? null : new Date().toISOString() };
  rows.set(playing.id, row); return row;
}
function savePlayback(force = false) {
  const row = snapshotPlayback(); if (!row) return;
  if (!force && Date.now() - lastSave < 15000) return;
  lastSave = Date.now(); persist(row); renderLibrary();
}
function watchFilm(id) {
  const film = films.find(item => item.id === id); if (!film || !user || !trustedMediaURL(film.mediaUrl)) return;
  if (player.open) { savePlayback(true); playing = null; didPlay = false; video.pause(); }
  openers.set(player, document.activeElement); if (details.open) details.close();
  playing = film; didPlay = false; restored = false; lastSave = 0;
  // A deliberate new playback session opts the film back in; pause/resume and
  // checkpoints inside a session never override an unticked choice.
  suppressed.delete(id);
  continueIntents.set(id, (continueIntents.get(id) || 0) + 1); continuePending.delete(id);
  $('player-title').textContent = film.title; $('player-status').textContent = 'Your playback position will save automatically.';
  video.src = trustedMediaURL(film.mediaUrl); video.poster = artworkURL(film);
  updateContinueControls();
  if (!player.open) player.showModal();
  video.load(); // Native controls remain usable if autoplay is restricted.
  video.play().catch(() => { $('player-status').textContent = 'Press play to start. Your position saves automatically.'; });
}
video.addEventListener('loadedmetadata', () => {
  if (!playing || restored) return;
  const row = rowFor(playing.id);
  if (!row.completed && row.position_seconds > 0 && Number.isFinite(video.duration)) video.currentTime = Math.min(row.position_seconds, Math.max(0, video.duration - 1));
  restored = true;
});
video.addEventListener('playing', () => { didPlay = true; savePlayback(true); });
video.addEventListener('timeupdate', () => savePlayback());
for (const event of ['pause', 'seeked', 'ended']) video.addEventListener(event, () => savePlayback(true));
video.addEventListener('error', () => { $('player-status').textContent = 'The film could not load. Check your connection, close the player and try again.'; });
$('restart-film').addEventListener('click', () => {
  if (!playing) return;
  rows.set(playing.id, { ...rowFor(playing.id), completed: false, position_seconds: 0 });
  video.currentTime = 0; video.play().catch(() => {}); savePlayback(true);
});
function keepaliveProgress() {
  const row = snapshotPlayback(); if (!row || !accessToken) return;
  // On page exit an ordinary SDK request may be cancelled. Keepalive is best
  // effort, backed by the 15-second checkpoints and pause/close saves.
  persist(row, { keepalive: true, quiet: true });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) keepaliveProgress(); });
window.addEventListener('pagehide', keepaliveProgress);

for (const dialog of [authDialog, details, player]) {
  dialog.addEventListener('close', () => {
    if (dialog === authDialog) { $('signin-password').value = ''; $('signup-password').value = ''; }
    if (dialog === player) { savePlayback(true); playing = null; didPlay = false; video.pause(); video.removeAttribute('src'); video.load(); updateContinueControls(); }
    requestAnimationFrame(() => {
      if ([authDialog, details, player].some(item => item.open)) return;
      const opener = openers.get(dialog);
      if (opener?.isConnected && opener.getClientRects().length) opener.focus();
      else (user ? $('hero-watch') : $('guest-controls').querySelector('button'))?.focus();
    });
  });
  let backdrop = false;
  const outside = event => { const r = dialog.getBoundingClientRect(); return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom; };
  dialog.addEventListener('pointerdown', event => { backdrop = event.target === dialog && outside(event); });
  dialog.addEventListener('click', event => { if (backdrop && event.target === dialog && outside(event)) dialog.close(); backdrop = false; });
}
function showView(view, scroll = true) {
  if (!user && view !== 'plans') { openAuth('signin'); return; }
  if (user) {
    if (view === 'films' || view === 'home') {
      collection = 'all'; $('film-search').value = '';
      $('genre-filter').value = view === 'films' ? requestedGenre : '';
      requestedGenre = '';
    }
    renderLibrary();
  }
  document.querySelectorAll('[data-view]').forEach(link => {
    const active = link.dataset.view === view; link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  const id = { list: 'my-list', films: 'films', continue: 'continue-watching', about: 'beta', plans: 'plans', home: 'home' }[view] || 'home';
  if (scroll) $(id).scrollIntoView({ behavior: 'instant', block: 'start' });
}
function viewFromHash() { return ({ '#my-list': 'list', '#films': 'films', '#continue-watching': 'continue', '#beta': 'about', '#plans': 'plans' })[location.hash] || 'home'; }
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-watch],[data-details],[data-save],[data-close],[data-collection],[data-view],[data-auth],[data-auth-mode]');
  if (!target) return;
  if (target.dataset.auth) { event.preventDefault(); destination = target.dataset.destination || 'home'; requestedGenre = target.dataset.genre || ''; openAuth(target.dataset.auth); }
  else if (target.dataset.authMode) { mode(target.dataset.authMode); status(''); }
  else if (target.dataset.close) $(target.dataset.close).close();
  else if (target.dataset.watch) { event.preventDefault(); watchFilm(target.dataset.watch); }
  else if (target.dataset.details) openDetails(target.dataset.details);
  else if (target.dataset.save) saveFilm(target.dataset.save);
  else if (target.dataset.collection) { collection = target.dataset.collection; renderLibrary(); }
  else if (target.dataset.view) { event.preventDefault(); const hash = { home: 'home', films: 'films', list: 'my-list', continue: 'continue-watching', about: 'beta', plans: 'plans' }[target.dataset.view]; if (hash) { history.replaceState(null, '', '#' + hash); showView(target.dataset.view); } }
});
document.addEventListener('change', event => {
  const input = event.target.closest('input[data-continue]');
  if (input && !input.disabled && input.dataset.continue) chooseContinue(input.dataset.continue, input.checked);
});
$('film-search').addEventListener('input', renderLibrary);
$('genre-filter').addEventListener('change', renderLibrary);
$('browse-search').addEventListener('click', () => { showView('films'); $('film-search').focus(); });
$('reset-library').addEventListener('click', () => { $('film-search').value = ''; $('genre-filter').value = ''; collection = 'all'; renderLibrary(); $('film-search').focus(); });
window.addEventListener('hashchange', () => { if (user || viewFromHash() === 'plans') showView(viewFromHash()); });

async function refreshAccount() {
  if (!ready) return;
  if (checking) { queuedCheck = true; return; }
  checking = true;
  const run = ++authRun;
  let verifiedAccount = false;
  try {
    const verified = await deadline(() => client.auth.getUser());
    if (run !== authRun) return;
    if (verified.error || !verified.data?.user || verified.data.user.is_anonymous) { lock(); return; }
    const next = verified.data.user;
    const changed = user?.id !== next.id;
    if (changed) lock();
    user = next;
    const session = await deadline(() => client.auth.getSession());
    if (run !== authRun) return;
    if (session.error || session.data?.session?.user?.id !== next.id) { lock(); return; }
    accessToken = session.data?.session?.access_token || '';
    if (!accessToken) { lock(); return; }
    verifiedAccount = true;
    const version = generation;
    $('authenticated-app').hidden = false; $('welcome').hidden = true;
    for (const id of ['primary-nav', 'browse-search', 'account-controls', 'nav-toggle']) $(id).hidden = false;
    $('guest-controls').hidden = true; $('account-email').textContent = user.email || 'NetVista account';
    $('site-header').classList.add('is-watching');
    updatePlan();
    document.querySelector('meta[name="robots"]').content = 'noindex, nofollow';
    if (authDialog.open) authDialog.close();
    if (films.length && !changed) return;
    $('library-status').textContent = 'Loading your cinema…'; $('library-status').hidden = false; $('catalog-retry').hidden = true;
    const response = await deadline(() => fetch('/api/watch/catalog', { headers: { Authorization: 'Bearer ' + accessToken }, cache: 'no-store' }));
    if (version !== generation || run !== authRun) return;
    if (response.status === 401) { lock(); status('Your session expired. Sign in again.', true); openAuth('signin'); return; }
    if (!response.ok) throw new Error('Could not load the film collection.');
    const data = await response.json();
    films = playableFilms(Array.isArray(data.films) ? data.films : []).filter(film => trustedMediaURL(film.mediaUrl));
    if (!films.length) throw new Error('No playable films are available yet.');
    const historyResult = await deadline(() => client.from('watch_progress').select('film_id,position_seconds,duration_seconds,completed,saved,last_watched_at').eq('user_id', user.id));
    if (version !== generation || run !== authRun) return;
    if (historyResult.error) {
      // Do not overwrite unknown server rows with an empty local history.
      films = []; throw new Error('Your viewing history could not load. Please retry before watching.');
    }
    rows = new Map((historyResult.data || []).filter(row => films.some(film => film.id === row.film_id)).map(row => [row.film_id, row]));
    $('home').hidden = false;
    document.querySelectorAll('#authenticated-app [data-enhance]').forEach(element => { element.hidden = false; });
    const featured = [...films].sort((a, b) => Number(b.id === 'final-lesson-ap-1') - Number(a.id === 'final-lesson-ap-1'));
    spotlight('hero-selector', featured.map(film => film.title), index => featureFilm(featured[index].id));
    $('library-status').hidden = true;
    if (destination) { history.replaceState(null, '', '#' + destination); destination = ''; }
    showView(viewFromHash(), Boolean(location.hash));
  } catch (error) {
    if (!verifiedAccount) { lock(); status('Could not verify your account. Check your connection and sign in again.', true); }
    else if (user) { $('library-status').hidden = false; $('library-status').textContent = error.message || 'Connection failed. Please retry.'; $('catalog-retry').hidden = false; }
  } finally {
    checking = false;
    if (queuedCheck) { queuedCheck = false; setTimeout(refreshAccount, 0); }
  }
}
$('catalog-retry').addEventListener('click', refreshAccount);
async function runForm(form, message, operation, success) {
  if (!ready || form.querySelector('fieldset').disabled) return;
  form.querySelector('fieldset').disabled = true; status(message);
  try {
    const result = await deadline(operation);
    if (result.error) { status(result.error.message || 'Please try again.', true); return; }
    form.reset(); await success(result.data || {});
  } catch (error) { status(error.message || 'Connection failed. Please try again.', true); }
  finally { form.querySelector('fieldset').disabled = !ready; }
}
$('signin-form').addEventListener('submit', () => {
  const email = $('signin-email').value.trim(), password = $('signin-password').value;
  runForm($('signin-form'), 'Signing in…', () => client.auth.signInWithPassword({ email, password }), refreshAccount);
});
$('signup-form').addEventListener('submit', () => {
  const email = $('signup-email').value.trim(), password = $('signup-password').value;
  runForm($('signup-form'), 'Creating your NetVista account…', () => client.auth.signUp({ email, password, options: { emailRedirectTo: authRedirect } }), async data => {
    if (data.session) await refreshAccount();
    else { mode('signin'); $('signin-email').value = email; status('Account created. If a confirmation email is required, open its newest link, then sign in here.'); }
  });
});
$('reset-form').addEventListener('submit', () => {
  const email = $('reset-email').value.trim();
  let after = 0; try { after = Number(localStorage.getItem(RESET_KEY) || 0); } catch {}
  if (Date.now() < after) { status('Please wait before requesting another reset. Requests are limited to one every 10 minutes.', true); return; }
  runForm($('reset-form'), 'Requesting a password reset…', () => client.auth.resetPasswordForEmail(email, { redirectTo: authRedirect }), () => {
    try { localStorage.setItem(RESET_KEY, String(Date.now() + 600000)); } catch {}
    status('If that email has a NetVista account, a reset link is on its way. Use the newest link.');
  });
});
$('sign-out').addEventListener('click', async () => {
  $('sign-out').disabled = true;
  keepaliveProgress(); authRun++;
  // Hide private content immediately even if remote sign-out is unavailable.
  lock();
  forms.forEach(form => form.reset());
  history.replaceState(null, '', location.pathname + location.search);
  $('welcome').scrollIntoView({ behavior: 'instant', block: 'start' });
  try { const result = await deadline(() => client.auth.signOut({ scope: 'local' })); if (result.error) throw result.error; notify('You are signed out.'); }
  catch {
    // Clear this origin's shared SDK session even if the logout network request
    // failed. Reload discards the SDK's in-memory token too.
    try {
      localStorage.removeItem('sb-tsitgxafmtzjgtmiczsq-auth-token');
      localStorage.removeItem('sb-tsitgxafmtzjgtmiczsq-auth-token-code-verifier');
    } catch { notify('Could not clear browser storage. Close this private tab and clear site data before sharing this device.'); return; }
    location.replace('/');
  }
  finally { $('sign-out').disabled = false; }
});
lock(); mode('signin');
try {
  const auth = await deadline(() => import('/editor/assets/auth-client.js'));
  client = auth.supabase; authRedirect = auth.authRedirect; apiURL = auth.SUPABASE_URL; apiKey = auth.SUPABASE_PUBLISHABLE_KEY;
  ready = true; forms.forEach(form => { form.querySelector('fieldset').disabled = false; }); status('');
  client.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT') { authRun++; lock(); }
    else setTimeout(refreshAccount, 0); // Never await another auth method inside the SDK callback.
  });
  await refreshAccount();
  setInterval(refreshAccount, 25 * 60 * 1000);
} catch { status('Secure sign-in could not load. Check your connection and reload. No password has been sent.', true); }
