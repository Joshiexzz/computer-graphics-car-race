// The cars: movement, drifting, nitro, walls, lap counting and the computer driver.
const CAR = {
  topSpeed: 46,         // metres per second (about 165 km/h)
  power: 17,            // acceleration in m/s2
  brake: 34,
  reverse: 10,
  turn: 2.3,            // turning speed in radians per second
  grip: 8,              // how quickly sideways sliding stops
  driftGrip: 1.9,
  nitroPower: 20,
  nitroSpeed: 60,
};
const DT = 1 / 120;     // the physics always moves in steps of the same size

const CAR_COLORS = [
  { name: 'Red car', color: [0.72, 0.03, 0.03], css: '#ff5548' },
  { name: 'Green car', color: [0.03, 0.5, 0.12], css: '#4be06f' },
  { name: 'Blue car', color: [0.03, 0.16, 0.75], css: '#5b9bff' },
  { name: 'Gold car', color: [0.9, 0.5, 0.04], css: '#ffc23d' },
];

class Car {
  constructor(track, slot, look = CAR_COLORS[slot]) {
    this.track = track;
    this.slot = slot;
    this.name = look.name;
    this.color = look.color;
    this.css = look.css;
    this.skill = 1;
    this.reset();
  }

  // Cars line up two by two behind the finish line
  reset() {
    const back = -4 - Math.floor(this.slot / 2) * 4;
    const start = this.track.place(back, this.slot % 2 ? 2.6 : -2.6);
    Object.assign(this, {
      x: start.x, z: start.z, angle: start.angle, vx: 0, vz: 0,
      steer: 0, wheelSpin: 0, nitro: 0.5, boosting: false, drifting: false, slide: 0,
      index: back, bestIndex: back, laps: 0, lapTimes: [], lapStart: 0, finishTime: 0,
      hit: 0, onGrass: false, stuck: 0,
    });
    this.previous = { x: this.x, z: this.z, angle: this.angle };
  }

  get forward() { return [Math.cos(this.angle), Math.sin(this.angle)]; }
  get speed() { const f = this.forward; return this.vx * f[0] + this.vz * f[1]; }

  // keys: { gas, brake, steer (-1 left to 1 right), drift, nitro }
  update(keys) {
    this.previous = { x: this.x, z: this.z, angle: this.angle };
    this.hit = 0;

    // Split the velocity into forward and sideways parts
    let [fx, fz] = this.forward;
    let along = this.vx * fx + this.vz * fz;
    let side = -this.vx * fz + this.vz * fx;

    // Engine, brakes and nitro
    this.boosting = Boolean(keys.nitro && this.nitro > 0 && along > 5);
    const top = (this.boosting ? CAR.nitroSpeed : CAR.topSpeed) * this.skill * (this.onGrass ? 0.55 : 1);
    if (this.boosting) {
      this.nitro = Math.max(0, this.nitro - DT * 0.38);
      along += CAR.nitroPower * DT;
    }
    if (keys.gas) along += CAR.power * Math.max(0, 1 - Math.max(along, 0) / top) * 1.6 * DT;
    if (keys.brake) along = Math.max(along - (along > 0 ? CAR.brake : CAR.reverse) * DT, -12);
    if (along > top) along -= (along - top) * 1.8 * DT;
    along -= along * (keys.gas || keys.brake ? 0.02 : 0.5) * DT;

    // Steering: the wheels take a moment to turn, and fast cars turn wider
    this.steer += clamp(keys.steer - this.steer, -7 * DT, 7 * DT);
    this.drifting = Boolean(keys.drift && along > 9);
    let rate = this.steer * CAR.turn * clamp(along / 9, -1, 1) * (1 - 0.42 * clamp(Math.abs(along) / CAR.topSpeed, 0, 1));
    if (this.drifting) rate *= 1.4;
    this.angle += rate * DT;

    // After the turn, part of the old speed points sideways. Grip removes it, drifting keeps it.
    const vx = fx * along - fz * side, vz = fz * along + fx * side;
    [fx, fz] = this.forward;
    along = vx * fx + vz * fz;
    side = -vx * fz + vz * fx;
    const kept = Math.exp(-(this.drifting ? CAR.driftGrip : CAR.grip) * DT);
    const speedBefore = Math.hypot(along, side);
    side *= kept;
    const lost = speedBefore - Math.hypot(along, side);
    along += Math.sign(along) * lost * 0.75;        // tyres push most of it forward again
    this.slide = Math.abs(side);
    if (this.drifting && this.slide > 3) this.nitro = Math.min(1, this.nitro + DT * 0.03 * Math.min(this.slide, 10));

    this.vx = fx * along - fz * side;
    this.vz = fz * along + fx * side;
    this.x += this.vx * DT;
    this.z += this.vz * DT;
    this.wheelSpin += along * DT / 0.36;
    this.followTrack();
  }

