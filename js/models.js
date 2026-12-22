// Every 3D model in the game is built here by code. There are no model files.
// A model is a list of triangles. Each corner stores 14 numbers:
//   position (3), normal (3), colour (3) + paint flag, roughness, metal, glow, movement
// Paint flag 1 means "use the colour of this car". Glow below 1 only lights up at night.
class Builder {
  constructor() { this.data = []; }
  get array() { return new Float32Array(this.data); }

  corner(p, n, s) {
    this.data.push(...p, ...n, ...(s.color || [1, 1, 1]), s.paint ? 1 : 0, s.rough ?? 0.8, s.metal ?? 0, s.glow ?? 0, s.move ?? 0);
  }
  tri(a, b, c, s) {
    const n = V.norm(V.cross(V.sub(b, a), V.sub(c, a)));
    this.corner(a, n, s); this.corner(b, n, s); this.corner(c, n, s);
  }
  quad(a, b, c, d, s) { this.tri(a, b, c, s); this.tri(a, c, d, s); }

  // Box by centre and size. topScale below 1 makes it narrower at the top (a roof).
  box([x, y, z], [w, h, d], s, topScale = [1, 1]) {
    const c = (i, j, k) => {
      const t = j > 0 ? topScale : [1, 1];
      return [x + i * w / 2 * t[0], y + j * h / 2, z + k * d / 2 * t[1]];
    };
    this.quad(c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1), s);
    this.quad(c(1, -1, -1), c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1), s);
    this.quad(c(1, -1, 1), c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), s);
    this.quad(c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1), s);
    this.quad(c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1), c(-1, 1, -1), s);
    this.quad(c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1), s);
  }

  // A surface from a grid of points, with smooth normals taken from the neighbours
  surface(rows, cols, point, style, closed = false) {
    const g = [];
    for (let i = 0; i <= rows; i++) { g.push([]); for (let j = 0; j <= cols; j++) g[i].push(point(i / rows, j / cols)); }
    const normal = (i, j) => {
      const l = closed ? (j + cols - 1) % cols : Math.max(j - 1, 0), r = closed ? (j + 1) % cols : Math.min(j + 1, cols);
      return V.norm(V.cross(V.sub(g[i][r], g[i][l]), V.sub(g[Math.min(i + 1, rows)][j], g[Math.max(i - 1, 0)][j])));
    };
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const s = typeof style === 'function' ? style((i + 0.5) / rows, (j + 0.5) / cols) : style;
      for (const [a, b] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) this.corner(g[i + a][j + b], normal(i + a, j + b), s);
    }
  }

  // A smooth body stretched through several rounded rectangles, like the ribs of a boat.
  // Each rib is [x, half width, bottom, top].
  loft(ribs, style, power = 0.5) {
    const at = t => {
      const f = t * (ribs.length - 1), i = Math.min(Math.floor(f), ribs.length - 2), k = f - i;
      const p = [ribs[Math.max(i - 1, 0)], ribs[i], ribs[i + 1], ribs[Math.min(i + 2, ribs.length - 1)]];
      return [0, 1, 2, 3].map(q => {
        const [a, b, c, d] = p.map(r => r[q]);
        return 0.5 * (2 * b + (c - a) * k + (2 * a - 5 * b + 4 * c - d) * k * k + (3 * b - a - 3 * c + d) * k ** 3);
      });
    };
    const round = v => Math.sign(v) * Math.abs(v) ** power;
    const point = (t, u) => {
      const [x, w, lo, hi] = at(t), a = u * Math.PI * 2;
      return [x, (lo + hi) / 2 + (hi - lo) / 2 * round(Math.sin(a)), -w * round(Math.cos(a))];
    };
    this.surface(28, 28, point, style, true);
    for (const t of [0, 1]) for (let j = 0; j < 28; j++) {     // close both ends
      const [x, , lo, hi] = at(t);
      this.tri([x, (lo + hi) / 2, 0], point(t, j / 28), point(t, (j + 1) / 28), typeof style === 'function' ? style(t, j / 28) : style);
    }
  }

  // Tube or cone around the vertical axis
  cone([x, y, z], r1, r2, h, s, sides = 8) {
    const p = (r, yy, j) => [x + Math.cos(j / sides * Math.PI * 2) * r, yy, z + Math.sin(j / sides * Math.PI * 2) * r];
    this.surface(1, sides, (t, u) => p(t ? r2 : r1, y + h * t, u * sides), s, true);
    for (let j = 0; j < sides; j++) this.tri([x, y + h, 0 + z], p(r2, y + h, j), p(r2, y + h, j + 1), s);
  }
  ball([x, y, z], r, s, detail = 10, squash = 1) {
    this.surface(detail, detail, (t, u) => {
      const a = t * Math.PI, b = u * Math.PI * 2;
      return [x + Math.sin(a) * Math.cos(b) * r, y + Math.cos(a) * r * squash, z + Math.sin(a) * Math.sin(b) * r];
    }, s, true);
  }
}

