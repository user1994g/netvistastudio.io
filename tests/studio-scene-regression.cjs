// Run the actual set through a small stateful WebGL stand-in. Keep track of
// attribute bindings: the shadow and display passes use different buffers.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const vm = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file));
const packed = read('assets/stage/studio-v1.bin');
assert(packed.length < 1.2e6, 'Keep the interactive set lightweight');
const model = Uint8Array.from(gunzipSync(packed)).buffer;
const count = new Uint32Array(model)[0];
assert(count >= 3);
for (let i = 0; i < 16; i++) {
  const frame = read('assets/stage/' + (i ? 'view-' + i : 'studio') + '.webp');
  assert.equal(frame.toString('ascii',8,12), 'WEBP');
}
const floor = {};
let current = floor, binding, draws = 0, pending, cancelled;
const gl = new Proxy({
  ARRAY_BUFFER: 1, ELEMENT_ARRAY_BUFFER: 2, NO_ERROR: 0, FRAMEBUFFER_COMPLETE: 3,
  getError: () => 0, isContextLost: () => false,
  getShaderParameter: () => true, getProgramParameter: () => true,
  checkFramebufferStatus: () => 3,
  createVertexArray: () => ({}),
  createBuffer: () => ({}),
  bindVertexArray: array => { current = array || floor; },
  bindBuffer(target, buffer) {
    if (target === this.ARRAY_BUFFER) binding = buffer;
    else current.indices = buffer;
  },
  bufferData(target, data) {
    if (target === this.ARRAY_BUFFER) binding.data = data;
    else current.indices.data = data;
  },
  vertexAttribPointer(slot, size, type, normalized, stride, offset) {
    current[slot] = {binding, stride, offset};
  },
  drawElements(mode, size, type, offset) {
    assert.notEqual(current, floor);
    assert.equal(current[0].binding, current[1].binding);
    const indices = current.indices.data.subarray(offset/4, offset/4+size);
    assert.equal(indices.length, size);
    const max = indices.reduce((a, b) => Math.max(a,b), 0);
    const last = current[1].offset + max * current[1].stride + 12;
    assert(last <= current[1].binding.data.byteLength, 'Model attributes cannot reference the floor buffer');
    draws++;
  },
  drawArrays() {
    assert.equal(current, floor);
    assert.equal(current[0].binding.data.length,12);
  }
}, { get: (object, key) => key in object ? object[key] : () => {} });

const scope = {
  AbortController, window:{devicePixelRatio:2},
  ResizeObserver: class { observe(){} disconnect(){} },
  requestAnimationFrame(fn) { pending = fn; return 1; },
  cancelAnimationFrame() { cancelled = true; }
};
const code = read('assets/js/studio-orbit.js').toString().replace('export function createViewer', 'function createViewer');
vm.runInNewContext(code,scope);
const canvas = {clientWidth:800,clientHeight:460,addEventListener(){},getContext:()=>gl};
const viewer = scope.createViewer(canvas,model);
assert.equal(draws, 2 * count);
viewer.orbit(-25, 10);
viewer.zoom(1.2);
pending();
assert.equal(draws, 3 * count, 'No extra shadow pass on rotating');
viewer.reset();
pending();
assert.equal(draws, 4 * count);
viewer.destroy();
assert(cancelled);
assert.throws(() => scope.createViewer(canvas,model.slice(0,64)), /Bad studio mesh/);
console.log('PASS: rendered angles, studio set, shadow and surface geometry, rotation and disposal');
