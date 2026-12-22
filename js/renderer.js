// Talks to the graphics card through WebGL2. One frame is drawn in this order:
//   1. shadow map from the sun   2. ground, objects, grass, sky, particles
//   3. glow                      4. blur, sun rays, rain and colour curve
const QUALITY = {
  Light:  { shadow: 1024, samples: 0, grass: 0,   mirror: 0,  blur: 0, maxPixels: 1.0e6 },
  Medium: { shadow: 2048, samples: 4, grass: 150, mirror: 12, blur: 1, maxPixels: 2.1e6 },
  High:   { shadow: 2048, samples: 4, grass: 260, mirror: 20, blur: 1, maxPixels: 3.7e6 },
  Ultra:  { shadow: 4096, samples: 4, grass: 420, mirror: 36, blur: 1, maxPixels: 8.3e6 },
};
const LIGHTS = {
  Morning: { sun: [0.55, 0.5, 0.42], color: [2.5, 2.2, 1.75], zenith: [0.1, 0.26, 0.62], horizon: [0.52, 0.68, 0.86], night: 0 },
  Sunset:  { sun: [-0.72, 0.2, -0.5], color: [4.2, 2.0, 0.75], zenith: [0.12, 0.17, 0.42], horizon: [0.95, 0.45, 0.22], night: 0.35 },
  Night:   { sun: [0.45, 0.6, -0.55], color: [0.11, 0.15, 0.27], zenith: [0.006, 0.011, 0.034], horizon: [0.035, 0.05, 0.11], night: 1 },
};
const NEAR = 0.3, FAR = 2600;

