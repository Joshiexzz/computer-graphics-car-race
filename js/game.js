// Joins everything together: keyboard, camera, smoke, on screen numbers, menus and the main loop.
const $ = id => document.getElementById(id);
const STEPS = [
  ['Shapes', 'Everything is made of triangles. Code builds each model as a list of corner points, and a vertex shader works out where each corner lands on your screen with a 4 x 4 matrix.'],
  ['Colour', 'A fragment shader now fills every triangle. The road isn\'t a picture. The shader knows how far each spot is from the middle of the road, and picks asphalt, a white line, a kerb or grass from that one number.'],
  ['Light', 'Each surface has a normal, an arrow that points straight out of it. Surfaces that face the sun get more light, using the dot product of the normal and the sun direction. The sky adds soft light.'],
  ['Shadows', 'The scene is first drawn from the sun, saving only distances. If a spot is further from the sun than the saved distance, something is in the way, so it is in shadow. Nine checks per pixel make soft edges.'],
  ['Reflections', 'Shiny paint mirrors the sky, more strongly at flat angles (the Fresnel effect). On a wet road, each pixel follows its mirrored ray through the last picture to find what it should reflect.'],
  ['Final picture', 'Bright parts glow, fast parts blur along the way they moved, far things fade into fog, and a film curve fits very bright light into what a screen can show.'],
];
const OPTIONS = {
  mode: [['race', 'Race'], ['two', '2 players'], ['time', 'Time trial']],
  laps: [[1, '1'], [2, '2'], [3, '3'], [5, '5']],
  level: [['Easy', 'Easy'], ['Medium', 'Medium'], ['Hard', 'Hard']],
  light: [['Morning', 'Morning'], ['Sunset', 'Sunset'], ['Night', 'Night']],
  rain: [[false, 'Dry'], [true, 'Rain']],
  quality: [['Auto', 'Auto'], ['Light', 'Light'], ['Medium', 'Medium'], ['High', 'High'], ['Ultra', 'Ultra']],
};
const MODE_HELP = {
  race: 'You against three computer drivers.',
  two: 'Split screen on one keyboard, plus two computer drivers.',
  time: 'Alone against the ghost of your own best lap.',
};

// Saved settings. Private windows can refuse storage, so failures are ignored.
const store = {
  get(key, other) { try { return JSON.parse(localStorage.getItem('race3d.' + key)) ?? other; } catch { return other; } },
  set(key, value) { try { localStorage.setItem('race3d.' + key, JSON.stringify(value)); return true; } catch { return false; } },
};
const formatTime = s => s == null ? '--:--.--' : `${Math.floor(Math.floor(s * 100 + 1e-6) / 6000)}:${(Math.floor(s * 100 + 1e-6) % 6000 / 100).toFixed(2).padStart(5, '0')}`;

class Game {
  constructor() {
    this.renderer = new Renderer($('view'));
    this.sound = new Sound();
    this.settings = { mode: 'race', track: 0, laps: 2, level: 'Medium', light: 'Sunset', rain: false, quality: 'Auto' };
    const saved = store.get('settings', {});
    for (const [k, list] of Object.entries(OPTIONS)) if (list.some(o => o[0] === saved[k])) this.settings[k] = saved[k];
    this.tracks = [...BUILT_IN_TRACKS, ...store.get('tracks', []).map(cleanTrack).filter(Boolean)];
    this.bests = store.get('bests', {});
    this.held = new Set(); this.touch = { steer: 0, brake: false, nitro: false, drift: false, used: false };
    this.particles = []; this.skids = []; this.cameras = [{}, {}]; this.cameraMode = 0; this.stage = 6;
    this.clock = 0; this.left = 0; this.slow = 0;
    this.readLink();
    this.applyQuality(); this.applyLight(); this.setTrack(this.settings.track);
    this.bindKeys(); this.bindMenu(); this.showMenu();
  }