  // Walls and progress along the centre line
  followTrack() {
    this.index = this.track.nearest(this.x, this.z, this.index);
    this.bestIndex = Math.max(this.bestIndex, this.index);
    const { offset, rx, rz } = this.track.side(this.x, this.z, this.index);
    this.onGrass = Math.abs(offset) > ROAD + 0.8;
    const limit = WALL - 1.1;
    if (Math.abs(offset) > limit) {
      const s = Math.sign(offset), into = (this.vx * rx + this.vz * rz) * s;
      this.x -= rx * (offset - s * limit);
      this.z -= rz * (offset - s * limit);
      if (into > 0) {               // cancel the speed into the wall and bounce back a little
        this.vx -= rx * s * into * 1.35;
        this.vz -= rz * s * into * 1.35;
        this.vx *= 0.985; this.vz *= 0.985;
        this.hit = into;
        // Turn the nose along the wall so the car doesn't get stuck
        const along = this.track.angle(this.index), d = angleDifference(along, this.angle);
        if (Math.abs(d) < 1.6) this.angle += d * 0.04;
      }
    }
  }

  // A lap counts only after passing every point of the track. Reversing over the line gains nothing.
  finishedLap(time) {
    if (this.bestIndex < (this.laps + 1) * this.track.count) return false;
    this.laps++;
    this.lapTimes.push(time - this.lapStart);
    this.lapStart = time;
    return true;
  }

  wrongWay() {
    return this.speed > 4 && Math.abs(angleDifference(this.track.angle(this.index), this.angle)) > 2;
  }

  putBack() {
    const p = this.track.place(this.index);
    Object.assign(this, { x: p.x, z: p.z, angle: p.angle, vx: 0, vz: 0, stuck: 0 });
    this.previous = { x: p.x, z: p.z, angle: p.angle };
  }
}

// The computer driver. It uses the same controls and the same physics as a player.
class Driver {
  constructor(car, level) {
    this.car = car;
    car.skill = { Easy: 0.74, Medium: 0.87, Hard: 1 }[level] * (1 - 0.025 * (car.slot % 3));
    this.lane = [-1.8, 1.8, 0, -0.8][car.slot % 4];
    this.plan = Driver.speedPlan(car.track);
  }

  // The fastest safe speed at every point. Corners set a limit, and walking backwards
  // along the track makes the car brake before the corner instead of inside it.
  static speedPlan(track) {
    const n = track.count;
    const plan = track.curve.map((_, i) => {
      let c = 0;
      for (let k = -2; k <= 2; k++) c = Math.max(c, Math.abs(track.curve[track.wrap(i + k)]));
      return Math.min(CAR.nitroSpeed, 1.45 / Math.max(c, 0.001));
    });
    for (let i = 2 * n; i > 0; i--) {
      const a = i % n, b = (i - 1) % n;
      plan[b] = Math.min(plan[b], Math.sqrt(plan[a] ** 2 + 2 * 20 * STEP));
    }
    return plan;
  }

  keys() {
    const car = this.car, track = car.track, v = car.speed;
    const ahead = Math.round((6 + Math.max(v, 0) * 0.32) / STEP);
    const target = track.place(car.index + ahead, this.lane);
    const turn = angleDifference(Math.atan2(target.z - car.z, target.x - car.x), car.angle);
    const wanted = this.plan[track.wrap(car.index + 2)] * Math.min(1, car.skill + 0.05);
    let straight = true;
    for (let k = 0; k < 28; k += 4) if (this.plan[track.wrap(car.index + k)] < 40) straight = false;

    car.stuck = v < 2 ? car.stuck + 1 : 0;
    if (car.stuck > 240) car.putBack();
    return {
      gas: v < wanted, brake: v > wanted + 3, steer: clamp(turn * 3, -1, 1),
      drift: false, nitro: straight && car.nitro > 0.2 && Math.abs(turn) < 0.15,
    };
  }
}

// Each car is two circles, front and back. Touching circles push each other away.
function carContact(a, b) {
  let hit = 0;
  for (const i of [1.1, -1.1]) for (const j of [1.1, -1.1]) {
    const fa = a.forward, fb = b.forward;
    const dx = a.x + fa[0] * i - b.x - fb[0] * j, dz = a.z + fa[1] * i - b.z - fb[1] * j;
    const d = Math.hypot(dx, dz) || 0.001, overlap = 2.1 - d;
    if (overlap <= 0) continue;
    const nx = dx / d, nz = dz / d;
    a.x += nx * overlap / 2; a.z += nz * overlap / 2;
    b.x -= nx * overlap / 2; b.z -= nz * overlap / 2;
    const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    if (closing < 0) {
      a.vx -= nx * closing * 0.6; a.vz -= nz * closing * 0.6;
      b.vx += nx * closing * 0.6; b.vz += nz * closing * 0.6;
      hit = Math.max(hit, -closing);
    }
  }
  return hit;
}

if (typeof module !== 'undefined') Object.assign(globalThis, { CAR, DT, CAR_COLORS, Car, Driver, carContact });
