// Pure helpers shared by the browser and offline regression tests.
export const LIST_KEY = 'netvista-videos-list-v1';

// Only the existing film provider's stable, range-enabled stream routes.
// Expiring signed storage URLs are deliberately never stored in history.
export function trustedMediaURL(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://clip-kingdom-play.lovable.app' && !url.username && !url.password &&
      /^\/api\/public\/stream\/[a-f0-9-]{36}$/.test(url.pathname) && !url.search && !url.hash ? url.href : null;
  } catch { return null; }
}
export function playbackState(time, duration, ended = false) {
  const length = Number.isFinite(duration) ? Math.min(86400, Math.max(0, duration)) : 0;
  const position = Number.isFinite(time) ? Math.min(length || 86400, Math.max(0, time)) : 0;
  return { position_seconds: position, duration_seconds: length, completed: Boolean(ended && length > 0) };
}
export function continueRows(rows) {
  return rows.filter(row => row.last_watched_at && !row.completed && Number.isFinite(Date.parse(row.last_watched_at)))
    .sort((a, b) => Date.parse(b.last_watched_at) - Date.parse(a.last_watched_at));
}
// Membership is independent of the resume point and My List. Removing a film
// must never erase how far someone watched or silently unsave it.
export function continueChoice(row, keep, now = new Date().toISOString()) {
  return { ...row, last_watched_at: keep ? now : null };
}
// One writer for checkpoints, manual changes and page-exit keepalives. Read the
// latest row when a queued write starts, not when it was scheduled: an old pause
// snapshot can otherwise resurrect a film just removed from Continue watching.
export function createProgressWriter({ identity, rowFor, write }) {
  let chain = Promise.resolve();
  const same = owner => {
    const current = identity();
    return owner && current && owner.id === current.id && owner.generation === current.generation;
  };
  return {
    enqueue(id, options = {}) {
      const owner = identity();
      if (!owner) return Promise.resolve({ ok: false, stale: true });
      const task = chain.catch(() => {}).then(async () => {
        if (!same(owner)) return { ok: false, stale: true };
        const snapshot = { ...rowFor(id) };
        try {
          await write(snapshot, owner, options);
          return same(owner) ? { ok: true } : { ok: false, stale: true };
        } catch { return same(owner) ? { ok: false } : { ok: false, stale: true }; }
      });
      chain = task;
      return task;
    }
  };
}
export function playableFilms(catalogue) {
  return catalogue.filter(film => {
    if (film.status !== 'available' || !film.id || !film.title) return false;
    try {
      const url = new URL(film.videoUrl);
      return url.protocol === 'https:' && url.hostname === 'clip-kingdom-play.lovable.app'
        && /^\/embed\/[\w-]+$/.test(url.pathname) && !url.username && !url.password && !url.port;
    } catch { return false; }
  });
}
export function readSaved(serialized, films) {
  try {
    const value = JSON.parse(serialized || '[]');
    if (!Array.isArray(value)) return new Set();
    const allowed = new Set(films.map(film => film.id));
    return new Set(value.filter(id => typeof id === 'string' && allowed.has(id)));
  } catch { return new Set(); }
}
export function filterFilms(films, query, saved, savedOnly = false) {
  const needle = String(query || '').trim().toLocaleLowerCase();
  return films.filter(film => (!savedOnly || saved.has(film.id))
    && (!needle || [film.title, film.description, film.format].join(' ').toLocaleLowerCase().includes(needle)));
}
// Only use the film photos supplied for Watch. Unknown covers get the logo,
// never a stock picture or an unrelated image from another NetVista site.
const filmPhotos = new Set(['/assets/images/photos/dark-echoes.jpg', '/assets/images/photos/final-lesson.jpg']);
export function artworkURL(film) {
  try {
    const url = new URL(film.artwork, 'https://netvistastudio.com/');
    if (url.origin === 'https://netvistastudio.com' && filmPhotos.has(url.pathname)) return url.pathname;
  } catch { /* Missing or malformed cover. */ }
  return '/assets/images/brand/icon-512.png';
}
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