class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser or graphics card does not support WebGL2.');
    this.gl = gl; this.canvas = canvas;
    this.hdr = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    gl.getExtension('OES_texture_float_linear');
    this.gpu = Renderer.gpuName(gl);
    this.scale = 1;
    this.programs = {};
    for (const [name, [vertex, fragment]] of Object.entries(SHADERS)) this.programs[name] = this.compile(name, vertex, fragment);
    this.empty = gl.createVertexArray();
    this.meshes = {};
    for (const name of ['carBody', 'wheel', 'pine', 'rhododendron', 'temple', 'house', 'lamp', 'stand', 'person', 'gate', 'momo', 'ring']) {
      this.meshes[name] = this.mesh(Models[name]());
    }
    this.particleBuffer = gl.createBuffer();
    this.particleArray = gl.createVertexArray();
    gl.bindVertexArray(this.particleArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); gl.vertexAttribDivisor(i, 1); }
    this.skidBuffer = gl.createBuffer();
    this.skidArray = gl.createVertexArray();
    gl.bindVertexArray(this.skidArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skidBuffer);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.skidSize = [2048, 1408];
    this.skid = this.target(...this.skidSize, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
    this.setQuality(Renderer.guessQuality(this.gpu));
    this.setLight('Morning', false);
  }

  static gpuName(gl) {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const inside = raw.match(/ANGLE \([^,]+, (.+?)(?: \(0x|, | Direct3D| vs_)/);
    return (inside ? inside[1] : raw).replace(/^ANGLE Metal Renderer: /, '').trim();
  }
  static guessQuality(gpu) {
    if (/swiftshader|llvmpipe|basic render|mali|adreno|powervr/i.test(gpu)) return 'Light';
    if (/RTX|Radeon RX [6-9]\d{3}|Apple M\d (Pro|Max|Ultra)/i.test(gpu)) return 'Ultra';
    if (/GTX|Radeon RX|Arc\(TM\) [AB]\d|Apple M\d/i.test(gpu)) return 'High';
    return 'Medium';
  }
  setQuality(name) {
    const gl = this.gl;
    this.qualityName = name;
    this.quality = { ...QUALITY[name] };
    this.scale = 1;
    for (const t of [this.shadowTexture]) if (t) gl.deleteTexture(t);
    const size = this.quality.shadow;
    this.shadowTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    this.filter(gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    this.shadowFrame ||= gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFrame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTexture, 0);
    gl.drawBuffers([gl.NONE]);
    this.width = 0;           // makes resize() build new targets
  }
  setLight(name, rain) {
    const l = LIGHTS[name], wet = rain ? 1 : 0;
    const grey = c => { const g = (c[0] + c[1] + c[2]) / 3; return V.mix(c, [g * 0.72, g * 0.78, g * 0.86], 0.65 * wet); };
    this.light = {
      sun: V.norm(l.sun), color: V.mul(grey(l.color), rain ? 0.3 : 1), zenith: V.mul(grey(l.zenith), rain ? 0.8 : 1),
      horizon: V.mul(grey(l.horizon), rain ? 0.72 : 1), night: Math.max(l.night, wet * 0.4), wet,
    };
  }

  // ---------- setup helpers ----------
  compile(name, vertex, fragment) {
    const gl = this.gl, program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, code); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader ${name}: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Shader ${name}: ${gl.getProgramInfoLog(program)}`);
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(program, i), key = u.name.replace('[0]', '');
      uniforms[key] = { at: gl.getUniformLocation(program, u.name), type: u.type };
    }
    return { program, uniforms };
  }
  use(name, values) {
    const gl = this.gl, p = this.programs[name];
    gl.useProgram(p.program);
    let unit = 0;
    for (const [key, u] of Object.entries(p.uniforms)) {
      const v = values[key];
      if (v === undefined) throw new Error(`Missing value ${key} for shader ${name}`);
      switch (u.type) {
        case gl.FLOAT: gl.uniform1f(u.at, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.at, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.at, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.at, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.at, false, v); break;
        case gl.INT: gl.uniform1i(u.at, v); break;
        default:            // a texture
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, v);
          gl.uniform1i(u.at, unit++);
      }
    }
  }
  filter(f) {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  // A texture that can be drawn into
  target(width, height, inner, format, type) {
    const gl = this.gl, texture = gl.createTexture(), frame = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, width, height, 0, format, type, null);
    this.filter(gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, frame, width, height };
  }
  mesh(data) {
    const gl = this.gl, array = gl.createVertexArray(), buffer = gl.createBuffer(), instances = gl.createBuffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    [[3, 0], [3, 12], [4, 24], [4, 40]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 56, at); });
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    for (let i = 4; i < 9; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 80, (i - 4) * 16); gl.vertexAttribDivisor(i, 1); }
    return { array, buffer, instances, corners: data.length / 14, count: 0 };
  }
  // Give the card a list of { matrix, tint }. One draw call then draws them all.
  place(mesh, list) {
    const gl = this.gl, data = new Float32Array(list.length * 20);
    list.forEach((o, i) => { data.set(o.matrix, i * 20); data.set(o.tint || [1, 1, 1, 1], i * 20 + 16); });
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.instances);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    mesh.count = list.length;
  }
  draw(mesh) {
    if (!mesh || !mesh.count) return;
    this.gl.bindVertexArray(mesh.array);
    this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, mesh.corners, mesh.count);
  }

  // ---------- a new track ----------
  setTrack(track) {
    const gl = this.gl;
    this.track = track;
    const scenery = buildScenery(track);
    for (const [name, list] of Object.entries(scenery.items)) this.place(this.meshes[name], list);
    for (const name of ['walls', 'flags']) {
      const old = this.meshes[name];
      if (old) { gl.deleteBuffer(old.buffer); gl.deleteBuffer(old.instances); gl.deleteVertexArray(old.array); }
      this.meshes[name] = this.mesh(scenery[name]);
      this.place(this.meshes[name], [{ matrix: M.identity() }]);
    }
    if (!this.ground) this.ground = this.buildGround();
    this.bakeMap(track, scenery.lamps);
    this.clearSkids();
  }

  buildGround() {
    const gl = this.gl, data = [];
    const add = (x, z, drop) => data.push(x, landHeight(x, z) - drop, z, ...landNormal(x, z, drop ? 6 : 0.8));
    const cell = (a, b, c, d, drop = 0) => { for (const p of [a, b, c, a, c, d]) add(p[0], p[1], drop); };
    const s = 3, w = REGION.width / 2, h = REGION.depth / 2;
    for (let x = -w; x < w; x += s) for (let z = -h; z < h; z += s) cell([x, z], [x + s, z], [x + s, z + s], [x, z + s]);
    // Rings that get wider with distance, up to the mountains
    const rings = [150]; while (rings[rings.length - 1] < 2100) rings.push(rings[rings.length - 1] * 1.045);
    const n = 220, at = (r, i) => [Math.cos(i / n * 6.28318) * r, Math.sin(i / n * 6.28318) * r];
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) {
      const q = [at(rings[k], i), at(rings[k + 1], i), at(rings[k + 1], i + 1), at(rings[k], i + 1)];
      if (q.every(p => Math.abs(p[0]) < w && Math.abs(p[1]) < h)) continue;
      const inside = q.some(p => Math.abs(p[0]) < w && Math.abs(p[1]) < h);
      cell(...q, inside ? 0.6 : 0.05);
    }
    const array = gl.createVertexArray(), buffer = gl.createBuffer();
    gl.bindVertexArray(array); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); }
    return { array, corners: data.length / 6 };
  }

  // The track map: a texture that stores, for each spot of ground, the distance to the road.
  // The ground shader turns that one number into asphalt, lines, kerbs and sand.
  bakeMap(track, lamps) {
    const gl = this.gl, w = 1024, h = 704, data = new Float32Array(w * h * 4);
    const toX = i => ((i + 0.5) / w - 0.5) * REGION.width, toZ = j => ((j + 0.5) / h - 0.5) * REGION.depth;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = (j * w + i) * 4;
      data[k] = 40; data[k + 2] = landHeight(toX(i), toZ(j));
    }
    const near = (x, z, r, visit) => {
      const i0 = Math.floor(((x - r) / REGION.width + 0.5) * w), i1 = Math.ceil(((x + r) / REGION.width + 0.5) * w);
      const j0 = Math.floor(((z - r) / REGION.depth + 0.5) * h), j1 = Math.ceil(((z + r) / REGION.depth + 0.5) * h);
      for (let j = Math.max(j0, 0); j <= Math.min(j1, h - 1); j++) for (let i = Math.max(i0, 0); i <= Math.min(i1, w - 1); i++) visit((j * w + i) * 4, toX(i), toZ(j));
    };
    const waves = Math.round(track.length / 3.2);
    for (let i = 0; i < track.count; i++) {
      const a = track.point(i), b = track.point(i + 1), dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
      near(a[0], a[1], 24, (k, x, z) => {
        const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1);
        const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
        if (d < data[k]) { data[k] = d; data[k + 1] = Math.sin((i + t) / track.count * waves * 2 * Math.PI); }
      });
    }
    for (const [lx, lz] of lamps) near(lx, lz, 30, (k, x, z) => {
      const d2 = (x - lx) ** 2 + (z - lz) ** 2;
      data[k + 3] += Math.max(0, 1 / (1 + d2 / 45) ** 1.5 - 0.01);
    });
    if (this.map) gl.deleteTexture(this.map);
    this.map = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.map);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    this.filter(gl.LINEAR);
  }

  clearSkids() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.skid.frame);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  drawSkids(list) {         // list of x, z, strength for triangles
    if (!list.length) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.skid.frame);
    gl.viewport(0, 0, ...this.skidSize);
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    this.use('skid', { uRegion: [REGION.width, REGION.depth] });
    gl.bindVertexArray(this.skidArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skidBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, list.length / 3);
    gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND);
  }

  // ---------- screen size ----------
  resize() {
    const gl = this.gl, ratio = Math.min(devicePixelRatio || 1, 2);
    let w = this.canvas.clientWidth * ratio, h = this.canvas.clientHeight * ratio;
    const fit = Math.min(1, Math.sqrt(this.quality.maxPixels / (w * h))) * this.scale;
    w = Math.max(16, Math.round(w * fit)); h = Math.max(16, Math.round(h * fit));
    if (w === this.width && h === this.height) return;
    this.width = this.canvas.width = w; this.height = this.canvas.height = h;
    if (this.image) {
      for (const t of [this.image, ...this.glow]) { gl.deleteTexture(t.texture); gl.deleteFramebuffer(t.frame); }
      gl.deleteTexture(this.depth); gl.deleteFramebuffer(this.scene.frame);
      for (const b of this.scene.buffers) gl.deleteRenderbuffer(b);
    }
    const inner = this.hdr ? gl.RGBA16F : gl.RGBA8, type = this.hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.image = this.target(w, h, inner, gl.RGBA, type);
    this.depth = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.depth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    this.filter(gl.NEAREST);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // The scene is drawn with several samples per pixel for smooth edges, then copied to the image
    const most = gl.getInternalformatParameter(gl.RENDERBUFFER, inner, gl.SAMPLES);
    const samples = Math.min(this.quality.samples, most && most.length ? most[0] : 0);
    this.scene = { frame: gl.createFramebuffer(), buffers: [gl.createRenderbuffer(), gl.createRenderbuffer()] };
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.frame);
    [[inner, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([format, at], i) => {
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.scene.buffers[i]);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, this.scene.buffers[i]);
    });
    this.glow = [];
    for (let i = 1; i <= 6; i++) this.glow.push(this.target(Math.max(2, w >> i), Math.max(2, h >> i), inner, gl.RGBA, type));
    this.previous = [];
  }

  // ---------- one frame ----------
  // views: [{ eye, target, up, fov, focus, boost, speed, rect: [x, y, w, h] in parts of the screen }]
  render({ views, time, stage, cars, heads, objects, particles, skids }) {
    const gl = this.gl, L = this.light;
    this.resize();
    this.drawSkids(skids);
    for (const [name, list] of Object.entries(objects)) this.place(this.meshes[name], list);
    const data = new Float32Array(particles);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

    const still = ['pine', 'rhododendron', 'temple', 'house', 'lamp', 'stand', 'person', 'gate', 'walls', 'flags', 'momo', 'ring'];
    const drawn = [];
    for (const [index, view] of views.entries()) {
      const rect = view.rect, px = [rect[0] * this.width, rect[1] * this.height, rect[2] * this.width, rect[3] * this.height].map(Math.round);
      const viewM = M.lookAt(view.eye, view.target, view.up);
      const viewProj = M.multiply(M.perspective(view.fov, px[2] / px[3], NEAR, FAR), viewM);
      const invViewProj = M.invert(viewProj);
      const old = this.previous[index] || { viewProj };

      // The sun's camera looks at the area in front of the player. It moves in whole
      // texels, otherwise the shadow edges would shimmer.
      const size = 62, texel = size * 2 / this.quality.shadow;
      const sunView = M.lookAt(V.mul(L.sun, 200), [0, 0, 0], [0, 1, 0]);
      const f = view.focus, s = [0, 1, 2].map(r => sunView[r] * f[0] + sunView[4 + r] * f[1] + sunView[8 + r] * f[2] + sunView[12 + r]);
      sunView[12] -= Math.round(s[0] / texel) * texel; sunView[13] -= Math.round(s[1] / texel) * texel; sunView[14] -= s[2] + 160;
      const shadowMatrix = M.multiply(M.ortho(size, 10, 320), sunView);

      const values = {
        uViewProj: viewProj, uShadowMatrix: shadowMatrix, uPrevViewProj: old.viewProj, uInvViewProj: invViewProj, uCamera: view.eye,
        uSunDir: L.sun, uSunColor: L.color, uZenith: L.zenith, uHorizon: L.horizon, uTime: time, uNight: L.night, uWet: L.wet, uStage: stage,
        uRegion: [REGION.width, REGION.depth], uMap: this.map, uShadow: this.shadowTexture, uShadowSize: this.quality.shadow,
        uHeadPos: heads.flatMap(h => h.pos), uHeadDir: heads.flatMap(h => h.dir), uCars: cars.flat(), uStill: 1,
        uSkid: this.skid.texture, uPrevColor: this.image.texture, uPrevDepth: this.depth, uPrevRect: rect, uPrevRange: [NEAR, FAR],
        uMirrorSteps: this.previous[index] ? this.quality.mirror : 0,
        uCount: this.quality.grass, uSpacing: 78 / Math.max(this.quality.grass, 1),
        uRight: [viewM[0], viewM[4], viewM[8]], uUp: [viewM[1], viewM[5], viewM[9]],
      };
      const start = this.track.place(0);
      values.uFinish = [start.x, start.z, Math.cos(start.angle), Math.sin(start.angle)];

      // 1. Shadow map
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFrame);
      gl.viewport(0, 0, this.quality.shadow, this.quality.shadow);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      if (stage >= 4) {
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 3);
        this.use('shadow', values);
        for (const name of [...still, 'carBody', 'wheel']) if (name !== 'ring') this.draw(this.meshes[name]);
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      // 2. The scene
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.frame);
      gl.viewport(...px); gl.enable(gl.SCISSOR_TEST); gl.scissor(...px);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.use('object', { ...values, uStill: 0 });
      this.draw(this.meshes.carBody); this.draw(this.meshes.wheel);
      this.use('object', values);
      for (const name of still) this.draw(this.meshes[name]);
      this.use('ground', values);
      gl.bindVertexArray(this.ground.array); gl.drawArrays(gl.TRIANGLES, 0, this.ground.corners);
      gl.bindVertexArray(this.empty);
      if (this.quality.grass) { this.use('grass', values); gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, this.quality.grass ** 2); }
      gl.depthFunc(gl.LEQUAL);
      this.use('sky', values); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthFunc(gl.LESS);
      if (data.length && stage >= 2) {
        gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
        this.use('particle', values);
        gl.bindVertexArray(this.particleArray); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.length / 8);
        gl.disable(gl.BLEND); gl.depthMask(true);
      }
      gl.disable(gl.SCISSOR_TEST);

      const w = [0, 1, 2, 3].map(r => viewProj[r] * L.sun[0] + viewProj[4 + r] * L.sun[1] + viewProj[8 + r] * L.sun[2]);
      drawn.push({ px, rect, values, viewProj, invViewProj, view, sun: w[3] > 0 ? [w[0] / w[3] * 0.5 + 0.5, w[1] / w[3] * 0.5 + 0.5] : null });
    }

    // Copy the many-sample scene into a normal texture
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.scene.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.image.frame);
    const all = [0, 0, this.width, this.height];
    gl.blitFramebuffer(...all, ...all, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);

    // 3. Glow
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.empty);
    if (stage >= 6) {
      let from = this.image;
      for (const [i, to] of this.glow.entries()) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame); gl.viewport(0, 0, to.width, to.height);
        this.use('down', { uImage: from.texture, uTexel: [0.75 / from.width, 0.75 / from.height], uFirst: i ? 0 : 1 });
        gl.drawArrays(gl.TRIANGLES, 0, 3); from = to;
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = this.glow.length - 1; i > 0; i--) {
        const small = this.glow[i], to = this.glow[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame); gl.viewport(0, 0, to.width, to.height);
        this.use('up', { uImage: small.texture, uTexel: [1 / small.width, 1 / small.height] });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.BLEND);
    }

    // 4. Final picture
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(...all);
    const one = drawn[0], single = drawn.length === 1;
    const inView = single && one.sun && L.night < 0.9 && !L.wet;
    const away = inView ? Math.max(Math.abs(one.sun[0] - 0.5), Math.abs(one.sun[1] - 0.5)) : 9;
    this.use('finish', {
      ...one.values, uImage: this.image.texture, uGlow: this.glow[0].texture, uDepth: this.depth, uSize: [this.width, this.height],
      uSunScreen: inView ? [...one.sun, clamp(1.6 - away * 1.6, 0, 1)] : [0, 0, 0], uSunTint: V.mul(L.color, 0.4),
      uBlur: single ? this.quality.blur * 0.55 : 0, uBoost: single ? one.view.boost : 0, uSpeed: single ? one.view.speed : 0,
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.previous = drawn;
  }
}
