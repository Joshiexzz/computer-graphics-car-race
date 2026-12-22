// Tracks: a smooth centre line, the shape of the land, and rules for good tracks.
// Points are in the pixel units of the original 2D game (1162 x 678 window).
// The first two shapes were traced from the original track pictures.
const BUILT_IN_TRACKS = [
  { name: 'Grand Prix', points: [[415,560],[495,560],[575,562],[655,563],[735,562],[814,559],[894,550],[966,518],[1028,467],[1081,409],[1034,360],[957,361],[947,283],[965,206],[1013,143],[1005,80],[927,71],[854,97],[824,170],[821,250],[812,329],[759,384],[681,380],[632,320],[626,240],[624,160],[583,99],[508,120],[439,160],[409,233],[399,311],[328,315],[287,249],[277,170],[232,108],[155,115],[117,182],[125,261],[161,332],[176,408],[129,472],[147,543],[223,558],[303,562],[383,560]] },
  { name: 'Long Circuit', points: [[169,619],[249,619],[329,619],[409,619],[489,619],[569,619],[649,619],[729,619],[809,619],[889,619],[969,621],[1048,615],[1058,546],[984,528],[904,530],[824,530],[744,533],[664,525],[604,474],[547,417],[490,361],[434,304],[411,230],[452,164],[528,153],[592,199],[647,257],[701,315],[754,375],[829,395],[909,394],[989,395],[1067,381],[1116,321],[1107,243],[1054,184],[996,128],[940,72],[867,49],[787,55],[707,56],[627,57],[547,57],[467,57],[387,57],[307,57],[228,65],[162,108],[104,164],[59,228],[47,307],[49,387],[48,466],[50,546],[100,606]] },
  { name: 'Practice Loop', points: [[560,560],[760,565],[960,540],[1060,420],[1030,250],[900,130],[730,140],[640,260],[520,300],[400,220],[260,120],[120,190],[100,370],[180,520],[360,560]] },
];

const PIXEL = 0.32;                 // one pixel of the 2D game is 0.32 metres here
const PAGE = { width: 1162, height: 678 };
const REGION = { width: 480, depth: 330 };   // ground area covered by the track map, in metres
const ROAD = 6.5;                   // metres from the middle to the edge of the road
const WALL = 9;                     // metres from the middle to the barrier
const STEP = 2;                     // metres between two centre line points

// Smooth closed curve through every point (Catmull-Rom spline)
function catmullRom(points, steps = 24) {
  const curve = [], n = points.length;
  for (let i = 0; i < n; i++) {
    const p = [points[(i + n - 1) % n], points[i], points[(i + 1) % n], points[(i + 2) % n]];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      curve.push([0, 1].map(k => {
        const [a, b, c, d] = p.map(q => q[k]);
        return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
      }));
    }
  }
  return curve;
}

