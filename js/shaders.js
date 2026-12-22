// The programs that run on the graphics card, written in GLSL.
// A vertex shader places each corner of a triangle on the screen.
// A fragment shader picks the colour of each pixel.
const COMMON = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
uniform mat4 uViewProj, uShadowMatrix, uPrevViewProj;
uniform vec3 uCamera, uSunDir, uSunColor, uZenith, uHorizon;
uniform float uTime, uNight, uWet;
uniform int uStage;                  // which step of "how it is drawn" to stop at
uniform vec2 uRegion;
uniform sampler2D uMap;              // R distance to the road, G kerb pattern, B height, A lamp light
uniform sampler2DShadow uShadow;
uniform float uShadowSize;
uniform vec4 uHeadPos[4];
uniform vec3 uHeadDir[4];
const float PI = 3.14159265;

float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.; a *= .5; } return s; }
vec4 trackMap(vec2 p) {
  vec2 uv = p / uRegion + .5;
  if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) return vec4(60., 0., 0., 0.);
  return textureLod(uMap, uv, 0.);
}
`;

const LIGHTING = `
// Colour of the sky in any direction. Also used for reflections and fog.
vec3 sky(vec3 d) {
  float up = max(d.y, 0.), s = max(dot(d, uSunDir), 0.);
  vec3 c = mix(uHorizon, uZenith, pow(up, .5));
  return c + uSunColor * (.07 * pow(s, 6.) + .12 * pow(s, 48.));
}
vec3 fog(vec3 color, vec3 p) {
  vec3 v = p - uCamera; float d = length(v);
  float amount = 1. - exp(-pow(d * mix(.0008, .0038, uWet), 1.3));
  return mix(color, sky(normalize(vec3(v.x, max(v.y, 0.) * .5, v.z))), amount * .93);
}
// Shadow map test: is something closer to the sun than this point? Nine soft samples.
float shadowAt(vec3 p, vec3 n) {
  if (uStage < 4) return 1.;
  vec4 q = uShadowMatrix * vec4(p + n * .09, 1.);
  vec3 s = q.xyz * .5 + .5;
  if (s.x < 0. || s.y < 0. || s.x > 1. || s.y > 1. || s.z > 1.) return 1.;
  float sum = 0.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    sum += textureLod(uShadow, vec3(s.xy + vec2(x, y) * 1.1 / uShadowSize, s.z - .0007), 0.);
  vec2 e = abs(s.xy - .5) * 2.;
  return mix(sum / 9., 1., smoothstep(.85, 1., max(e.x, e.y)));
}
// How much light a surface sends to the eye (Cook-Torrance with the GGX curve)
vec3 lightFrom(vec3 l, vec3 power, vec3 n, vec3 v, vec3 color, float rough, float metal) {
  float nl = max(dot(n, l), 0.);
  vec3 diffuse = color * (1. - metal) / PI;
  if (uStage < 5) return diffuse * power * nl;
  vec3 h = normalize(l + v);
  float nv = max(dot(n, v), .001), nh = max(dot(n, h), 0.), vh = max(dot(v, h), 0.);
  float a = max(rough * rough, .003), a2 = a * a, k = nh * nh * (a2 - 1.) + 1.;
  float D = a2 / (PI * k * k), g = (rough + 1.) * (rough + 1.) / 8.;
  float G = nl / (nl * (1. - g) + g) * nv / (nv * (1. - g) + g);
  vec3 F0 = mix(vec3(.04), color, metal), F = F0 + (1. - F0) * pow(1. - vh, 5.);
  return (diffuse * (1. - F) + min(D * G * F / max(4. * nl * nv, .001), vec3(30.))) * power * nl;
}
vec3 fresnel(vec3 color, float rough, float metal, float nv) {
  vec3 F0 = mix(vec3(.04), color, metal);
  return F0 + (max(vec3(1. - rough), F0) - F0) * pow(1. - nv, 5.);
}
vec3 shade(vec3 p, vec3 n, vec3 color, float rough, float metal, float lamp, out vec3 mirror) {
  mirror = vec3(0.);
  if (uStage < 3) return color;
  vec3 v = normalize(uCamera - p);
  vec3 c = lightFrom(uSunDir, uSunColor * PI, n, v, color, rough, metal) * shadowAt(p, n);
  // Soft light from the whole sky, plus a little bounced from the ground
  c += color * (1. - metal * .7) * mix(uHorizon * vec3(.32, .34, .24), mix(uZenith, uHorizon, .45), n.y * .5 + .5) * .62;
  // Street lamps come from the track map, headlights are cones in front of each car
  c += color * vec3(1., .58, .25) * lamp * uNight * (n.y * .4 + .6) * 5.;
  if (uNight > .01) for (int i = 0; i < 4; i++) if (uHeadPos[i].w > 0.) {
    vec3 l = uHeadPos[i].xyz - p; float d = length(l); l /= d;
    float cone = smoothstep(.8, .97, dot(-l, uHeadDir[i]));
    if (cone > 0.) c += lightFrom(l, vec3(1., .93, .8) * cone * 1500. * uNight / (70. + d * d), n, v, color, rough, metal);
  }
  if (uStage >= 5) mirror = fresnel(color, rough, metal, max(dot(n, v), 0.));
  return c;
}
float wire(vec3 b) { vec3 w = fwidth(b); vec3 s = smoothstep(vec3(0.), w * 1.3, b); return 1. - min(min(s.x, s.y), s.z); }
vec3 corner(int id) { int k = id % 3; return vec3(k == 0, k == 1, k == 2); }
`;

const SHADERS = {
  // ---------- everything except the ground ----------
  object: [`${COMMON}
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in vec4 aColor; layout(location=3) in vec4 aMaterial;
layout(location=4) in mat4 iMatrix; layout(location=8) in vec4 iTint;
out vec3 vPos, vNormal, vColor, vBary; out vec4 vMaterial; flat out float vTint;
vec3 corner(int id) { int k = id % 3; return vec3(k == 0, k == 1, k == 2); }
void main() {
  vec3 p = (iMatrix * vec4(aPos, 1.)).xyz;
  float m = aMaterial.w;
  if (m > 0.) p.xz += m * vec2(sin(uTime * 3. + p.x * .7 + p.z), cos(uTime * 2.3 + p.z * .8)) * (1. + uWet);      // wind
  if (m < 0.) p.y += abs(sin(uTime * 5. + iMatrix[3].x * 7. + iMatrix[3].z * 3.)) * .3;                          // jumping crowd
  vPos = p; vNormal = mat3(iMatrix) * aNormal;
  vColor = aColor.a > .5 ? iTint.rgb : aColor.rgb * (m > 0. ? iTint.rgb : vec3(1.));
  vMaterial = aMaterial; vTint = iTint.a; vBary = corner(gl_VertexID);
  gl_Position = uViewProj * vec4(p, 1.);
}`, `${COMMON}${LIGHTING}
in vec3 vPos, vNormal, vColor, vBary; in vec4 vMaterial; flat in float vTint;
uniform float uStill;
out vec4 outColor;
void main() {
  if (vTint < .9 && hash(gl_FragCoord.xy) > vTint) discard;        // ghost car
  vec3 n = normalize(vNormal), v = normalize(uCamera - vPos);
  if (dot(n, v) < 0.) n = -n;
  float rough = mix(vMaterial.x, vMaterial.x * .55, uWet), metal = vMaterial.y, glow = vMaterial.z;
  vec3 mirror, c = shade(vPos, n, vColor, rough, metal, trackMap(vPos.xz).a, mirror);
  if (uStage >= 5) {
    vec3 r = reflect(-v, n);
    vec3 env = r.y > 0. ? sky(r) : mix(uHorizon * vec3(.2, .22, .16), sky(vec3(r.x, 0., r.z)), exp(r.y * 5.));
    c += env * mirror * mix(1., .25, rough);
    if (metal > .3 && rough < .3) c += env * (.04 + .5 * pow(1. - max(dot(n, v), 0.), 5.));       // clear coat on car paint
  }
  if (glow >= 1.) c += vColor * glow * (1. + 2. * max(vTint - 1., 0.));
  else if (glow > 0.) c += vColor * glow * uNight * 7.;
  if (uStage >= 6) c = fog(c, vPos);
  if (uStage == 1) c = mix(vec3(.012, .02, .035), vColor * .6 + vec3(.1, .35, .5), wire(vBary));
  outColor = vec4(c, uStill);           // alpha 0 keeps cars sharp in the motion blur
}`],

  // ---------- ground: the road is painted by maths, not by a picture ----------
  ground: [`${COMMON}
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal;
out vec3 vPos, vNormal, vBary;
void main() { vPos = aPos; vNormal = aNormal; int k = gl_VertexID % 3; vBary = vec3(k == 0, k == 1, k == 2); gl_Position = uViewProj * vec4(aPos, 1.); }
`, `${COMMON}${LIGHTING}
in vec3 vPos, vNormal, vBary;
uniform vec4 uFinish;                 // finish line: position and direction
uniform vec4 uCars[4];                // position and direction of each car, for the soft shadow below it
uniform sampler2D uSkid, uPrevColor, uPrevDepth;
uniform vec4 uPrevRect; uniform vec2 uPrevRange; uniform int uMirrorSteps;
out vec4 outColor;

