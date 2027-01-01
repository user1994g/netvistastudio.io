// On-demand renderer for the static Blender set. Positions and normals are
// already in world space; there are no external textures or animation loops.
const focus = 1.475;
const initialPitch = 19.4;
const common = `#version 300 es
precision highp float;
const vec3 target = vec3(0., 0., ${focus});
const vec3 light = normalize(vec3(-.65, -.8, 1.65));
vec3 lightSpace(vec3 position) {
  vec3 right = normalize(cross(vec3(0.,0.,1.), light));
  vec3 p = position - target;
  return vec3(dot(p, right), dot(p, cross(light, right)), -dot(p, light)) / 5.;
}
`;

const vertex = common + `
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform vec3 eye, right, up;
uniform vec4 framing;
out vec3 point, axis;
void main() {
  point = position;
  axis = normal;
  vec3 p = position - eye;
  float depth = dot(p, cross(up, right));
  vec2 projected = vec2(dot(p,right), dot(p,up)) - framing.zw * depth;
  // Near = .25, far = 32.
  gl_Position = vec4(projected * framing.xy, (129. * depth - 64.) / 127., depth);
}
`;

const fragment = common + `
precision highp sampler2DShadow;
uniform sampler2DShadow shadow;
uniform vec3 eye, colour, finish;
uniform vec4 lens;
uniform bool floorPass;
in vec3 point, axis;
out vec4 pixel;

float visibility(vec3 n) {
  vec3 uv = lightSpace(point + .009 * n) * .5 + .5;
  if (any(greaterThan(abs(uv.xy - .5), vec2(.498)))) return 1.;
  uv.z -= .00045;
  float lit = 0.;
  for (int x = -1; x <= 1; ++x)
    for (int y = -1; y <= 1; ++y)
      lit += texture(shadow, uv + vec3(float(x),float(y),0.) * .00125);
  return lit / 9.;
}

// Broad key softbox, warm edge and violet strip reflected by the machined
// metal. Vary their apparent spread with the material's surface roughness.
float strip(vec3 ray, vec3 dir, vec2 size, float softness) {
  vec3 x = normalize(cross(dir, vec3(0., 0., 1.)));
  vec2 uv = abs(vec2(dot(ray,x),dot(ray,cross(dir,x))));
  vec2 glow = 1. - smoothstep(size - softness, size + softness, uv);
  return glow.x * glow.y * max(0., dot(ray,dir));
}
vec3 studio(vec3 r, float rough, float lit) {
  float blur = .045 + rough * .6;
  vec3 env = mix(vec3(.045,.032,.055),vec3(.52,.55,.66),smoothstep(.1,.96,r.z));
  env += vec3(4.6,4.85,5.) * strip(r, light, vec2(.53,.22), blur) * lit;
  env += vec3(1.55,1.9,2.5) * strip(r, normalize(vec3(-.8,-.55,.3)), vec2(.08,.72), blur);
  env += vec3(5.,2.55,.82) * strip(r, normalize(vec3(1.,.62,.46)), vec2(.24,.68), blur);
  env += vec3(1.95,1.4,4.3) * strip(r, normalize(vec3(-.52,1.,.33)), vec2(.65,.36), blur);
  return env;
}
vec3 glass(vec3 r) {
  vec3 q = (point - lens.xyz) / max(lens.w, .001);
  float radius = length(q);
  vec3 coating = mix(vec3(.005,.003,.012),vec3(.065,.017,.15),smoothstep(.3,.96,radius));
  coating += vec3(.035,.32,.31) * smoothstep(.52,1.,radius) * max(.0,-q.z);
  coating *= 1. - .85 * smoothstep(.86,1.,radius);
  coating += vec3(.055,.15,.22) * exp(-2200. * pow(abs(radius-.61),2.));
  coating += vec3(.03,.06,.1) * exp(-4500. * pow(abs(radius-.34),2.));
  // Luminous off-axis glints shift as the camera moves.
  vec3 reflected = normalize(r + q * .65);
  return coating + vec3(.16,.32,.52) * studio(reflected, .05, 1.);
}
void main() {
  if (floorPass) {
    float falloff = 1. - smoothstep(2.4,4.35,length(point.xy));
    float alpha = (.25 + .51 * (1. - visibility(vec3(0.,0.,1.)))) * falloff;
    pixel = vec4(vec3(.008,.006,.014) * alpha, alpha);
    return;
  }
  vec3 n = normalize(axis);
  vec3 v = normalize(eye - point);
  if (dot(n,v) < 0.) n = -n;
  float metal = finish.x, rough = clamp(finish.y,.03,1.);
  float lit = visibility(n);
  float facing = max(0.,dot(n,v));
  vec3 r = reflect(-v,n);
  float contact = mix(.55,1.,smoothstep(.0,.38,point.z));
  vec3 diffuse = vec3(.13,.14,.18) + vec3(.16,.18,.22) * (.5+.5*n.z);
  diffuse += vec3(.97,.97,1.) * max(0.,dot(n,light)) * lit;
  diffuse += vec3(.43,.25,.084) * max(0.,dot(n,normalize(vec3(.9,.6,.4))));
  diffuse += vec3(.24,.15,.48) * max(0.,dot(n,normalize(vec3(-.6,.9,.4))));
  vec3 fresnel = mix(vec3(.038),colour,metal);
  fresnel += (1. - fresnel) * pow(1. - clamp(facing,0.,1.),5.);
  vec3 c = colour * diffuse * (1. - .77 * metal);
  c += fresnel * studio(r,rough,lit) * (1. - .77 * rough);
  c = c * contact + colour * max(finish.z,0.);
  if (finish.z < 0.) c = glass(r);
  c = (c * (2.51*c + .03)) / (c * (2.43*c + .59) + .14);
  pixel = vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),1.);
}
`;

