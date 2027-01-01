// A ten-second, silent browser illustration. All values are local to this preview.
(() => {
  const deck = document.querySelector('[data-preview]');
  if (!deck) return;
  const find = selector => deck.querySelector(selector);
  const image = find('[data-monitor]'), play = find('[data-play]'), seek = find('[data-seek]');
  const grades = [...deck.querySelectorAll('[data-grade]')];
  const shots = [...deck.querySelectorAll('[data-shot]')];
  const start = [0, 144], last = Number(seek.max);
  const frames = [image.src, shots[1].querySelector('img').src];
  const descriptions = [image.alt, 'Church interior from Dark Echoes'];
  const pauseForMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const clock = find('[data-time]'), name = find('[data-film-name]');
  let current = -1, request = null, origin;
  function paint(frame) {
    const index = frame < start[1] ? 0 : 1;
    if (index !== current) {
      current = index;
      shots.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
      deck.dataset.scene = index;
      image.src = frames[index];
      image.alt = descriptions[index];
      name.textContent = shots[index].textContent;
    }
    const elapsed = frame - start[index];
    const seconds = Math.floor(frame / 24);
    seek.value = String(frame);
    seek.setAttribute('aria-valuetext', seconds + ' seconds, frame ' + frame % 24);
    deck.style.setProperty('--position', (100 * frame / last) + '%');
    deck.style.setProperty('--zoom', pauseForMotion.matches ? 1 : 1 + elapsed / 1080);
    clock.textContent = '00:00:' + String(seconds).padStart(2, '0') + ':' + String(frame % 24).padStart(2, '0');
  }
  function pause() {
    if (request !== null) cancelAnimationFrame(request);
    request = null;
    play.setAttribute('aria-label', 'Play preview');
    deck.classList.remove('playing');
  }
  function tick(now) {
    const frame = Math.max(0, Math.min(last, Math.floor((now - origin) * .024)));
    if (frame !== Number(seek.value)) paint(frame);
    if (frame === last) pause();
    else request = requestAnimationFrame(tick);
  }
  play.addEventListener('click', () => {
    if (request !== null) { pause(); return; }
    if (Number(seek.value) === last) paint(0);
    origin = performance.now() - Number(seek.value) / .024;
    play.setAttribute('aria-label', 'Pause preview');
    deck.classList.add('playing');
    request = requestAnimationFrame(tick);
  });
  function jump(index) { pause(); paint(start[index]); }
  shots.forEach((button, i) => button.addEventListener('click', () => jump(i)));
  find('[data-prev]').addEventListener('click', () => jump((current + start.length - 1) % start.length));
  find('[data-next]').addEventListener('click', () => jump((current + 1) % start.length));
  seek.addEventListener('pointerdown', pause);
  seek.addEventListener('input', () => { pause(); paint(Number(seek.value)); });
  const dials = deck.querySelectorAll('.deck-tones i');
  function grade() {
    image.style.filter = grades.map(input => input.dataset.grade + '(' + input.value + '%)').join(' ');
    for (const [index, input] of grades.entries()) {
      const fraction = (input.value - input.min) / (input.max - input.min);
      dials[index].style.setProperty('--angle', (fraction * 280 - 140) + 'deg');
      input.setAttribute('aria-valuetext', input.value + '%');
      input.style.setProperty('--amount', fraction * 100 + '%');
    }
  }
  for (const input of grades) input.addEventListener('input', grade);
  find('[data-reset]').addEventListener('click', () => {
    for (const input of grades) input.value = input.defaultValue;
    grade();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) pause();
  }).observe(deck);
  // Decorative track shape; there is no audio file or playback.
  const wave = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  let path = '';
  for (let x = 1; x < 980; x += 3) {
    const h = 1 + 13 * Math.abs(Math.sin(x * .043) * Math.cos(x * .016) * Math.sin(x * 1.57));
    path += 'M' + x + ' ' + (16 - h).toFixed(1) + 'v' + (h * 2).toFixed(1);
  }
  wave.setAttribute('d', path);
  find('.deck-wave svg').append(wave);
  grade();
  paint(0);
  deck.querySelectorAll('[disabled]').forEach(control => { control.disabled = false; });
})();