float viewDepth(float d) { float n = uPrevRange.x, f = uPrevRange.y; return 2. * n * f / (f + n - (d * 2. - 1.) * (f - n)); }

// Screen space reflection: walk along the mirrored ray until it goes behind something
// that was visible in the last picture, then reuse that colour.
vec3 mirrorRay(vec3 p, vec3 r, vec3 fallback) {
  float jitter = hash(gl_FragCoord.xy + fract(uTime) * 61.), t = .25 + jitter * .4;
  for (int i = 0; i < uMirrorSteps; i++) {
    vec4 q = uPrevViewProj * vec4(p + r * t, 1.);
    if (q.w <= 0.) break;
    vec2 uv = q.xy / q.w * .5 + .5;
    if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) break;
    vec2 at = uPrevRect.xy + uv * uPrevRect.zw;
    float gap = q.w - viewDepth(textureLod(uPrevDepth, at, 0.).r);
    if (gap > 0. && gap < .6 + t * .35) {
      float edge = smoothstep(0., .1, uv.x) * smoothstep(1., .9, uv.x) * smoothstep(1., .85, uv.y);
      return mix(fallback, min(textureLod(uPrevColor, at, 0.).rgb, vec3(12.)), edge);
    }
    t *= 1.0 + 6. / float(uMirrorSteps);
  }
  return fallback;
}