// One little-endian packet per material: vertex/index counts, six linear
// surface floats, interleaved positions/normals, then triangle indices.
function unpack(buffer) {
  const counts = new Uint32Array(buffer);
  const data = new Float32Array(buffer);
  const meshes = [];
  const cells = new Set();
  const points = [];
  const lens = [0, 0, 0, 1];
  let cursor = 1;
  if (!counts[0]) throw Error('Empty studio scene');
  for (let i = 0; i < counts[0]; ++i) {
    const vertices = counts[cursor++], indices = counts[cursor++];
    const colour = data.subarray(cursor, cursor+3), finish = data.subarray(cursor+3, cursor+6);
    const start = cursor + 6, end = start + vertices*6;
    cursor = end + indices;
    if (!vertices || !indices || cursor > counts.length || indices % 3) throw Error('Bad studio mesh');
    meshes.push({ start: start*4, offset: end*4, indices, colour, finish });
    const lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
    for (let j = start; j < end; j += 6) {
      const x = data[j], y = data[j+1], z = data[j+2];
      // Use just one point per small voxel for fast framing on touch devices.
      const cell = Math.floor(x*14)*65536 + Math.floor(y*14)*256 + Math.floor(z*14);
      if (!cells.has(cell)) { points.push(x,y,z-focus); cells.add(cell); }
      if (finish[2] < 0) for (let k=0; k<3; ++k) {
        lo[k] = Math.min(lo[k], data[j+k]);
        hi[k] = Math.max(hi[k], data[j+k]);
      }
    }
    if (finish[2] < 0) {
      for (let k=0; k<3; ++k) lens[k] = (lo[k]+hi[k])/2;
      lens[3] = Math.max(...hi.map((v,k) => (v-lo[k])/2));
    }
  }
  if (cursor !== data.length) throw Error('Unexpected studio scene size');
  return { meshes, points: new Float32Array(points), lens };
}