// Points along a closed curve that are all the same distance apart
function evenPoints(curve, step) {
  const n = curve.length;
  const lengths = curve.map((p, i) => Math.hypot(curve[(i + 1) % n][0] - p[0], curve[(i + 1) % n][1] - p[1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const count = Math.max(8, Math.round(total / step)), out = [];
  let i = 0, walked = 0;
  for (let k = 0; k < count; k++) {
    const target = total * k / count;
    while (i < n - 1 && walked + lengths[i] < target) walked += lengths[i++];
    const t = lengths[i] ? (target - walked) / lengths[i] : 0, a = curve[i], b = curve[(i + 1) % n];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

// Height of the land: gentle waves near the track, mountains far away
function landHeight(x, z) {
  const near = 3.2 * Math.sin(x * 0.021 + 1) * Math.cos(z * 0.026) + 1.6 * Math.sin((x + z) * 0.034);
  const far = Math.max(0, Math.hypot(x * 0.8, z) - 215);
  if (!far) return near;
  let ridge = 0, size = 1, f = 0.0042;
  for (let i = 0; i < 5; i++) {
    const a = Math.sin(x * f + i * 1.7 + 1.3 * Math.sin(z * f * 0.7)), b = Math.cos(z * f * 1.1 + i * 2.3 + Math.sin(x * f * 0.8));
    ridge += (1 - Math.abs(a * 0.6 + b * 0.4)) * size;
    size *= 0.5; f *= 2.1;
  }
  return near + Math.min(1, far / 750) ** 1.25 * ridge * ridge * 78;
}

function landNormal(x, z, e = 0.8) {
  return V.norm([landHeight(x - e, z) - landHeight(x + e, z), 2 * e, landHeight(x, z - e) - landHeight(x, z + e)]);
}

class Track {
  constructor({ name, points }) {
    this.name = name;
    this.points = points;
    const metres = points.map(([x, y]) => [(x - PAGE.width / 2) * PIXEL, (y - PAGE.height / 2) * PIXEL]);
    let line = evenPoints(catmullRom(metres), STEP);
    // Average neighbours a few times: takes the sharpest edge off corners
    for (let k = 0; k < 4; k++) {
      const n = line.length;
      line = line.map((p, i) => [0, 1].map(c => (line[(i + n - 1) % n][c] + 2 * p[c] + line[(i + 1) % n][c]) / 4));
    }
    this.line = evenPoints(line, STEP);
    this.count = this.line.length;
    this.length = this.count * STEP;
    this.angles = this.line.map((_, i) => {
      const a = this.point(i - 1), b = this.point(i + 1);
      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    });
    // Curvature: how much the road turns per metre. 1 / curvature is the corner radius.
    this.curve = this.line.map((_, i) => angleDifference(this.angle(i + 2), this.angle(i - 2)) / (4 * STEP));
  }

  wrap(i) { return ((i % this.count) + this.count) % this.count; }
  point(i) { return this.line[this.wrap(i)]; }
  angle(i) { return this.angles[this.wrap(i)]; }

  // Nearest centre line point, looking only around the last known one, so a car
  // can't jump to another part of the road and win a lap by cutting across.
  nearest(x, z, near, reach = 8) {
    let best = near, bestD = Infinity;
    for (let i = near - reach; i <= near + reach; i++) {
      const p = this.point(i), d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // Distance to the side of the centre line. Positive is right. Also gives the side direction.
  side(x, z, i) {
    const p = this.point(i), a = this.angle(i), rx = -Math.sin(a), rz = Math.cos(a);
    return { offset: (x - p[0]) * rx + (z - p[1]) * rz, rx, rz };
  }

  // A place on the track: index along it, metres to the side
  place(i, side = 0) {
    const p = this.point(i), a = this.angle(i);
    return { x: p[0] - Math.sin(a) * side, z: p[1] + Math.cos(a) * side, angle: a };
  }

  distanceTo(x, z) {
    let best = Infinity;
    for (const p of this.line) best = Math.min(best, (p[0] - x) ** 2 + (p[1] - z) ** 2);
    return Math.sqrt(best);
  }
}

// Returns a message if a drawn track would not work, or an empty text if it's fine
function trackProblem(points) {
  if (points.length < 4) return 'Add at least 4 points.';
  const track = new Track({ name: '', points });
  if (track.length < 250) return 'The track is too short. Make it bigger.';
  if (track.length > 3000) return 'The track is too long. Make it smaller.';
  const maxX = PAGE.width / 2 * PIXEL, maxZ = PAGE.height / 2 * PIXEL;
  if (track.line.some(([x, z]) => Math.abs(x) > maxX || Math.abs(z) > maxZ)) return 'The road leaves the page.';
  if (track.curve.some(c => Math.abs(c) > 1 / 6)) return 'A corner is too sharp. Spread its points out.';
  const n = track.count;
  for (let i = 0; i < n; i++) for (let j = i + 18; j < n; j++) {
    if (n - (j - i) < 18) continue;
    const a = track.line[i], b = track.line[j];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < WALL * 2 - 1) return 'Two parts of the road are too close or cross.';
  }
  return '';
}

// Tracks can be shared inside a link, so check everything that comes from outside
function cleanTrack(data) {
  if (!data || !Array.isArray(data.points) || data.points.length > 80) return null;
  const points = data.points.map(p => Array.isArray(p) ? [Math.round(p[0]), Math.round(p[1])] : [NaN, NaN]);
  if (points.some(p => !p.every(Number.isFinite)) || trackProblem(points)) return null;
  return { name: String(data.name || 'Shared track').slice(0, 24), points };
}

if (typeof module !== 'undefined') {
  Object.assign(globalThis, { BUILT_IN_TRACKS, Track, trackProblem, cleanTrack, ROAD, WALL, STEP, REGION, PIXEL, PAGE, landHeight, landNormal, catmullRom, evenPoints });
}