void main() {
  vec4 map = trackMap(vPos.xz);
  float d = map.r, aa = fwidth(d) + .02, far = length(vPos - uCamera);
  vec3 n = normalize(vNormal);
  float n1 = noise(vPos.xz * .35), n2 = noise(vPos.xz * 9.), n3 = fbm(vPos.xz * .06);

  // Grass, then rock and snow on the mountains
  vec3 color = mix(vec3(.055, .115, .025), vec3(.12, .17, .04), n3) * (.75 + .5 * n1) * (.85 + .3 * n2);
  float steep = 1. - n.y, h = vPos.y + (n3 - .5) * 45.;
  vec3 rock = mix(vec3(.16, .14, .125), vec3(.27, .25, .23), fbm(vPos.xz * .035 + vPos.y * .03));
  color = mix(color, vec3(.05, .085, .035), smoothstep(12., 35., vPos.y));
  color = mix(color, rock, smoothstep(45., 95., h + steep * 40.));
  color = mix(color, vec3(.85, .89, .95), smoothstep(105., 150., h - steep * 60.));
  float rough = .95;

  // Sand beside the road, then kerb, then asphalt, each cut by its distance to the middle
  color = mix(color, mix(vec3(.26, .18, .1), vec3(.34, .25, .15), n2), smoothstep(8.6 + aa, 8.4 - aa + n1 * .5 - .5, d));
  vec3 kerb = mix(vec3(.62, .03, .02), vec3(.75), smoothstep(-.15, .15, map.g));
  color = mix(color, kerb, smoothstep(7.2 + aa, 7.2 - aa, d));
  float road = smoothstep(6.5 + aa, 6.5 - aa, d);
  vec3 asphalt = vec3(.052, .054, .06) * (.8 + .4 * n2) * (.8 + .4 * n1) * mix(.78, 1., smoothstep(1., 4.5, d));
  asphalt = mix(asphalt, vec3(.72), smoothstep(6.22 + aa, 6.22 - aa, d) * smoothstep(6.02 - aa, 6.02 + aa, d));
  vec2 f = vPos.xz - uFinish.xy;
  float along = dot(f, uFinish.zw), across = dot(f, vec2(-uFinish.w, uFinish.z));
  if (abs(along) < 1.2 && abs(across) < 9.) {
    vec2 c = floor(vec2(along + 1.2, across + 9.) / .6);
    asphalt = mod(c.x + c.y, 2.) < 1. ? vec3(.8) : vec3(.02);
  }
  color = mix(color, asphalt, road);
  rough = mix(rough, .78, road);
  float skid = texture(uSkid, vPos.xz / uRegion + .5).r;
  if (abs(vPos.x) < uRegion.x * .5 && abs(vPos.z) < uRegion.y * .5) color *= 1. - skid * .75;

  // Rain: puddles are smooth and dark, wet asphalt is a bit smooth
  float hard = smoothstep(7.4, 7., d), puddle = 0.;
  if (uWet > 0. && hard > 0.) {
    puddle = smoothstep(.42, .62, fbm(vPos.xz * .16 + 4.)) * hard * uWet;
    color *= mix(1., mix(.62, .42, puddle), hard * uWet);
    rough = mix(rough, mix(.34, .05, puddle), hard * uWet);
    vec2 cell = floor(vPos.xz * 2.5), o = fract(vPos.xz * 2.5) - .5;      // rain drop rings
    float ring = sin(length(o) * 40. - fract(uTime * 1.7 + hash(cell)) * 25.) * exp(-length(o) * 9.);
    n = normalize(n + vec3(o.x, 0., o.y) * ring * .35 * puddle * smoothstep(40., 5., far));
  }
  float bump = (1. - puddle) * smoothstep(60., 5., far) * mix(.16, .1, road);
  n = normalize(n + vec3(noise(vPos.xz * 14.) - .5, 0., noise(vPos.zx * 14. + 7.) - .5) * bump);

  // Soft dark spot under each car, where the sky light can't reach
  for (int i = 0; i < 4; i++) {
    vec2 q = vPos.xz - uCars[i].xy; q = vec2(dot(q, uCars[i].zw), dot(q, vec2(-uCars[i].w, uCars[i].z)));
    if (uStage >= 4) color *= 1. - .8 * smoothstep(1.35, .55, length(q / vec2(2.3, 1.05)));
  }

  vec3 mirror, c = shade(vPos, n, color, rough, 0., map.a, mirror);
  if (uStage >= 5 && hard * uWet > 0.) {
    vec3 v = normalize(uCamera - vPos), r = reflect(-v, n); r.y = abs(r.y);
    vec3 seen = sky(r);
    if (uMirrorSteps > 0) seen = mirrorRay(vPos, r, seen);
    c += seen * mix(mirror * .9, vec3(.02) + mirror * 1.5, puddle) * uWet * hard;
  }
  if (uStage >= 6) c = fog(c, vPos);
  if (uStage == 1) c = mix(vec3(.012, .02, .035), mix(vec3(.05, .3, .12), vec3(.5, .55, .6), hard), wire(vBary));
  outColor = vec4(c, 1.);
}`],

  // ---------- grass blades: one triangle each, placed by the graphics card around the camera ----------
  grass: [`${COMMON}
