// The rules of a race: countdown, laps, positions, momos, best laps. No drawing happens here.
const MOMO_BACK = 7;          // seconds until an eaten momo comes back
const GHOST_STEP = 4;         // the ghost stores every 4th physics step

class Race {
  // mode: 'race' (you against 3 computers), 'two' (split screen), 'time' (alone), 'demo' (computers only)
  constructor({ track, mode, laps = 2, level = 'Medium', ghost = null }) {
    Object.assign(this, { track, mode, laps, ghost });
    this.humans = { race: 1, two: 2, time: 1, demo: 0 }[mode];
    const count = mode === 'time' ? 1 : 4;
    // People start at the back of the grid, so there is someone to overtake
    const slots = mode === 'race' ? [3, 0, 1, 2] : mode === 'two' ? [2, 3, 0, 1] : [0, 1, 2, 3];
    this.cars = slots.slice(0, count).map((slot, i) => new Car(track, slot, CAR_COLORS[i]));
    this.drivers = this.cars.map((car, i) => i < this.humans ? null : new Driver(car, level));
    this.momos = [];
    for (let i = 1; i < 9; i++) {
      const p = track.place(Math.round(track.count * i / 9), [-3, 0, 3][i % 3]);
      this.momos.push({ x: p.x, z: p.z, back: 0 });
    }
    this.countdown = mode === 'demo' ? 0 : 3;
    this.time = 0;
    this.over = false;
    this.path = [];           // this lap, saved as a ghost if it's the best one
    this.bestLap = null;
    this.events = [];
  }

  event(type, car, value = 0) { this.events.push({ type, car, value }); }
  takeEvents() { const e = this.events; this.events = []; return e; }

  // Move everything by one physics step. keys holds the controls of each person.
  step(keys) {
    if (this.countdown > 0) {
      const before = Math.ceil(this.countdown);
      this.countdown = Math.max(0, this.countdown - DT);
      if (this.countdown === 0) this.event('go');
      else if (Math.ceil(this.countdown) < before || this.countdown > 3 - DT * 1.5) this.event('count');
      return;
    }
    this.time += DT;
    this.cars.forEach((car, i) => {
      // After the finish, the computer takes the wheel for the cool down lap
      if (car.finishTime && !this.drivers[i]) this.drivers[i] = new Driver(car, 'Easy');
      car.update(this.drivers[i] ? this.drivers[i].keys() : keys[i]);
      if (car.hit > 3) this.event('hit', car, car.hit);
    });
    for (let i = 0; i < this.cars.length; i++) for (let j = i + 1; j < this.cars.length; j++) {
      const hit = carContact(this.cars[i], this.cars[j]);
      if (hit > 2) this.event('hit', this.cars[i], hit);
    }
    for (const momo of this.momos) {
      if (momo.back > this.time) continue;
      for (const car of this.cars) if (Math.hypot(car.x - momo.x, car.z - momo.z) < 2.3) {
        momo.back = this.time + MOMO_BACK;
        car.nitro = Math.min(1, car.nitro + 0.4);
        this.event('momo', car);
        break;
      }
    }
    if (this.mode === 'time' && Math.round(this.time / DT) % GHOST_STEP === 0) {
      const c = this.cars[0];
      this.path.push([+c.x.toFixed(2), +c.z.toFixed(2), +c.angle.toFixed(3)]);
    }
    for (const car of this.cars) if (car.finishedLap(this.time)) this.newLap(car);
    this.checkEnd();
  }

  newLap(car) {
    const lap = car.lapTimes[car.lapTimes.length - 1];
    if (this.mode === 'time') {
      if (!this.ghost || lap < this.ghost.time) {
        this.ghost = { time: lap, path: this.path };
        this.bestLap = lap;
      }
      this.path = [];
    }
    if (this.mode === 'demo') return;
    if (car.laps === this.laps) { car.finishTime = this.time; this.event('finish', car); }
    else if (car.laps < this.laps) this.event('lap', car, lap);
  }

  checkEnd() {
    if (this.over || !this.humans) return;
    const people = this.cars.slice(0, this.humans);
    const done = people.filter(c => c.finishTime);
    if (!done.length) return;
    const waited = this.time - Math.min(...done.map(c => c.finishTime));
    if (done.length === people.length ? waited > 2.5 : waited > 30) this.over = true;
  }

  // Finished cars by time, then the others by how far they got
  order() {
    return [...this.cars].sort((a, b) => {
      if (a.finishTime && b.finishTime) return a.finishTime - b.finishTime;
      if (a.finishTime || b.finishTime) return a.finishTime ? -1 : 1;
      return b.index - a.index;
    });
  }
  position(car) { return this.order().indexOf(car) + 1; }

  // Where the ghost is now, or null
  ghostNow() {
    if (this.mode !== 'time' || !this.ghost || this.countdown > 0) return null;
    const f = (this.time - this.cars[0].lapStart) / (DT * GHOST_STEP), i = Math.floor(f), p = this.ghost.path;
    if (i >= p.length - 1) return null;
    const a = p[i], b = p[i + 1], t = f - i;
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, angle: a[2] + angleDifference(b[2], a[2]) * t };
  }
}

if (typeof module !== 'undefined') Object.assign(globalThis, { Race });