const Models = {
  carBody() {
    const b = new Builder();
    const paint = { paint: true, rough: 0.22, metal: 0.35 }, dark = { color: [0.015, 0.015, 0.02], rough: 0.5 };
    const stripe = { color: [0.6, 0.6, 0.6], rough: 0.25 };
    b.loft([[-2.2, 0.76, 0.42, 0.82], [-2.0, 0.9, 0.3, 0.93], [-1.3, 0.96, 0.22, 0.95], [-0.4, 0.9, 0.2, 0.86], [0.5, 0.9, 0.2, 0.82],
      [1.3, 0.95, 0.22, 0.76], [1.95, 0.86, 0.26, 0.62], [2.25, 0.64, 0.3, 0.48]],
    (t, u) => t < 0.05 ? dark : u > 0.22 && u < 0.28 ? stripe : u > 0.56 && u < 0.94 ? dark : paint);
    const glass = { color: [0.01, 0.014, 0.02], rough: 0.04, metal: 0.1 };
    b.loft([[-1.75, 0.5, 0.78, 0.88], [-1.0, 0.68, 0.74, 1.17], [-0.3, 0.7, 0.72, 1.3], [0.35, 0.64, 0.7, 1.16], [1.15, 0.52, 0.66, 0.76]], glass, 0.6);
    b.loft([[-1.05, 0.5, 1.12, 1.2], [-0.7, 0.55, 1.15, 1.285], [-0.3, 0.55, 1.18, 1.325], [0.0, 0.52, 1.15, 1.28]],
      (t, u) => u > 0.22 && u < 0.28 ? stripe : paint, 0.6);
    for (const z of [-1, 1]) {
      for (const x of [-1.32, 1.36]) this.wheelTube(b, x, 0.4, z * 0.8, 0.44, 0.34, dark);      // wheel arches
      b.box([-1.98, 1.04, z * 0.6], [0.16, 0.26, 0.05], dark);
      b.box([-2.02, 1.18, z * 0.86], [0.42, 0.16, 0.03], paint);
      b.box([2.03, 0.58, z * 0.55], [0.2, 0.07, 0.34], { color: [1, 0.95, 0.85], glow: 0.9, rough: 0.1 });
      b.box([-2.19, 0.74, z * 0.5], [0.06, 0.09, 0.4], { color: [1, 0.03, 0.02], glow: 1.6, rough: 0.2 });
      b.box([0.42, 0.93, z * 0.93], [0.14, 0.1, 0.2], paint);                                    // mirrors
    }
    b.box([-2.02, 1.18, 0], [0.4, 0.05, 1.72], paint);
    b.box([2.1, 0.25, 0], [0.4, 0.05, 1.5], dark);
    b.box([-2.14, 0.45, 0], [0.16, 0.24, 1.2], dark);
    b.box([2.12, 0.4, 0], [0.24, 0.13, 0.7], dark);
    return b.array;
  },
  wheelTube(b, x, y, z, r, w, s) {
    b.surface(1, 18, (t, u) => [x + Math.cos(u * 6.2832) * r, y + Math.sin(u * 6.2832) * r, z + (t - 0.5) * w], s, true);
    for (const side of [-1, 1]) for (let j = 0; j < 18; j++) {
      const p = k => [x + Math.cos(k / 18 * 6.2832) * r, y + Math.sin(k / 18 * 6.2832) * r, z + side * w / 2];
      b.tri([x, y, z + side * w / 2], p(j), p(j + 1), s);
    }
  },
  wheel() {
    const b = new Builder(), rim = { color: [0.75, 0.75, 0.78], metal: 0.9, rough: 0.25 };
    this.wheelTube(b, 0, 0, 0, 0.36, 0.28, { color: [0.02, 0.02, 0.022], rough: 0.9 });
    this.wheelTube(b, 0, 0, 0, 0.25, 0.29, { color: [0.12, 0.12, 0.13], metal: 0.8, rough: 0.45 });
    for (const side of [-1, 1]) for (let i = 0; i < 5; i++) {
      const a = i / 5 * 6.2832, c = Math.cos(a), s = Math.sin(a), z = side * 0.15;
      const p = (r, w) => [c * r - s * w, s * r + c * w, z];
      b.quad(p(0, -0.05), p(0.26, -0.04), p(0.26, 0.04), p(0, 0.05), rim);
    }
    return b.array;
  },
  pine() {
    const b = new Builder();
    b.cone([0, 0, 0], 0.28, 0.16, 2, { color: [0.16, 0.09, 0.05], rough: 0.95 }, 6);
    for (let i = 0; i < 5; i++) {
      const k = i / 5, g = 0.8 + k * 0.5;
      b.cone([0, 1.4 + i * 1.35, 0], 2.3 * (1 - k * 0.8), 0.1, 2.3, { color: [0.035 * g, 0.12 * g, 0.045 * g], rough: 0.95, move: 0.02 + k * 0.05 }, 9);
    }
    return b.array;
  },
  rhododendron() {        // laligurans, the national flower of Nepal
    const b = new Builder(), r = makeRandom(5);
    b.cone([0, 0, 0], 0.22, 0.14, 1.9, { color: [0.2, 0.12, 0.08], rough: 0.95 }, 6);
    const blobs = [[0, 2.7, 0, 1.35], [0.9, 2.3, 0.3, 0.95], [-0.8, 2.4, -0.4, 1], [0.1, 2.3, -1, 0.9], [-0.2, 2.3, 0.95, 0.9]];
    for (const [x, y, z, s] of blobs) {
      b.ball([x, y, z], s, { color: [0.05, 0.13, 0.04], rough: 0.9, move: 0.04 }, 8, 0.85);
      for (let i = 0; i < 11; i++) {
        const a = r() * 6.2832, e = r() * 1.5, d = [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)];
        b.ball([x + d[0] * s, y + d[1] * s * 0.85, z + d[2] * s], 0.2, { color: [0.75, 0.03, 0.07], rough: 0.6, move: 0.04 }, 4);
      }
    }
    return b.array;
  },
  temple() {              // a pagoda with three roofs
    const b = new Builder(), brick = { color: [0.3, 0.1, 0.06], rough: 0.9 }, stone = { color: [0.38, 0.35, 0.31], rough: 0.95 };
    const roof = { color: [0.2, 0.075, 0.045], rough: 0.8 }, gold = { color: [0.95, 0.62, 0.18], metal: 1, rough: 0.25 };
    const wood = { color: [0.09, 0.045, 0.025], rough: 0.8 }, light = { color: [1, 0.55, 0.18], glow: 0.5 };
    [13, 11, 9].forEach((w, i) => b.box([0, 0.4 + i * 0.8 - 0.8, 0], [w, 1.6, w], stone));
    let y = 2;
    for (const [w, h, r] of [[5.6, 3, 10.5], [4, 2, 7.6], [2.5, 1.6, 5]]) {
      b.box([0, y + h / 2, 0], [w, h, w], brick);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        b.box([dx * w / 2, y + h * 0.42, dz * w / 2], [dx ? 0.16 : w * 0.34, h * 0.7, dz ? 0.16 : w * 0.34], wood);
        b.box([dx * (w / 2 + 0.06), y + h * 0.42, dz * (w / 2 + 0.06)], [dx ? 0.12 : w * 0.22, h * 0.52, dz ? 0.12 : w * 0.22], light);
      }
      y += h;
      b.box([0, y + 0.02, 0], [r, 0.22, r], gold);
      b.box([0, y + 0.95, 0], [r, 1.7, r], roof, [0.36, 0.36]);
      y += 1.5;
    }
    b.cone([0, y + 0.2, 0], 0.55, 0.12, 1.3, gold); b.ball([0, y + 1.7, 0], 0.26, gold);
    return b.array;
  },
  house() {
    const b = new Builder(), wall = { paint: true, rough: 0.9 };
    b.box([0, 2, 0], [7, 5, 5], wall);
    b.box([0, 5.4, 0], [8.2, 1.9, 6.2], { color: [0.26, 0.09, 0.06], rough: 0.85 }, [0.75, 0.1]);
    for (const x of [-2, 0, 2]) for (const z of [-1, 1]) for (const y of [1.6, 3.5]) {
      b.box([x, y, z * 2.5], [1.1, 1.2, 0.14], { color: [0.09, 0.05, 0.03] });
      b.box([x, y, z * 2.54], [0.8, 0.9, 0.12], { color: [1, 0.6, 0.25], glow: 0.35, rough: 0.2 });
    }
    return b.array;
  },
  lamp() {
    const b = new Builder(), steel = { color: [0.25, 0.27, 0.3], metal: 0.7, rough: 0.45 };
    b.cone([0, -1, 0], 0.13, 0.08, 8, steel);
    b.box([0, 7, -1.2], [0.1, 0.1, 2.5], steel);
    b.box([0, 6.92, -2.3], [0.35, 0.14, 0.9], steel);
    b.box([0, 6.83, -2.3], [0.27, 0.06, 0.76], { color: [1, 0.68, 0.32], glow: 0.99 });
    return b.array;
  },
  stand() {
    const b = new Builder();
    for (let i = 0; i < 6; i++) b.box([0, i * 0.4 - 0.4, 1.1 * i], [30, 1.4 + i * 0.8, 1.1], { color: [0.36, 0.38, 0.42], rough: 0.9 });
    b.box([0, 7.2, 3.4], [31, 0.2, 9], { color: [0.55, 0.06, 0.06], rough: 0.5 });
    for (const x of [-14.5, 0, 14.5]) b.box([x, 3, 6.6], [0.3, 9, 0.3], { color: [0.5, 0.5, 0.55], metal: 0.6, rough: 0.4 });
    return b.array;
  },
  person() {              // move below 0 means "jump up and down"
    const b = new Builder();
    b.box([0, 0.45, 0], [0.42, 0.75, 0.3], { paint: true, rough: 0.9, move: -1 }, [0.8, 0.8]);
    b.ball([0, 1.02, 0], 0.17, { color: [0.42, 0.24, 0.14], rough: 0.8, move: -1 }, 5);
    return b.array;
  },
  gate() {                // the start and finish line
    const b = new Builder(), steel = { color: [0.12, 0.13, 0.16], metal: 0.6, rough: 0.4 };
    for (const z of [-9.6, 9.6]) b.box([0, 3.2, z], [0.7, 8.6, 0.7], steel);
    b.box([0, 7.2, 0], [0.7, 1.9, 20], steel);
    for (let i = 0; i < 32; i++) for (let j = 0; j < 3; j++) for (const s of [-1, 1]) {
      const v = (i + j) % 2 ? 0.9 : 0.02;
      b.box([s * 0.37, 6.6 + j * 0.6, -9.3 + i * 0.6], [0.04, 0.6, 0.6], { color: [v, v, v], rough: 0.6, glow: v > 0.5 ? 0.06 : 0 });
    }
    return b.array;
  },
  momo() {                // a steamed dumpling with pleats that meet at the top
    const b = new Builder();
    b.surface(14, 36, (t, u) => {
      const a = t * Math.PI, turn = u * 6.2832 + (1 - t) * 1.4;
      const pleat = 1 + 0.1 * Math.cos(u * 6.2832 * 12) * Math.max(0, Math.sin(a)) * (1 - t);
      const r = Math.sin(a) * pleat * (t < 0.15 ? 0.7 : 1);
      return [Math.cos(turn) * r * 0.8, Math.cos(a) * 0.55 + (t < 0.12 ? 0.12 : 0), Math.sin(turn) * r * 0.8];
    }, { color: [1, 0.86, 0.62], rough: 0.35, glow: 0.12 }, true);
    return b.array;
  },
  ring() {                // glowing ring under a momo
    const b = new Builder();
    b.surface(24, 6, (t, u) => {
      const a = t * 6.2832, c = u * 6.2832, r = 1.25 + Math.cos(c) * 0.05;
      return [Math.cos(a) * r, Math.sin(c) * 0.05, Math.sin(a) * r];
    }, { color: [0.15, 0.7, 1], glow: 1.8 }, true);
    return b.array;
  },
};