uniform float uCount, uSpacing;
out vec3 vPos, vColor;
void main() {
  float side = uCount * uSpacing;
  vec2 cell = vec2(mod(float(gl_InstanceID), uCount), floor(float(gl_InstanceID) / uCount)) * uSpacing;
  vec2 base = uCamera.xz + mod(cell - uCamera.xz, side) - side * .5;         // the field follows the camera
  vec2 id = floor(base / uSpacing + .5);
  float r1 = hash(id), r2 = hash(id + 91.7);
  base = id * uSpacing + (vec2(r1, r2) - .5) * uSpacing * 1.6;
  vec4 map = trackMap(base);
  float near = 1. - smoothstep(.3, .5, length(base - uCamera.xz) / side);
  float size = near * smoothstep(8.3, 9.2, map.r) * step(map.r, 59.) * (.35 + .55 * r2);
  int k = gl_VertexID;
  float a = r1 * 6.283; vec2 dir = vec2(cos(a), sin(a));
  vec3 p = vec3(base.x, map.b - .03, base.y);
  float top = k == 2 ? 1. : 0.;
  p.xz += dir * (k == 0 ? -.035 : k == 1 ? .035 : 0.) * (1. + side * .012);
  p.y += top * size;
  p.xz += top * size * (vec2(dir.y, -dir.x) * .35 + (.12 + .2 * uWet) * vec2(sin(uTime * 2.2 + base.x * .4 + base.y * .3), cos(uTime * 1.7 + base.y * .5)));
  vPos = p;
  vColor = mix(vec3(.045, .1, .02), mix(vec3(.17, .27, .06), vec3(.26, .27, .08), r2), top) * (.75 + .5 * noise(base * .35));
  gl_Position = size < .02 ? vec4(2., 2., 2., 1.) : uViewProj * vec4(p, 1.);
}`, `${COMMON}${LIGHTING}
in vec3 vPos, vColor; out vec4 outColor;
void main() {
  vec3 m, c = shade(vPos, vec3(0., 1., 0.), vColor, .9, 0., trackMap(vPos.xz).a, m);
  if (uStage >= 6) c = fog(c, vPos);
  if (uStage == 1) c = vec3(.08, .4, .16);
  outColor = vec4(c, 1.);
}`],

  // ---------- sky ----------
  sky: [`${COMMON}
