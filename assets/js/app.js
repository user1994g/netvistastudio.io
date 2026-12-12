import { films } from './data/catalog.js';
import { createDialog } from './modules/dialog.js';
import { initSiteShell } from './modules/site-shell.js';

initSiteShell();

const videoFrame = document.querySelector('#video-frame');
const player = createDialog(document.querySelector('#player-dialog'), {
  onClose: () => videoFrame.removeAttribute('src')
});
const details = createDialog(document.querySelector('#details-dialog'));
const detailsPlay = document.querySelector('#details-play');
const filmsById = new Map(films.map(film => [film.id, film]));

function playFilm(film, opener) {
  document.querySelector('#player-title').textContent = film.title;
  videoFrame.title = film.title + ' player';
  videoFrame.src = film.videoUrl;
  player.open(opener);
}

// The printed programme is usable even if modules are blocked: the title links
// go to the same player. Only intercept an ordinary, unmodified activation.
for (const link of document.querySelectorAll('[data-film-play]')) {
  const film = filmsById.get(link.dataset.filmPlay);
  if (!film) continue;
  link.href = film.videoUrl;
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button > 0) return;
    event.preventDefault();
    playFilm(film, link);
  });
}

for (const button of document.querySelectorAll('[data-film-details]')) {
  const film = filmsById.get(button.dataset.filmDetails);
  if (!film) continue;
  button.hidden = false;
  button.addEventListener('click', () => {
    document.querySelector('#details-title').textContent = film.title;
    document.querySelector('#details-year').textContent = film.year;
    document.querySelector('#details-rating').textContent = film.certificate;
    const runtime = document.getElementById(film.id + '-runtime');
    document.querySelector('#details-format').textContent = runtime ? runtime.textContent : film.format;
    document.querySelector('#details-description').textContent = film.description;
    document.querySelector('#details-art').style.backgroundImage = 'url("' + film.artwork + '")';
    detailsPlay.onclick = () => {
      details.close();
      playFilm(film, button);
    };
    details.open(button);
  });
}