// Puts all the scenery around a track. Returns { model name: list of placements }.
function buildScenery(track) {
  const random = makeRandom(track.count * 7 + 3);
  const items = { pine: [], rhododendron: [], temple: [], house: [], lamp: [], stand: [], person: [], gate: [] };
  const lamps = [], walls = new Builder(), flags = new Builder();
  const ground = (x, z) => landHeight(x, z);
  const taken = [];
  const free = (x, z, r) => track.distanceTo(x, z) > WALL + r && taken.every(t => Math.hypot(t[0] - x, t[1] - z) > t[2] + r);
  const put = (name, x, z, turn, scale = 1, tint = [1, 1, 1, 1], down = 0) =>
    items[name].push({ matrix: M.place([x, ground(x, z) - down, z], turn, scale), tint });

  // Finish gate
  const start = track.place(0);
  put('gate', start.x, start.z, start.angle);

  // Grandstand with a jumping crowd, on the side that has more room
  for (const side of [1, -1]) {
    const p = track.place(12, side * (WALL + 3)), back = track.place(12, side * (WALL + 9));
    const angle = p.angle + (side > 0 ? 0 : Math.PI);
    const c = Math.cos(angle), s = Math.sin(angle);
    const corners = [[-15, 0], [15, 0], [-15, 8], [15, 8], [0, 4]].map(([u, v]) => [p.x + c * u - s * v, p.z + s * u + c * v]);
    if (!corners.every(([x, z]) => track.distanceTo(x, z) > WALL + 0.8)) continue;
    taken.push([back.x, back.z, 17]);
    put('stand', p.x, p.z, angle);
    const y0 = ground(p.x, p.z);
    for (let row = 0; row < 6; row++) for (let i = 0; i < 38; i++) {
      if (random() < 0.2) continue;
      const u = -14 + i * 0.76, v = row * 1.1, h = 0.3 + row * 0.8;
      items.person.push({ matrix: M.place([p.x + c * u - s * v, y0 + h, p.z + s * u + c * v], angle), tint: [random() * 0.8 + 0.05, random() * 0.6 + 0.05, random() * 0.8 + 0.05, 1] });
    }
    break;
  }

  // Red and white barriers on both sides
  for (const side of [-1, 1]) for (let i = 0; i < track.count; i++) {
    const a = track.place(i, side * WALL), b = track.place(i + 1, side * WALL);
    if (Math.min(track.distanceTo(a.x, a.z), track.distanceTo(b.x, b.z)) < WALL - 0.4) continue;
    const s = { color: i % 4 < 2 ? [0.75, 0.05, 0.04] : [0.85, 0.85, 0.85], rough: 0.45 };
    const q = track.place(i, side * (WALL + 0.35)), r = track.place(i + 1, side * (WALL + 0.35));
    const p = (o, h) => [o.x, ground(o.x, o.z) + h, o.z];
    walls.quad(p(a, -0.3), p(b, -0.3), p(b, 0.75), p(a, 0.75), s);
    walls.quad(p(a, 0.75), p(b, 0.75), p(r, 0.75), p(q, 0.75), s);
    walls.quad(p(q, -0.3), p(r, -0.3), p(r, 0.75), p(q, 0.75), s);
  }

  // Street lamps on alternating sides
  for (let i = 8, k = 0; i < track.count - 6; i += 17, k++) {
    const side = k % 2 ? 1 : -1, p = track.place(i, side * (WALL + 1));
    if (track.distanceTo(p.x, p.z) < WALL + 0.6) continue;
    put('lamp', p.x, p.z, p.angle + (side > 0 ? 0 : Math.PI));
    const l = track.place(i, side * (WALL - 1.3));
    lamps.push([l.x, l.z]);
  }

  // Prayer flags across the road: blue, white, red, green, yellow
  const colors = [[0.02, 0.12, 0.6], [0.85, 0.85, 0.85], [0.7, 0.03, 0.03], [0.03, 0.4, 0.1], [0.9, 0.62, 0.03]];
  for (let k = 1; k < 6; k++) {
    const i = Math.round(track.count * k / 6), a = track.place(i, -WALL - 0.8), b = track.place(i, WALL + 0.8);
    if (Math.min(track.distanceTo(a.x, a.z), track.distanceTo(b.x, b.z)) < WALL + 0.3) continue;
    const pole = { color: [0.3, 0.2, 0.12], rough: 0.9 }, top = [];
    for (const p of [a, b]) { flags.cone([p.x, ground(p.x, p.z) - 0.5, p.z], 0.12, 0.08, 8.3, pole, 6); top.push([p.x, ground(p.x, p.z) + 7.6, p.z]); }
    for (let row = 0; row < 2; row++) for (let f = 0; f < 26; f++) {
      const at = t => { const p = V.mix(top[0], top[1], t); p[1] -= row * 0.95 + 4 * 0.9 * t * (1 - t); return p; };
      const p = at(f / 26), q = at((f + 0.85) / 26), low = v => [v[0], v[1] - 0.62, v[2]];
      const s = { color: colors[f % 5], rough: 0.85 }, m = { ...s, move: 0.3 };
      const n = V.norm(V.cross(V.sub(q, p), [0, 1, 0]));
      for (const [v, st] of [[p, s], [q, s], [low(q), m], [p, s], [low(q), m], [low(p), m]]) flags.corner(v, n, st);
    }
  }

  // Temples, houses and trees wherever there is room
  for (let t = 0, n = 0; t < 400 && n < 2; t++) {
    const x = (random() - 0.5) * 320, z = (random() - 0.5) * 190;
    if (!free(x, z, 8) || track.distanceTo(x, z) > 40) continue;
    put('temple', x, z, random() * 6.28, 1, [1, 1, 1, 1], 0.3); taken.push([x, z, 9]); n++;
  }
  for (let t = 0, n = 0; t < 500 && n < 16; t++) {
    const x = (random() - 0.5) * 420, z = (random() - 0.5) * 280;
    if (!free(x, z, 6)) continue;
    const w = [[0.62, 0.5, 0.36], [0.45, 0.17, 0.1], [0.7, 0.66, 0.58], [0.3, 0.42, 0.5]][n % 4];
    put('house', x, z, random() * 6.28, 0.9 + random() * 0.3, [...w, 1]); taken.push([x, z, 5]); n++;
  }
  for (let t = 0; t < 1500 && items.pine.length < 330; t++) {
    const x = (random() - 0.5) * 460, z = (random() - 0.5) * 320;
    if (!free(x, z, 3)) continue;
    const s = 0.75 + random() * 0.8, k = 0.8 + random() * 0.5;
    put(random() < 0.24 ? 'rhododendron' : 'pine', x, z, random() * 6.28, [s, s * (0.9 + random() * 0.3), s], [k, k, k, 1], 0.2);
  }
  return { items, lamps, walls: walls.array, flags: flags.array };
}

if (typeof module !== 'undefined') Object.assign(globalThis, { Builder, Models, buildScenery });