uniform mat4 uInvViewProj; out vec3 vDir;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  vec4 q = uInvViewProj * vec4(p, 1., 1.); vDir = q.xyz / q.w - uCamera;
  gl_Position = vec4(p, 1., 1.);
}`, `${COMMON}${LIGHTING}
in vec3 vDir; out vec4 outColor;
void main() {
  vec3 d = normalize(vDir), c = sky(d);
  if (uStage < 3) { outColor = vec4(uStage == 1 ? vec3(.008, .014, .025) : uZenith, 1.); return; }
  if (d.y > 0.) {
    float s = dot(d, uSunDir);
    c += uSunColor * mix(9., 40., uNight) * smoothstep(.9994, .9997, s) * (1. - uWet);
    if (uNight > .5) {
      vec2 g = d.xz / (d.y + .35) * 90.; float r = hash(floor(g));
      c += step(.985, r) * smoothstep(.35, .0, length(fract(g) - .5)) * (.4 + .6 * sin(uTime * 2. + r * 900.) * .5 + .3) * .5 * (1. - uWet);
    }
    vec2 q = d.xz / (d.y + .12) * 1.1 + uTime * .006;
    float cloud = smoothstep(mix(.52, .25, uWet), .85, fbm(q) + .25 * fbm(q * 3.1)) * smoothstep(.0, .22, d.y);
    vec3 lit = mix(uHorizon, uZenith, .25) * .75 + uSunColor * (.2 + .35 * pow(max(s, 0.), 5.));
    c = mix(c, lit * mix(1., .55, uWet), cloud * .8);
  }
  outColor = vec4(c, 1.);
}`],

  // ---------- shadow map: only depth, seen from the sun ----------
  shadow: [`${COMMON}
layout(location=0) in vec3 aPos; layout(location=3) in vec4 aMaterial; layout(location=4) in mat4 iMatrix;
void main() { gl_Position = uShadowMatrix * iMatrix * vec4(aPos, 1.); }`, `#version 300 es
precision highp float; void main() {}`],

  // ---------- smoke, sparks and flames: small flat pictures that always face the camera ----------
  particle: [`${COMMON}
layout(location=0) in vec4 iPos; layout(location=1) in vec4 iColor;
uniform vec3 uRight, uUp; out vec2 vUv; out vec4 vColor; out vec3 vPos;
void main() {
  vUv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vPos = iPos.xyz + (uRight * vUv.x + uUp * vUv.y) * iPos.w; vColor = iColor;
  gl_Position = uViewProj * vec4(vPos, 1.);
}`, `${COMMON}${LIGHTING}
in vec2 vUv; in vec4 vColor; in vec3 vPos; out vec4 outColor;
void main() {
  float a = smoothstep(1., 0., length(vUv)) * smoothstep(1.5, 6., length(vPos - uCamera));     // fade out close to the camera
  if (vColor.a >= 0.) {             // smoke is lit by the sky, sun and lamps
    vec3 light = mix(uZenith, uHorizon, .5) * .7 + uSunColor * .55 + vec3(1., .58, .25) * trackMap(vPos.xz).a * uNight * .8;
    a *= vColor.a * (.6 + .4 * noise(vUv * 3. + vPos.xz)); outColor = vec4(vColor.rgb * light * a, a);
  } else outColor = vec4(vColor.rgb * a * a * -vColor.a, 0.);      // sparks and flames only add light
}`],

  // ---------- tyre marks, drawn into a texture that is never cleared during a race ----------
  skid: [`#version 300 es
