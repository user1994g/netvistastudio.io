// Leave the interactive model and GPU untouched until someone opens the set.
const scene = document.getElementById('studio-scene');
const openButton = document.querySelector('.scene-open');
const help = scene.querySelector('#set-help');
const canvas = scene.querySelector('canvas');
const poster = document.querySelector('.scene-hero img');
const still = scene.querySelector('img');
const controls = scene.querySelectorAll('[data-set-action]');
let session, viewer;

// Browsers without WebGL 2 or streaming decompression can still explore
// the set using sixteen camera positions rendered from the same .blend.
function turntable(signal) {
  const frames = new Map([[0, poster]]);
  let angle = 0, scale = 1, drag;
  still.hidden = false;
  still.tabIndex = 0;
  canvas.hidden = true;
  const instructions = 'Turntable · Drag or use the arrow keys to turn the set.';
  help.textContent = instructions;
  function turn(delta) {
    angle = (angle + delta + 16) % 16;
    const selected = angle;
    if (!frames.has(selected)) {
      const frame = new Image();
      frame.src = '/assets/stage/view-' + selected + '.webp';
      frames.set(selected, frame);
    }
    const next = frames.get(selected);
    next.decode().then(() => {
      if (signal.aborted || angle !== selected) return;
      still.src = next.src;
      still.style.transform = 'scale(' + (scale * (angle ? 66.5 / 58 : 1)) + ')';
      help.textContent = instructions;
    }).catch(() => {
      frames.delete(selected);
      if (!signal.aborted && angle === selected) help.textContent = 'That angle couldn’t load. Try another view.';
    });
  }
  const zoom = factor => { scale = Math.max(.7, Math.min(2.6, scale * factor)); turn(0); };
  const reset = () => { scale = 1; angle = 0; turn(0); };
  still.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    still.setPointerCapture(e.pointerId);
    drag = e;
  }, {signal});
  still.addEventListener('pointermove', e => {
    if (drag?.pointerId !== e.pointerId || Math.abs(e.clientX - drag.clientX) < 22) return;
    turn(Math.sign(drag.clientX - e.clientX));
    drag = e;
  }, {signal});
  still.addEventListener('lostpointercapture', () => { drag = null; }, {signal});
  still.addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    switch (e.key) {
      case 'ArrowLeft': turn(-1); break;
      case 'ArrowRight': turn(1); break;
      case '+': case '=': zoom(1.15); break;
      case '-': zoom(1/1.15); break;
      case 'Home': case '0': reset(); break;
      default: return;
    }
    e.preventDefault();
  }, {signal});
  return { orbit: d => turn(Math.sign(d)), reset, zoom, destroy() {
    still.style.removeProperty('transform');
    still.removeAttribute('tabindex');
    still.src = poster.src;
    frames.clear();
  } };
}

async function getModel(signal) {
  const result = await fetch('/assets/stage/studio-v1.bin', {signal});
  if (!result.ok || !result.body) throw Error('Scene unavailable');
  const stream = result.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

function closeSet() {
  session?.abort();
  session = null;
  viewer?.destroy();
  viewer = null;
}

async function openSet() {
  if (scene.open) return;
  closeSet();
  session = new AbortController();
  const {signal} = session;
  still.src = poster.src;
  still.hidden = false;
  canvas.hidden = true;
  help.textContent = 'Loading the 3D scene…';
  controls.forEach(button => { button.disabled = true; });
  scene.showModal();
  function useStills() {
    if (signal.aborted) return;
    viewer?.destroy();
    viewer = turntable(signal);
    controls.forEach(button => { button.disabled = false; });
  }
  if (!window.WebGL2RenderingContext || !window.DecompressionStream || !window.ResizeObserver) {
    console.info('Studio set: using rendered angles on this browser.');
    useStills();
    return;
  }
  const download = new AbortController();
  const timeout = setTimeout(() => download.abort(), 12000);
  signal.addEventListener('abort', () => download.abort(), {once:true});
  try {
    const [module, mesh] = await Promise.all([
      import('./studio-orbit.js?v=3'), getModel(download.signal)
    ]);
    if (signal.aborted) return;
    canvas.hidden = false;
    viewer = module.createViewer(canvas, mesh);
    canvas.addEventListener('webglcontextlost', useStills, {signal, once:true});
    still.hidden = true;
    help.textContent = 'Drag to rotate · Use + and − to zoom';
    controls.forEach(button => { button.disabled = false; });
  } catch (error) {
    if (!signal.aborted) console.info('Studio set: switching to rendered angles.', error.message);
    useStills();
  } finally {
    clearTimeout(timeout);
  }
}

if (typeof scene.showModal === 'function') {
  openButton.hidden = false;
  openButton.addEventListener('click', openSet);
  scene.querySelector('[data-close-set]').addEventListener('click', () => scene.close());
  scene.addEventListener('close', () => { if (!scene.open) closeSet(); });
  controls.forEach(button => button.addEventListener('click', () => {
    switch (button.dataset.setAction) {
      case 'left': viewer?.orbit(-22.5); break;
      case 'right': viewer?.orbit(22.5); break;
      case 'in': viewer?.zoom(1.2); break;
      case 'out': viewer?.zoom(1/1.2); break;
      case 'reset': viewer?.reset(); break;
    }
  }));
}