export function createViewer(canvas, arrayBuffer) {
  const { meshes, points, lens } = unpack(arrayBuffer);
  const gl = canvas.getContext('webgl2', { alpha:true, antialias:true, depth:true });
  if (!gl || gl.isContextLost()) throw Error('WebGL 2 unavailable');
  const listeners = new AbortController();
  const cleanup = [];
  let frame = 0;
  function destroy() {
    cancelAnimationFrame(frame);
    listeners.abort();
    gl.useProgram(null);
    while (cleanup.length) cleanup.pop()();
  }

  function program(vs, fs) {
    const result = gl.createProgram();
    cleanup.push(() => gl.deleteProgram(result));
    for (const [stage,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
      const shader = gl.createShader(stage);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw Error(log || 'Studio shader error');
      }
      gl.attachShader(result,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result,gl.LINK_STATUS)) {
      throw Error(gl.getProgramInfoLog(result) || '3D lighting failed');
    }
    return result;
  }

  function upload(type, data) {
    const buffer = gl.createBuffer();
    cleanup.push(() => gl.deleteBuffer(buffer));
    gl.bindBuffer(type,buffer);
    gl.bufferData(type,data,gl.STATIC_DRAW);
  }

  try {
    const depth = program(common + `
      layout(location=0) in vec3 position;
      void main() { gl_Position = vec4(lightSpace(position),1.); }
    `, common + 'void main() {}');
    const model = program(vertex,fragment);
    const uniforms = {};
    for (const name of ['eye','right','up','framing','lens','floorPass','colour','finish']) {
      uniforms[name] = gl.getUniformLocation(model, name);
    }
    const array = gl.createVertexArray();
    cleanup.push(() => gl.deleteVertexArray(array));
    gl.bindVertexArray(array);
    // Keep each stream in a single GPU buffer.
    const stream = new Float32Array(meshes.reduce((n,m) => n+(m.offset-m.start)/4,0));
    const index = new Uint32Array(meshes.reduce((n,m) => n+m.indices,0));
    let v = 0, i = 0;
    for (const mesh of meshes) {
      const length = (mesh.offset - mesh.start)/4;
      stream.set(new Float32Array(arrayBuffer, mesh.start, length), v);
      // Rebase local triangle indices once. The floor pass has its own
      // vertex buffer and must not change the model's attribute pointers.
      const local = new Uint32Array(arrayBuffer, mesh.offset, mesh.indices);
      const base = v / 6;
      for (let n = 0; n < local.length; n++) index[i+n] = base + local[n];
      mesh.offset = i*4;
      v += length; i += mesh.indices;
    }
    upload(gl.ARRAY_BUFFER,stream);
    upload(gl.ELEMENT_ARRAY_BUFFER,index);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,24,0);
    gl.vertexAttribPointer(1,3,gl.FLOAT,false,24,12);
    function drawMeshes(surface) {
      gl.bindVertexArray(array);
      for (const mesh of meshes) {
        if (surface) {
          gl.uniform3fv(uniforms.colour,mesh.colour);
          gl.uniform3fv(uniforms.finish,mesh.finish);
        }
        gl.drawElements(gl.TRIANGLES,mesh.indices,gl.UNSIGNED_INT,mesh.offset);
      }
    }

    // The set and lights do not move, so bake the shadow map just once.
    gl.enable(gl.DEPTH_TEST);
    const shadow = gl.createTexture();
    cleanup.push(() => gl.deleteTexture(shadow));
    const size = 1024, tex = gl.TEXTURE_2D;
    gl.bindTexture(tex,shadow);
    gl.texStorage2D(tex,1,gl.DEPTH_COMPONENT24,size,size);
    gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(tex,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(tex,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,tex,shadow,0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fb);
      throw Error('Studio shadows unavailable');
    }
    gl.viewport(0,0,size,size);
    gl.useProgram(depth);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    drawMeshes(false);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.deleteFramebuffer(fb);

    gl.bindVertexArray(null);
    upload(gl.ARRAY_BUFFER,new Float32Array([-5,-5,-.01, 5,-5,-.01, -5,5,-.01, 5,5,-.01]));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
    gl.useProgram(model);
    gl.uniform4fv(uniforms.lens,lens);

    const rad = Math.PI / 180;
    const clamp = (v,low,high) => Math.min(Math.max(v,low),high);
    let yaw = 0, pitch = initialPitch, scale = 1;
    function draw() {
      frame = 0;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h || gl.isContextLost()) return;
      const ratio = Math.min(window.devicePixelRatio || 1,2,Math.sqrt(2100000/(w*h)));
      const width = Math.max(1, Math.round(w*ratio)), height = Math.max(1, Math.round(h*ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const a = Math.cos(yaw*rad), b = Math.sin(yaw*rad);
      const c = Math.cos(pitch*rad), d = Math.sin(pitch*rad);
      const distance = 14;
      gl.viewport(0,0,width,height);
      gl.uniform3f(uniforms.eye, distance*b*c, -distance*a*c, distance*d+focus);
      gl.uniform3f(uniforms.right,a,b,0);
      gl.uniform3f(uniforms.up,-b*d,a*d,c);
      let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
      for (let j=0; j<points.length; j+=3) {
        const x = points[j], y = points[j+1], z = points[j+2];
        const forward = a*y - b*x;
        const depth = distance + forward*c - z*d;
        const u = (a*x+b*y)/depth, v = (d*forward+c*z)/depth;
        left = Math.min(left,u); right = Math.max(right,u);
        low = Math.min(low,v); high = Math.max(high,v);
      }
      const f = 1.85 * scale / Math.max((right-left)*height/width,high-low);
      gl.uniform4f(uniforms.framing,f*height/width,f,(left+right)/2,(low+high)/2);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(null);
      gl.uniform1i(uniforms.floorPass,1);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      gl.uniform1i(uniforms.floorPass,0);
      drawMeshes(true);
    }
    const refresh = () => {
      if (!frame && !listeners.signal.aborted) frame = requestAnimationFrame(draw);
    };
    const orbit = (delta, vertical=0) => {
      yaw = (yaw + delta) % 360;
      pitch = clamp(pitch+vertical,3,80);
      refresh();
    };
    const zoom = factor => { scale = clamp(scale*factor,.65,2.8); refresh(); };
    const reset = () => { yaw = 0; pitch = initialPitch; scale = 1; refresh(); };
    const on = (type,fn) => canvas.addEventListener(type,fn,{signal:listeners.signal});
    let drag = null;
    on('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      canvas.setPointerCapture(event.pointerId);
      drag = event;
    });
    on('pointermove', event => {
      if (event.pointerId !== drag?.pointerId) return;
      const sensitivity = 210 / Math.max(canvas.clientWidth, 340);
      orbit((drag.clientX-event.clientX)*sensitivity,(event.clientY-drag.clientY)*sensitivity);
      drag = event;
    });
    on('lostpointercapture', () => { drag = null; });
    on('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      switch (event.key) {
        case 'ArrowLeft': orbit(-12); break;
        case 'ArrowRight': orbit(12); break;
        case 'ArrowUp': orbit(0,8); break;
        case 'ArrowDown': orbit(0,-8); break;
        case '+': case '=': zoom(1.15); break;
        case '-': zoom(1/1.15); break;
        case 'Home': case '0': reset(); break;
        default: return;
      }
      event.preventDefault();
    });
    const observer = new ResizeObserver(refresh);
    observer.observe(canvas);
    cleanup.push(() => observer.disconnect());
    draw();
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw Error('WebGL error ' + error);
    return { reset, orbit, zoom, destroy };
  } catch (error) {
    destroy();
    throw error;
  }
}