  // ---------- settings and menus ----------
  readLink() {
    const m = location.hash.match(/^#track=([\w-]+)$/); if (!m) return;
    try {
      const bytes = Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const track = cleanTrack(JSON.parse(new TextDecoder().decode(bytes)));
      if (!track) throw 0;
      this.tracks.push(track); this.settings.track = this.tracks.length - 1;
    } catch { this.notice = 'That track link is damaged, so the normal tracks are shown.'; }
  }
  static link(track) {
    let text = ''; for (const b of new TextEncoder().encode(JSON.stringify({ name: track.name, points: track.points }))) text += String.fromCharCode(b);
    return location.href.split('#')[0] + '#track=' + btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  applyQuality() {
    const q = this.settings.quality;
    this.renderer.setQuality(q === 'Auto' ? Renderer.guessQuality(this.renderer.gpu) : q); this.slow = 0;
  }
  applyLight() { this.renderer.setLight(this.settings.light, this.settings.rain); }
  setTrack(i) {
    this.settings.track = clamp(i, 0, this.tracks.length - 1);
    this.track = new Track(this.tracks[this.settings.track]);
    this.key = JSON.stringify(this.track.points);     // best laps belong to the shape, not the name
    this.renderer.setTrack(this.track);
    this.drawMap(); this.startDemo();
  }
  startDemo() { this.begin(new Race({ track: this.track, mode: 'demo', level: 'Hard' })); }
  begin(race) {
    this.race = race; this.left = 0; this.particles = []; this.cameras = [{}, {}];
    this.renderer.clearSkids(); this.renderer.previous = [];
  }

  bindMenu() {
    for (const [name, list] of Object.entries(OPTIONS)) {
      const box = $('opt-' + name);
      for (const [value, label] of list) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.onclick = () => {
          this.settings[name] = value;
          if (name === 'quality') this.applyQuality();
          if (name === 'light' || name === 'rain') this.applyLight();
          this.updateMenu();
        };
        box.append(b);
      }
    }
    $('gpu').textContent = this.renderer.gpu;
    $('start').onclick = () => this.startRace();
    $('open-steps').onclick = () => this.showSteps(5);
    $('open-editor').onclick = () => this.editor.open();
    $('close-steps').onclick = () => { this.stage = 6; this.showMenu(); };
    STEPS.forEach(([name], i) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = `${i + 1}. ${name}`;
      b.onclick = () => this.showSteps(i); $('step-list').append(b);
    });
    $('resume').onclick = () => this.pause(false);
    for (const id of ['restart', 'again']) $(id).onclick = () => this.startRace();
    for (const id of ['quit', 'results-menu']) $(id).onclick = () => { this.startDemo(); this.showMenu(); };
    $('pause-button').onclick = () => this.pause(true);
    $('copy-link').onclick = () => copyText(Game.link(this.tracks[this.settings.track]), $('copy-link'));
    $('remove-track').onclick = () => {
      if (!confirm('Remove this track from your list?')) return;
      const i = this.settings.track; this.tracks.splice(i, 1); this.saveTracks(); this.setTrack(0); this.updateMenu();
    };
    this.editor = new Editor(track => {
      this.tracks.push(track); const saved = this.saveTracks();
      this.setTrack(this.tracks.length - 1); this.updateMenu(); return saved;
    });
  }
  saveTracks() { return store.set('tracks', this.tracks.slice(BUILT_IN_TRACKS.length)); }
  updateMenu() {
    for (const [name, list] of Object.entries(OPTIONS)) [...$('opt-' + name).children].forEach((b, i) => b.setAttribute('aria-pressed', list[i][0] === this.settings[name]));
    const box = $('opt-track'); box.textContent = '';
    this.tracks.forEach((t, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = t.name; b.setAttribute('aria-pressed', i === this.settings.track);
      b.onclick = () => { this.setTrack(i); this.updateMenu(); }; box.append(b);
    });
    const own = this.settings.track >= BUILT_IN_TRACKS.length;
    $('own-track').hidden = !own;
    $('row-level').hidden = this.settings.mode === 'time';
    $('mode-help').textContent = MODE_HELP[this.settings.mode];
    const two = this.settings.mode === 'two';
    $('keys-one').hidden = two; $('keys-two').hidden = !two;
    $('best').textContent = formatTime(this.bests[this.key]?.time);
    $('notice').textContent = this.notice || '';
    $('quality-now').textContent = this.renderer.qualityName;
    store.set('settings', this.settings);
  }
  show(name) {
    this.screen = name;
    for (const id of ['menu', 'steps', 'pause', 'results', 'editor']) $(id).hidden = id !== name;
    const racing = ['race', 'pause', 'results'].includes(name);
    $('hud').hidden = !racing;
    document.body.classList.toggle('two', racing && this.race.mode === 'two');
    document.body.classList.toggle('racing', name === 'race');
  }
  showMenu() { this.stage = 6; this.show('menu'); this.updateMenu(); }
  showSteps(i) {
    this.stage = i + 1; this.show('steps');
    $('step-title').textContent = STEPS[i][0]; $('step-text').textContent = STEPS[i][1];
    [...$('step-list').children].forEach((b, k) => b.setAttribute('aria-pressed', k === i));
  }
  pause(on) {
    if (on && this.screen === 'race') { this.show('pause'); $('resume').focus(); }
    else if (!on && this.screen === 'pause') { this.held.clear(); this.show('race'); }
  }
  startRace() {
    this.sound.start(); this.held.clear(); this.stage = 6;
    const s = this.settings;
    this.begin(new Race({ track: this.track, mode: s.mode, laps: s.laps, level: s.level, ghost: s.mode === 'time' ? this.bests[this.key] || null : null }));
    this.message = null;
    this.show('race'); document.activeElement?.blur();
  }
  showResults() {
    const race = this.race, me = race.cars[0], body = $('result-rows'); body.textContent = '';
    race.order().forEach((car, i) => {
      const row = body.insertRow(), best = car.lapTimes.length ? Math.min(...car.lapTimes.slice(0, race.laps)) : null;
      const who = race.cars.indexOf(car), name = who < race.humans ? (race.humans === 2 ? `Player ${who + 1} (${car.name.toLowerCase()})` : 'You') : car.name;
      [i + 1, name, car.finishTime ? formatTime(car.finishTime) : 'Still driving', formatTime(best)].forEach(v => { row.insertCell().textContent = v; });
      if (who < race.humans) row.className = 'you';
    });
    const place = race.position(me);
    $('result-title').textContent = race.mode === 'two' ? `Player ${race.position(race.cars[1]) < place ? 2 : 1} wins the duel`
      : race.mode === 'time' ? (race.bestLap ? 'New best lap!' : 'Finished') : place === 1 ? 'You won!' : `You finished ${['', '1st', '2nd', '3rd', '4th'][place]}`;
    this.show('results'); $('again').focus();
  }

