// Run with: node tests.js
// Checks the rules, the physics and the track tools. The drawing needs a browser.
const assert = require('assert');
for (const f of ['math', 'track', 'car', 'race', 'models']) require(`./js/${f}.js`);
let passed = 0;
const test = (name, run) => { run(); passed++; console.log('ok  ' + name); };
const none = { gas: false, brake: false, steer: 0, drift: false, nitro: false };
const tracks = BUILT_IN_TRACKS.map(t => new Track(t));

test('a matrix times its inverse gives the identity', () => {
  const m = M.multiply(M.perspective(1, 1.6, 0.3, 900), M.lookAt([3, 5, 9], [0, 1, 0], [0, 1, 0]));
  M.multiply(m, M.invert(m)).forEach((v, i) => assert(Math.abs(v - M.identity()[i]) < 1e-6));
});
test('the smooth curve passes through every point, with even spacing', () => {
  const pts = BUILT_IN_TRACKS[2].points, curve = catmullRom(pts, 10);
  pts.forEach((p, i) => assert.deepStrictEqual(curve[i * 10], p));
  for (const t of tracks) for (let i = 0; i < t.count; i++) {
    const a = t.point(i), b = t.point(i + 1), d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    assert(d > STEP * 0.9 && d < STEP * 1.1);
  }
});
test('all built in tracks follow the track rules', () => BUILT_IN_TRACKS.forEach(t => assert.strictEqual(trackProblem(t.points), '')));
test('bad tracks and damaged links are refused', () => {
  assert(trackProblem([[0, 0], [1, 1]]));
  assert(trackProblem([[200, 200], [900, 500], [900, 200], [200, 500]]));       // crosses itself
  for (const bad of [null, {}, { points: 'x' }, { points: [[1], [2], [3], [4]] }, { points: [['a', 'b'], [0, 0], [1, 1], [2, 2]] }]) assert.strictEqual(cleanTrack(bad), null);
  assert.strictEqual(cleanTrack({ name: 'x'.repeat(99), points: BUILT_IN_TRACKS[2].points }).name.length, 24);
});
test('reversing over the finish line does not count as a lap', () => {
  const car = new Car(tracks[0], 0);
  for (let k = 0; k < 10; k++) for (const keys of [{ ...none, brake: true }, { ...none, gas: true }]) for (let i = 0; i < 260; i++) { car.update(keys); car.finishedLap(0); }
  assert.strictEqual(car.laps, 0);
});
test('random driving never leaves the road area or breaks the numbers', () => {
  const random = makeRandom(4);
  for (const track of tracks) for (let run = 0; run < 8; run++) {
    const car = new Car(track, run % 4);
    for (let k = 0; k < 100; k++) {
      const keys = { gas: random() < 0.8, brake: random() < 0.2, steer: Math.sign(random() - 0.5), drift: random() < 0.3, nitro: random() < 0.4 };
      for (let i = 0; i < 40; i++) car.update(keys);
      const off = Math.abs(track.side(car.x, car.z, car.index).offset);
      assert(Number.isFinite(car.x + car.z + car.angle + car.speed) && off <= WALL + 0.5, `offset ${off}`);
    }
  }
});
test('every computer level finishes 3 laps on every track, and harder is faster', () => {
  for (const track of tracks) {
    const times = ['Easy', 'Medium', 'Hard'].map(level => {
      const car = new Car(track, 0), driver = new Driver(car, level);
      let t = 0; while (car.laps < 3 && t < 300) { car.update(driver.keys()); t += DT; car.finishedLap(t); }
      assert.strictEqual(car.laps, 3); return t;
    });
    assert(times[0] > times[1] && times[1] > times[2]);
  }
});
test('a slow human (keys only, 0.2 s reaction) can finish, and drifting fills nitro', () => {
  for (const track of tracks) {
    const car = new Car(track, 0), driver = new Driver(car, 'Medium'), late = [];
    let t = 0; while (car.laps < 1 && t < 200) {
      const k = driver.keys(); late.push({ ...none, gas: k.gas, brake: k.brake, steer: Math.abs(k.steer) > 0.25 ? Math.sign(k.steer) : 0 });
      car.update(late.length > 24 ? late.shift() : none); t += DT; car.finishedLap(t);
    }
    assert.strictEqual(car.laps, 1); console.log(`      ${track.name}: ${t.toFixed(1)} s`);
  }
  const car = new Car(tracks[2], 0); car.nitro = 0;
  for (let i = 0; i < 300; i++) car.update({ ...none, gas: true });
  for (let i = 0; i < 90; i++) car.update({ ...none, gas: true, steer: 1, drift: true });
  assert(car.nitro > 0.05);
});
test('races start after the countdown, end, and give an order', () => {
  for (const mode of ['race', 'two', 'time']) {
    const race = new Race({ track: tracks[2], mode, laps: 1, level: 'Hard' });
    race.step([none, none]); assert.strictEqual(race.time, 0);
    for (let i = 0; i < race.humans; i++) race.drivers[i] = new Driver(race.cars[i], 'Hard');
    let n = 0; while (!race.over && n++ < 120 * 200) race.step([none, none]);
    assert(race.over); const o = race.order(); assert(o[0].finishTime > 0);
    for (let i = 1; i < o.length; i++) assert(!o[i].finishTime || o[i].finishTime >= o[i - 1].finishTime);
    if (mode === 'time') assert(race.ghost.path.length > 100 && race.bestLap > 5);
  }
});
test('only a better lap replaces the ghost', () => {
  const race = new Race({ track: tracks[2], mode: 'time', laps: 1, ghost: { time: 1, path: [] } });
  race.drivers[0] = new Driver(race.cars[0], 'Hard');
  while (!race.over) race.step([none]);
  assert.strictEqual(race.ghost.time, 1); assert.strictEqual(race.bestLap, null);
});
test('every model has complete corners and no broken numbers', () => {
  for (const name of ['carBody', 'wheel', 'pine', 'rhododendron', 'temple', 'house', 'lamp', 'stand', 'person', 'gate', 'momo', 'ring']) {
    const d = Models[name](); assert(d.length && d.length % (14 * 3) === 0 && d.every(Number.isFinite), name);
  }
});
test('no scenery stands on the road', () => {
  for (const track of tracks) for (const [name, list] of Object.entries(buildScenery(track).items)) for (const o of name === 'gate' ? [] : list)
    assert(track.distanceTo(o.matrix[12], o.matrix[14]) > WALL - 0.1, `${track.name} ${name}`);
});
console.log(`\nAll ${passed} tests passed.`);