precision highp float; layout(location=0) in vec3 aPos; uniform vec2 uRegion; out float vA;
void main() { vA = aPos.z; gl_Position = vec4(aPos.xy / uRegion * 2., 0., 1.); }`, `#version 300 es
precision highp float; in float vA; out vec4 o; void main() { o = vec4(vA); }`],
};

// ---------- effects on the finished picture ----------
const SCREEN = `#version 300 es
out vec2 vUv;
void main() { vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vUv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

Object.assign(SHADERS, {
  // Glow, part 1: shrink the picture again and again. The first pass keeps only bright pixels.
  down: [SCREEN, `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uImage; uniform vec2 uTexel; uniform float uFirst;
void main() {
  vec3 c = vec3(0.);
  for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) {
    vec3 s = min(texture(uImage, vUv + vec2(x, y) * uTexel).rgb, vec3(24.));
    if (uFirst > .5) { float b = max(s.r, max(s.g, s.b)); s *= max(b - 1.05, 0.) / max(b, .001); s /= 1. + b * .06; }
    c += s;
  }
  o = vec4(c / 4., 1.);
}`],
  // Glow, part 2: grow it back and add the sizes together
  up: [SCREEN, `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uImage; uniform vec2 uTexel;
void main() {
  vec3 c = texture(uImage, vUv).rgb * 4.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) if (x != 0 || y != 0)
    c += texture(uImage, vUv + vec2(x, y) * uTexel).rgb * (x == 0 || y == 0 ? 2. : 1.);
  o = vec4(c / 16., 1.);
}`],
  finish: [SCREEN, `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uImage, uGlow, uDepth;
uniform mat4 uInvViewProj, uPrevViewProj;
uniform vec3 uSunScreen, uSunTint;
uniform vec2 uSize;
uniform float uTime, uWet, uBlur, uBoost, uSpeed; uniform int uStage;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// Film like curve (ACES) that squeezes bright light into what a screen can show
vec3 film(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main() {
  vec4 first = texture(uImage, vUv);
  vec3 c = first.rgb;
  if (uStage < 3) { o = vec4(pow(clamp(uStage == 1 ? c * 1.6 : c * 1.7, 0., 1.), vec3(1. / 2.2)), 1.); return; }
  if (uStage >= 6) {
    vec2 mid = vUv - .5;
    if (uBlur > 0. && first.a > .5) {
      // Motion blur: find where this pixel was in the last picture and average along the way
      vec4 w = uInvViewProj * vec4(vec3(vUv, textureLod(uDepth, vUv, 0.).r) * 2. - 1., 1.);
      vec4 q = uPrevViewProj * vec4(w.xyz / w.w, 1.);
      vec2 move = (vUv - (q.xy / q.w * .5 + .5)) * uBlur;
      move *= min(1., .045 / max(length(move), .0001));
      float n = 1., j = hash(gl_FragCoord.xy);
      for (int i = 1; i <= 8; i++) { vec4 s = textureLod(uImage, vUv - move * (float(i) - j) / 8., 0.); c += s.rgb * s.a; n += s.a; }
      c /= n;
    }
    if (uBoost > 0.) { vec2 k = mid * dot(mid, mid) * .016 * uBoost; c.r = mix(c.r, texture(uImage, vUv - k).r, .8); c.b = mix(c.b, texture(uImage, vUv + k).b, .8); }
    c += texture(uGlow, vUv).rgb * .1;
    if (uSunScreen.z > 0.) {        // sun rays: smear the bright parts away from the sun
      vec2 stepTo = (uSunScreen.xy - vUv) / 14.; vec3 rays = vec3(0.); float j = hash(gl_FragCoord.xy + 3.);
      for (int i = 0; i < 14; i++) rays += min(textureLod(uGlow, vUv + stepTo * (float(i) + j), 0.).rgb, vec3(4.)) * (1. - float(i) / 20.);
      c += rays / 14. * uSunTint * .16 * uSunScreen.z;
    }
    if (uWet > 0.) {                // falling rain
      float rain = 0.;
      for (int i = 1; i <= 3; i++) {
        float s = float(i); vec2 p = vUv * vec2(uSize.x / uSize.y, 1.) * (9. + s * 9.); p.x += p.y * .08 + mid.x * mid.y * uSpeed * 2.;
        p *= vec2(4., .32); p.y += uTime * (7. + s * 2.); vec2 id = floor(p); p.y += hash(vec2(id.x, s)) * 9.; id = floor(p);
        rain += step(.86, hash(id + s * 31.)) * smoothstep(.12, 0., abs(fract(p.x) - .5)) * smoothstep(0., .5, fract(p.y)) * smoothstep(1., .6, fract(p.y));
      }
      c += rain * .055 * uWet;
    }
    c *= 1. - dot(mid, mid) * .75;  // darker corners
  }
  c = pow(film(c * .95), vec3(1. / 2.2));
  if (uStage >= 6) c = clamp(mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.14), 0., 1.);      // slightly richer colours
  o = vec4(c + (hash(gl_FragCoord.xy + fract(uTime)) - .5) / 128., 1.);
}`],
});