  // ---------- controls ----------
  bindKeys() {
    const game = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Slash', 'Period'];
    addEventListener('keydown', e => {
      if (e.target.closest?.('input') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.screen === 'race' && game.includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      if (e.code === 'Escape' || e.code === 'KeyP') this.screen === 'pause' ? this.pause(false) : this.pause(true);
      if (e.code === 'KeyC' && this.screen === 'race') { this.cameraMode = (this.cameraMode + 1) % 3; this.cameras = [{}, {}]; }
      if (e.code === 'KeyM') { this.sound.setOn(!this.sound.on); this.message = { text: this.sound.on ? 'Sound on' : 'Sound off', until: this.clock + 1.2 }; }
      if (e.code === 'KeyR' && this.screen === 'race') this.startRace();
    });
    addEventListener('keyup', e => this.held.delete(e.code));
    addEventListener('blur', () => { this.held.clear(); this.pause(true); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(true); });
    // Touch screens: the car drives by itself, thumbs steer
    addEventListener('touchstart', () => { this.touch.used = true; document.body.classList.add('touch'); }, { passive: true });
    for (const b of document.querySelectorAll('[data-touch]')) {
      const [name, value] = b.dataset.touch.split(':');
      const set = on => e => { e.preventDefault(); this.touch[name] = name === 'steer' ? (on ? Number(value) : 0) : on; };
      b.addEventListener('pointerdown', set(true));
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, set(false));
      b.addEventListener('contextmenu', e => e.preventDefault());
    }
  }
  keys() {
    const h = (...codes) => codes.some(c => this.held.has(c));
    const make = (up, down, left, right, drift, nitro) => ({ gas: h(...up), brake: h(...down), steer: h(...right) - h(...left), drift: h(...drift), nitro: h(...nitro) });
    if (this.race.mode === 'two') return [
      make(['KeyW'], ['KeyS'], ['KeyA'], ['KeyD'], ['Space'], ['KeyF']),
      make(['ArrowUp'], ['ArrowDown'], ['ArrowLeft'], ['ArrowRight'], ['Slash', 'Numpad0'], ['Period', 'NumpadDecimal']),
    ];
    const k = make(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown'], ['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight'], ['Space'], ['KeyF', 'KeyN', 'Period']);
    if (this.touch.used) {
      const t = this.touch;
      k.steer = k.steer || t.steer; k.brake ||= t.brake; k.drift ||= t.drift; k.nitro ||= t.nitro; k.gas ||= !k.brake;
    }
    return [k];
  }

  // ---------- one picture ----------
  loop(now) {
    requestAnimationFrame(t => this.loop(t));
    const seconds = Math.min((now - (this.last ?? now)) / 1000, 0.1); this.last = now;
    this.advance(seconds); this.draw(seconds); this.watchSpeed(seconds);
  }

  // The physics always takes equal steps, however fast the screen is
  advance(seconds) {
    this.clock += seconds;
    if (this.screen === 'pause' || this.screen === 'editor') return;
    this.left += seconds * (this.screen === 'steps' ? 0.35 : 1);
    const keys = this.race.humans ? this.keys() : [];
    while (this.left >= DT) {
      this.left -= DT; this.race.step(keys); this.stepEffects(DT);
      for (const e of this.race.takeEvents()) this.onEvent(e);
    }
    if (this.race.over && this.screen === 'race') this.showResults();
  }
  onEvent({ type, car, value }) {
    const race = this.race, person = race.cars.indexOf(car);
    if (type === 'hit') {
      const f = car.forward;
      for (let i = 0; i < Math.min(18, value * 2); i++) this.addParticle(car.x + f[0] * 1.8, 0.5, car.z + f[1] * 1.8, {
        v: [car.vx * 0.5 + (Math.random() - 0.5) * 12, Math.random() * 6, car.vz * 0.5 + (Math.random() - 0.5) * 12], size: 0.06, grow: 0, life: 0.5, color: [9, 4.5, 1.2], alpha: -1, fall: 14 });
      if (person < race.humans) this.cameras[person].shake = Math.min(0.5, value * 0.03);
    }
    if (this.screen !== 'race' || (car && person >= race.humans)) return;
    this.sound.play(type);
    if (type === 'go') this.message = { text: 'GO!', until: this.clock + 0.9 };
    if (type === 'lap') this.message = { text: car.laps === race.laps - 1 ? 'Last lap' : `Lap ${formatTime(value)}`, until: this.clock + 1.8 };
    if (type === 'finish') this.message = { text: 'Finish!', until: this.clock + 2.5 };
    if (race.bestLap && this.bests[this.key]?.time !== race.ghost.time) { this.bests[this.key] = race.ghost; store.set('bests', this.bests); }
  }

  // Smoke, dust, spray, flames and tyre marks
  addParticle(x, up, z, p) {
    if (this.particles.length < 1400) this.particles.push({ x, y: landHeight(x, z) + up, z, age: 0, drag: 1.5, fall: 0, ...p });
  }
  stepEffects(dt) {
    const wet = this.renderer.light.wet;
    for (const car of this.race.cars) {
      const f = car.forward, r = [-f[1], f[0]], v = Math.abs(car.speed), sliding = car.slide > 3.2 && !car.onGrass;
      const marks = car.marks ||= [null, null];
      [-0.8, 0.8].forEach((s, i) => {
        const x = car.x - f[0] * 1.32 + r[0] * s, z = car.z - f[1] * 1.32 + r[1] * s;
        if (sliding) {
          const old = marks[i], now = { x, z };
          if (!old) marks[i] = now;
          else if (Math.hypot(x - old.x, z - old.z) > 0.35) {
            const w = 0.15, a = Math.min(0.75, car.slide * 0.07), q = (p, k) => [p.x + r[0] * w * k, p.z + r[1] * w * k, a];
            this.skids.push(...q(old, -1), ...q(old, 1), ...q(now, 1), ...q(old, -1), ...q(now, 1), ...q(now, -1));
            marks[i] = now;
          }
        } else marks[i] = null;
        const rnd = () => Math.random() - 0.5;
        if (car.slide > 4.5 && sliding && Math.random() < 0.2) this.addParticle(x, 0.3, z, { v: [car.vx * 0.25 + rnd() * 2, 0.9, car.vz * 0.25 + rnd() * 2], size: 0.35, grow: 2, life: 0.9, color: [0.8, 0.8, 0.82], alpha: 0.24 });
        else if (car.onGrass && v > 6 && Math.random() < 0.2) this.addParticle(x, 0.2, z, { v: [car.vx * 0.3 + rnd() * 2, 1.4, car.vz * 0.3 + rnd() * 2], size: 0.3, grow: 1.9, life: 0.9, color: [0.55, 0.38, 0.22], alpha: 0.35 });
        else if (wet && v > 10 && Math.random() < v * 0.004) this.addParticle(x, 0.25, z, { v: [car.vx * 0.55 + rnd() * 3, 1.8, car.vz * 0.55 + rnd() * 3], size: 0.25, grow: 2.2, life: 0.55, color: [0.75, 0.8, 0.85], alpha: 0.16 });
        if (car.boosting && Math.random() < 0.6) this.addParticle(car.x - f[0] * 2.3 + r[0] * s * 0.37, 0.4, car.z - f[1] * 2.3 + r[1] * s * 0.37,
          { v: [car.vx * 0.8 - f[0] * 5, 0, car.vz * 0.8 - f[1] * 5], size: 0.24, grow: -0.6, life: 0.16, color: [1, 3.2, 9], alpha: -1 });
      });
    }
    const drag = Math.exp(-1.5 * dt);
    for (const p of this.particles) {
      p.age += dt; p.size = Math.max(0.01, p.size + p.grow * dt); p.v[1] -= p.fall * dt;
      p.x += p.v[0] * dt; p.y += p.v[1] * dt; p.z += p.v[2] * dt;
      p.v[0] *= drag; p.v[1] *= drag; p.v[2] *= drag;
    }
    this.particles = this.particles.filter(p => p.age < p.life);
  }

  // Position between two physics steps, for smooth movement on fast screens
  pose(car) {
    const t = this.left / DT, p = car.previous;
    return { x: p.x + (car.x - p.x) * t, z: p.z + (car.z - p.z) * t, angle: p.angle + angleDifference(car.angle, p.angle) * t };
  }
  carMatrix({ x, z, angle }, roll = 0, pitch = 0) {
    const up = landNormal(x, z), f0 = [Math.cos(angle), 0, Math.sin(angle)];
    let r = V.norm(V.cross(f0, up)), f = V.cross(up, r), u = up;
    u = V.norm(V.add(u, V.add(V.mul(r, roll), V.mul(f, pitch))));
    r = V.norm(V.cross(f, u)); f = V.cross(u, r);
    return M.fromAxes(f, u, r, [x, landHeight(x, z), z]);
  }
  chase(car, pose, cam, seconds) {
    const ground = (x, z) => landHeight(x, z), f = [Math.cos(pose.angle), Math.sin(pose.angle)], y = ground(pose.x, pose.z);
    const v = Math.max(0, car.speed), fast = clamp(v / CAR.nitroSpeed, 0, 1);
    cam.fov = (cam.fov ?? 60) + ((60 + fast * 14 + (car.boosting ? 9 : 0)) - (cam.fov ?? 60)) * (1 - Math.exp(-4 * seconds));
    const view = { up: [0, 1, 0], fov: cam.fov * Math.PI / 180, focus: [pose.x + f[0] * 24, y, pose.z + f[1] * 24], boost: car.boosting ? 1 : 0, speed: fast };
    if (this.cameraMode === 2) {      // straight down, like the original 2D game
      view.eye = [pose.x, y + 70, pose.z + 0.01]; view.target = [pose.x, y, pose.z]; view.up = [0, 0, -1]; view.fov = 0.9; view.focus = [pose.x, y, pose.z];
    } else if (this.cameraMode === 1) {   // from the bonnet
      view.eye = [pose.x + f[0] * 0.65, y + 1.22, pose.z + f[1] * 0.65];
      const tx = pose.x + f[0] * 12, tz = pose.z + f[1] * 12; view.target = [tx, ground(tx, tz) + 1, tz];
    } else {
      cam.angle = (cam.angle ?? pose.angle) + angleDifference(pose.angle, cam.angle ?? pose.angle) * (1 - Math.exp(-6 * seconds));
      const back = 6.6 + fast * 1.2, x = pose.x - Math.cos(cam.angle) * back, z = pose.z - Math.sin(cam.angle) * back;
      view.eye = [x, Math.max(y + 2.5, ground(x, z) + 1.5), z];
      const tx = pose.x + Math.cos(cam.angle) * 5, tz = pose.z + Math.sin(cam.angle) * 5;
      view.target = [tx, (y + ground(tx, tz)) / 2 + 1.05, tz];
    }
    cam.shake = (cam.shake || 0) * Math.exp(-7 * seconds);
    const s = cam.shake + (car.boosting ? 0.018 : 0) + (car.onGrass ? 0.03 * fast : 0);
    if (this.screen === 'race') view.eye = view.eye.map(e => e + (Math.random() - 0.5) * s);
    return view;
  }
  demoView() {
    // A camera beside the leader that slowly changes its angle
    const p = this.pose(this.race.order()[0]), t = this.clock, a = p.angle + Math.PI + 0.9 * Math.sin(t * 0.17), d = 8.5 + 2.5 * Math.sin(t * 0.23);
    const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d, y = landHeight(p.x, p.z);
    const eye = [x, Math.max(landHeight(x, z) + 0.7, y + 1.7 + Math.sin(t * 0.31)), z];
    // The menu covers the left side, so aim a little to the left of the car
    const wide = this.screen === 'menu' && innerWidth > 900, side = V.norm(V.cross([0, 1, 0], V.sub(eye, [p.x, y, p.z])));
    const target = V.add([p.x, y + 0.9, p.z], V.mul(side, wide ? -d * 0.28 : 0));
    return { eye, target, up: [0, 1, 0], fov: 0.95, focus: [p.x, y, p.z], boost: 0, speed: 0 };
  }

  draw(seconds) {
    if (this.screen === 'editor') return;
    const race = this.race, bodies = [], wheels = [], heads = [], spots = [];
    const addCar = (pose, color, car) => {
      const roll = car ? car.steer * clamp(car.speed / 40, 0, 1) * -0.05 : 0, matrix = this.carMatrix(pose, roll, car?.boosting ? -0.03 : 0);
      const braking = car && car.speed < (car.oldSpeed ?? 0) - 0.05;
      bodies.push({ matrix, tint: [...color, car ? (braking ? 1.9 : 1) : 0.4] });
      const flat = this.carMatrix(pose);
      for (const [x, z] of [[1.36, 0.85], [1.36, -0.85], [-1.32, 0.85], [-1.32, -0.85]]) {
        const st = x > 0 && car ? car.steer * 0.4 : 0, sp = car ? -car.wheelSpin % 6.2832 : 0;
        const turn = M.place([x, 0.36, z], st), c = Math.cos(sp), s = Math.sin(sp);
        wheels.push({ matrix: M.multiply(flat, M.multiply(turn, [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])), tint: [1, 1, 1, car ? 1 : 0.4] });
      }
      if (car) {
        car.oldSpeed = car.speed;
        heads.push({ pos: [...[0, 1, 2].map(k => matrix[k] * 2.2 + matrix[4 + k] * 0.65 + matrix[12 + k]), 1], dir: V.norm([0, 1, 2].map(k => matrix[k] - matrix[4 + k] * 0.07)) });
        spots.push([pose.x, pose.z, Math.cos(pose.angle), Math.sin(pose.angle)]);
      }
    };
    for (const car of race.cars) addCar(this.pose(car), car.color, car);
    const ghost = race.ghostNow(); if (ghost) addCar(ghost, [0.5, 0.75, 1], null);
    while (heads.length < 4) { heads.push({ pos: [0, 0, 0, 0], dir: [1, 0, 0] }); spots.push([9999, 9999, 1, 0]); }
    const live = race.momos.filter(m => m.back <= race.time), t = this.clock;
    const momo = live.map(m => ({ matrix: M.place([m.x, landHeight(m.x, m.z) + 1.05 + Math.sin(t * 2.5 + m.x) * 0.15, m.z], t * 1.6, 0.85) }));
    const ring = live.map(m => ({ matrix: M.place([m.x, landHeight(m.x, m.z) + 0.12, m.z], 0, 0.9 + Math.sin(t * 4) * 0.06) }));

    const people = race.humans && ['race', 'pause', 'results'].includes(this.screen);
    let views;
    if (!people) views = [{ ...this.demoView(), rect: [0, 0, 1, 1] }];
    else if (race.mode === 'two') views = [0, 1].map(i => ({ ...this.chase(race.cars[i], this.pose(race.cars[i]), this.cameras[i], seconds), rect: innerWidth >= innerHeight ? [i * 0.5, 0, 0.5, 1] : [0, 0.5 - i * 0.5, 1, 0.5] }));
    else views = [{ ...this.chase(race.cars[0], this.pose(race.cars[0]), this.cameras[0], seconds), rect: [0, 0, 1, 1] }];
    if (this.cameraMode === 1 && people && views.length === 1) { bodies.shift(); wheels.splice(0, 4); }

    // Far particles first, so near smoke covers them
    const eye = views[0].eye, list = [];
    this.particles.map(p => [(p.x - eye[0]) ** 2 + (p.z - eye[2]) ** 2, p]).sort((a, b) => b[0] - a[0])
      .forEach(([, p]) => { const k = 1 - p.age / p.life; list.push(p.x, p.y, p.z, p.size, ...p.color, p.alpha * k); });
    const skids = this.skids; this.skids = [];
    this.renderer.render({ views, time: this.clock % 3600, stage: this.stage, cars: spots, heads, particles: list, skids, objects: { carBody: bodies, wheel: wheels, momo, ring } });
    if (people) this.updateHud();
    const driving = this.screen === 'race';
    [0, 1].forEach(i => this.sound.drive(i, driving && i < race.humans ? race.cars[i] : null));
  }

  // In Auto, draw fewer pixels when the computer can't keep up
  watchSpeed(seconds) {
    if (this.settings.quality !== 'Auto' || document.hidden || this.screen === 'editor' || seconds <= 0) return;
    this.slow = this.slow * 0.97 + (seconds > 0.024 ? 0.03 : 0);
    if (this.slow < 0.6) return;
    this.slow = 0;
    const r = this.renderer, order = Object.keys(QUALITY), lower = order[order.indexOf(r.qualityName) - 1];
    if (r.scale > 0.75) r.scale *= 0.85;
    else if (lower) r.setQuality(lower);
    else if (r.scale > 0.4) r.scale *= 0.85;
    $('quality-now').textContent = r.qualityName;
  }

  // ---------- numbers on the screen ----------
  drawMap() {
    const c = $('map'), g = c.getContext('2d', { willReadFrequently: true }), k = this.mapScale = 190 / 375;
    c.width = 200; c.height = 124;
    g.lineJoin = 'round'; g.beginPath();
    this.track.line.forEach(([x, z]) => g.lineTo(100 + x * k, 62 + z * k)); g.closePath();
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 9; g.stroke(); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 4; g.stroke();
    this.mapPicture = g.getImageData(0, 0, 200, 124);
  }
  updateHud() {
    const race = this.race, set = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
    for (let i = 0; i < race.humans; i++) {
      const car = race.cars[i];
      set(`speed${i}`, String(Math.round(Math.abs(car.speed) * 3.6)));
      set(`lap${i}`, `${Math.min(car.laps + 1, race.laps)}/${race.laps}`);
      set(`place${i}`, race.mode === 'time' ? '' : ['1st', '2nd', '3rd', '4th'][race.position(car) - 1]);
      set(`time${i}`, formatTime(car.finishTime || race.time));
      $(`nitro${i}`).style.width = car.nitro * 100 + '%';
      set(`wrong${i}`, car.wrongWay() ? 'Wrong way' : '');
    }
    set('ghost-time', race.mode === 'time' && race.ghost ? `Best lap ${formatTime(race.ghost.time)}` : '');
    const m = this.message;
    set('message', race.countdown > 0 ? String(Math.ceil(race.countdown)) : m && m.until > this.clock ? m.text : '');
    const g = $('map').getContext('2d'), k = this.mapScale; g.putImageData(this.mapPicture, 0, 0);
    for (const car of [...race.cars].reverse()) {
      g.beginPath(); g.arc(100 + car.x * k, 62 + car.z * k, 4.5, 0, 7); g.fillStyle = car.css; g.fill(); g.strokeStyle = '#10141c'; g.lineWidth = 1.5; g.stroke();
    }
  }
}

function copyText(text, button) {
  const old = button.textContent, done = ok => { button.textContent = ok ? 'Link copied' : 'Could not copy'; setTimeout(() => { button.textContent = old; }, 1600); };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => done(true), () => { prompt('Copy this link:', text); });
  else prompt('Copy this link:', text);
}

addEventListener('load', () => {
  try {
    window.game = new Game();
    $('view').addEventListener('webglcontextlost', e => { e.preventDefault(); location.reload(); });
    requestAnimationFrame(t => game.loop(t));
  } catch (error) {
    console.error(error);
    $('failed').hidden = false; $('failed-text').textContent = error.message;
  }
});
