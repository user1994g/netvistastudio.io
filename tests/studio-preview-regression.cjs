const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function element(props = {}) {
  return {
    dataset: {}, children: [], listeners: {}, attributes: {},
    append(child) { this.children.push(child); },
    prepend(child) { this.children.unshift(child); },
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(key, fn) { this.listeners[key] = fn; },
    style: { setProperty(key, value) { this[key] = value; } },
    classList: { add() {}, remove() {} },
    ...props
  };
}

const play = element(), next = element(), prev = element(), reset = element();
const seek = element({ max: '240' }), time = element();
const monitor = element({ src: 'school', alt: 'School' });
const shots = ['School', 'Church'].map(textContent => element({
  textContent, querySelector: () => element({ src: 'church' })
}));
const exposure = element({ dataset: { grade: 'brightness' }, defaultValue: '100', value: '100', min: '50', max: '150' });
const controls = {
  '[data-monitor]': monitor, '[data-seek]': seek, '[data-time]': time,
  '[data-play]': play, '[data-prev]': prev, '[data-next]': next,
  '[data-film-name]': element(), '[data-reset]': reset, '.deck-wave svg': element()
};
const lists = { '[data-grade]': [exposure], '[data-shot]': shots, '.deck-tones i': [element()], '[disabled]': [play, seek] };
const deck = element({ querySelector: key => controls[key], querySelectorAll: key => lists[key] });
const motion = { matches: false };
let tick;
const document = element({ querySelector: () => deck, createElementNS: () => element() });
vm.runInNewContext(read('assets/js/studio-preview.js'), {
  window: {}, document, performance: { now: () => 0 }, matchMedia: () => motion,
  requestAnimationFrame(fn) { tick = fn; return 1; },
  cancelAnimationFrame() { tick = null; }
});
assert.equal(play.disabled, false);
assert.equal(monitor.src, 'school');
play.listeners.click();
tick(5959);
assert.equal(time.textContent, '00:00:05:23');
assert.equal(monitor.src, 'school');
tick(6000);
assert.equal(monitor.src, 'church');
assert.equal(shots[1].attributes['aria-pressed'], 'true');
tick(10000);
assert.equal(time.textContent, '00:00:10:00');
assert.equal(play.attributes['aria-label'], 'Play preview');
play.listeners.click();
assert.equal(seek.value, '0');
seek.value = '168';
seek.listeners.input();
assert.equal(tick, null);
assert.equal(deck.style['--position'], '70%');
prev.listeners.click();
assert.equal(seek.value, '0');
next.listeners.click();
assert.equal(seek.value, '144');
exposure.value = '130';
exposure.listeners.input();
assert.equal(monitor.style.filter, 'brightness(130%)');
reset.listeners.click();
assert.equal(monitor.style.filter, 'brightness(100%)');
motion.matches = true;
play.listeners.click();
tick(1500);
assert.equal(deck.style['--zoom'], 1);
document.hidden = true;
document.listeners.visibilitychange();
assert.equal(tick, null);

const overview = read('video-editor/index.html');
const articles = [...overview.matchAll(/<article data-device="([^"]+)">/g)].map(m => element({ dataset: { device: m[1] } }));
const picker = element({ querySelectorAll: () => articles });
vm.runInNewContext(read('assets/js/studio-editions.js'), {
  document: { querySelector: () => picker, createElement: () => element() }
});
const choices = picker.children[0].children;
assert.deepEqual(choices.map(b => b.textContent), ['Mac', 'Windows', 'Linux', 'iPad', 'Android', 'All']);
choices.forEach((button, i) => {
  button.listeners.click();
  assert.deepEqual(choices.filter(b => b.attributes['aria-pressed'] === 'true'), [button]);
  assert.deepEqual(articles.filter(a => !a.hidden), i === articles.length ? articles : [articles[i]]);
});
console.log('PASS: preview playback, scrubbing, shot selection, colour, motion preferences and device comparison');
