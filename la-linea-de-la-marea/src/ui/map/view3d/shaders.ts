// Sombreadores del plano 3D. Los colores son los mismos de la paleta de draw.ts y salen a pantalla sin convertir.
import { INK } from '../draw.ts'
import { LIFT } from './land.ts'

const rgb = (hex: string) => `vec3(${[1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(',')})`
const n = (v: number) => v.toFixed(3)
export const ZONES = 24, LAMPS = 40
export const HAZE = '#0a212b'

const COMMON = `
uniform vec3 uEye;
uniform float uDist;
const vec3 HAZE = ${rgb(HAZE)};
vec3 haze(vec3 c, vec3 p) { return mix(c, HAZE, smoothstep(1.35, 4.2, length(p - uEye) / uDist)); }
float moon(vec3 n) { return 0.52 + 0.2 * n.y + 0.9 * max(0.0, dot(n, normalize(vec3(-0.62, 0.62, -0.42)))); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`
const LEVEL = `
uniform float uLevels[${ZONES}];
uniform float uNext[${ZONES}];
uniform vec2 uMean;
float now() { return mix(mix(uLevels[int(aZone.y)], uLevels[int(aZone.x)], aZone.z), uMean.x, aZone.w); }
float later() { return mix(mix(uNext[int(aZone.y)], uNext[int(aZone.x)], aZone.z), uMean.y, aZone.w); }
float rise(float c) { return ${n(LIFT)} * (c <= 14.0 ? max(c, -9.0) : 14.0 + 14.0 * (1.0 - exp((14.0 - c) / 14.0))); }
`
const GRID_IN = `
in vec2 aXZ; in float aCota; in float aY; in vec3 aNormal; in vec4 aZone; in float aSea; in vec2 aLamp; in float aShade;
uniform mat4 uView;
`
export const GRID = ['aXZ', 'aCota', 'aY', 'aNormal', 'aZone', 'aSea', 'aLamp', 'aShade'] as const

export const LAND_V = `${GRID_IN}${LEVEL}
uniform float uLamps[${LAMPS}];
out vec3 vPos; out vec3 vNormal; out float vCota; out float vDry; out float vNext; out float vGlow; out float vShade;
void main() {
  vPos = vec3(aXZ.x, aY, aXZ.y); vNormal = aNormal; vCota = aCota;
  vDry = aCota - now(); vNext = aCota - later();
  vGlow = aLamp.y * uLamps[int(aLamp.x)]; vShade = aShade;
  gl_Position = uView * vec4(vPos, 1.0);
}`
export const LAND_F = `${COMMON}
uniform float uForecast; uniform float uBoost;
in vec3 vPos; in vec3 vNormal; in float vCota; in float vDry; in float vNext; in float vGlow; in float vShade;
out vec4 color;
void main() {
  vec3 n = normalize(vNormal);
  vec3 c = mix(${rgb('#17343c')}, ${rgb('#20444c')}, smoothstep(0.2, 3.5, vDry));
  c = mix(c, ${rgb('#2c565b')}, smoothstep(4.0, 10.0, vDry));
  if (vDry < 0.0) c = mix(${rgb(INK.flood)}, ${rgb(INK.sea)}, smoothstep(0.0, 6.0, -vDry));
  c *= moon(n) * (1.0 - 0.5 * vShade);
  // Curvas de nivel, una por punto de cota: el agua sube de una en una.
  float w = fwidth(vCota), line = 1.0 - smoothstep(0.5, 1.5, abs(fract(vCota - 0.5) - 0.5) / max(w, 1e-4));
  c += ${rgb(INK.coast)} * line * 0.13 * (1.0 - smoothstep(0.16, 0.42, w)) * step(0.0, vDry);
  c += ${rgb(INK.light)} * vGlow * 0.34 * step(0.0, vDry);
  if (uForecast > 0.5) {
    // Lo que se inundará al acabar el turno: rayado y con una línea discontinua en el borde.
    float soon = step(0.0, vDry) * step(vNext, 0.0), px = fwidth(vPos.x + vPos.z);
    float hatch = abs(fract((vPos.x + vPos.z) / (10.0 * uBoost)) - 0.5) * 10.0 * uBoost;
    c = mix(c, ${rgb(INK.amber)}, soon * (0.1 + 0.34 * (1.0 - smoothstep(1.0, 1.0 + max(px, 0.4), hatch))));
    float edge = 1.0 - smoothstep(1.1, 2.2, abs(vNext) / max(fwidth(vNext), 1e-4));
    float run = abs(n.x) > abs(n.z) ? vPos.z : vPos.x;
    c = mix(c, ${rgb(INK.amber)}, edge * step(0.15, vDry) * step(fract(run / (11.0 * uBoost)), 0.58));
  }
  float coast = abs(vDry) / max(fwidth(vDry), 1e-4);
  c += ${rgb(INK.coast)} * 0.2 * exp(-max(vDry, 0.0) * 3.0);
  c = mix(c, ${rgb(INK.coast)}, 1.0 - smoothstep(0.9, 2.1, coast));
  color = vec4(haze(c, vPos), 1.0);
}`

export const SEA_V = `${GRID_IN}${LEVEL}
out vec3 vPos; out float vDepth; out float vSea; out float vCota;
void main() {
  float level = now();
  vDepth = level - aCota; vSea = aSea; vCota = aCota;
  vPos = vec3(aXZ.x, rise(level), aXZ.y);
  gl_Position = uView * vec4(vPos, 1.0);
}`
export const SEA_F = `${COMMON}
uniform float uTime;
in vec3 vPos; in float vDepth; in float vSea; in float vCota;
out vec4 color;
float soft(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/** Crestas largas y desordenadas que avanzan despacio. */
float swell(vec2 p) {
  p = mat2(0.86, 0.5, -0.5, 0.86) * p;
  vec2 q = p + 9.0 * vec2(soft(p * 0.03 + uTime * 0.05), soft(p * 0.03 + 40.0 - uTime * 0.04));
  float a = soft(q * vec2(0.035, 0.11) + vec2(uTime * 0.09, uTime * 0.2)), b = soft(q * vec2(0.08, 0.24) - vec2(uTime * 0.12, uTime * -0.26));
  return a * 0.62 + b * 0.38;
}
void main() {
  vec3 view = normalize(uEye - vPos);
  float deep = smoothstep(0.0, 7.0, vDepth), s = swell(vPos.xz);
  vec3 c = mix(${rgb('#0d3843')}, ${rgb('#07202b')}, deep);
  c = mix(c, ${rgb('#1c5563')}, pow(1.0 - max(view.y, 0.0), 2.6) * 0.55);
  float grain = 1.0 - smoothstep(1.5, 6.0, fwidth(vPos.x) + fwidth(vPos.z));
  c += ${rgb('#2f7f8a')} * (0.1 * (s - 0.5) + 0.11 * grain * smoothstep(0.6, 0.9, s));
  // Líneas de sonda mar adentro, como en una carta náutica.
  float w = max(fwidth(vSea), 1e-4);
  for (int i = 0; i < 4; i++) {
    float at = float[4](14.0, 32.0, 56.0, 88.0)[i];
    c = mix(c, ${rgb('#246a78')}, (0.62 - 0.14 * float(i)) * (1.0 - smoothstep(0.6, 1.5, abs(vSea - at) / w)));
  }
  if (vCota > 0.0) {
    // Tierra que ya está bajo el agua: olas dibujadas encima, para distinguirla del mar.
    vec2 p = vPos.xz + vec2(uTime * 1.6, 0.0);
    float row = p.y / 11.0, x = fract((p.x + mod(floor(row), 2.0) * 13.0) / 26.0);
    float d = abs((fract(row) - 0.5) * 11.0 - sin(x * 6.2832 / 0.62) * 1.5), px = max(fwidth(vPos.z), 0.3);
    c = mix(c, ${rgb('#3c98a2')}, 0.6 * step(x, 0.62) * (1.0 - smoothstep(0.5, 0.5 + px, d)) * (1.0 - smoothstep(2.0, 5.0, px)));
  }
  float coast = 1.0 - smoothstep(0.9, 2.1, abs(vDepth) / max(fwidth(vDepth), 1e-4));
  c += ${rgb(INK.coast)} * 0.2 * exp(-max(vDepth, 0.0) * 2.4);
  c = mix(c, ${rgb(INK.coast)}, coast);
  color = vec4(haze(c, vPos), max(mix(0.62, 0.97, smoothstep(0.0, 5.0, vDepth)), coast));
}`

export const BLOCK = ['aCube', 'aPlace', 'aMass'] as const
export const BLOCK_V = `
in vec3 aCube; in vec4 aPlace; in vec4 aMass;
uniform mat4 uView;
out vec3 vPos; out vec3 vLocal; flat out vec3 vSize; flat out vec2 vKind;
void main() {
  vSize = vec3(aPlace.z, aMass.y, aPlace.w); vKind = aMass.zw;
  vLocal = vec3(aCube.x, aCube.y, aCube.z) * vSize;
  vPos = vec3(aPlace.x + vLocal.x, aMass.x + vLocal.y, aPlace.y + vLocal.z);
  gl_Position = uView * vec4(vPos, 1.0);
}`
export const BLOCK_F = `${COMMON}
in vec3 vPos; in vec3 vLocal; flat in vec3 vSize; flat in vec2 vKind;
out vec4 color;
void main() {
  vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(n, uEye - vPos) < 0.0) n = -n;
  vec3 c = mix(${rgb('#264852')}, ${rgb('#40707a')}, vKind.x) * moon(n);
  vec3 warm = mix(${rgb(INK.light)}, ${rgb('#ffc46b')}, hash(vec2(vKind.x, 3.0)));
  if (n.y > 0.5) {
    vec2 rim = vSize.xz * 0.5 - abs(vLocal.xz);
    c *= 0.9 + 0.25 * step(min(rim.x, rim.y), 0.7);
    vec2 at = (vec2(hash(vec2(vKind.x, 1.0)), hash(vec2(vKind.x, 2.0))) - 0.5) * vSize.xz * 0.5;
    c = mix(c, warm, vKind.y * step(hash(vec2(vKind.x, 7.0)), 0.45) * step(max(abs(vLocal.x - at.x), abs(vLocal.z - at.y)), 0.85));
  } else {
    c *= mix(0.45, 1.0, smoothstep(0.0, 9.0, vLocal.y));
    vec2 q = vec2(abs(n.x) > 0.5 ? vLocal.z + 31.0 : vLocal.x, vLocal.y) / vec2(2.1, 2.7), cell = floor(q), f = fract(q);
    float on = step(hash(cell + vKind.x * 57.0), 0.4), pane = step(0.2, f.x) * step(f.x, 0.8) * step(0.32, f.y) * step(f.y, 0.82);
    float blur = smoothstep(0.35, 0.9, max(fwidth(q.x), fwidth(q.y)));
    c = mix(c, c * 0.7, pane * (1.0 - blur));
    c = mix(c, warm, vKind.y * 0.92 * mix(on * pane, 0.13, blur));
  }
  color = vec4(haze(c, vPos), 1.0);
}`

export const STROKE = ['aAt', 'aSide', 'aOff', 'aColor', 'aDash', 'aLook'] as const
export const STROKE_V = `
in vec3 aAt; in vec3 aSide; in vec3 aOff; in vec4 aColor; in vec3 aDash; in vec2 aLook;
uniform mat4 uView; uniform float uBoost;
out vec3 vPos; out vec4 vColor; out float vRun; flat out vec2 vDash; flat out vec2 vLook;
void main() {
  float lean = 1.0 / sqrt(1.0 + aSide.z * aSide.z);
  vec3 along = vec3(aSide.y, aSide.z, -aSide.x) * lean, up = vec3(-aSide.y * aSide.z, 1.0, aSide.x * aSide.z) * lean;
  vPos = aAt + uBoost * (vec3(aSide.x, 0.0, aSide.y) * aOff.x + up * aOff.y + along * aOff.z);
  vColor = aColor; vRun = aDash.z; vDash = aDash.xy; vLook = aLook;
  gl_Position = uView * vec4(vPos, 1.0);
}`
export const STROKE_F = `${COMMON}
uniform float uBoost; uniform float uPhase; uniform float uHidden;
in vec3 vPos; in vec4 vColor; in float vRun; flat in vec2 vDash; flat in vec2 vLook;
out vec4 color;
void main() {
  if (vDash.x != 0.0) {
    float every = abs(vDash.x) * uBoost;
    if (mod(vRun - (vDash.x < 0.0 ? uPhase * every : 0.0), every) > vDash.y * uBoost) discard;
  }
  float a = uHidden > 0.5 ? vLook.x : vColor.a;
  if (a < 0.01) discard;
  vec3 c = vColor.rgb;
  if (vLook.y > 0.0) {
    vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos)));
    if (dot(n, uEye - vPos) < 0.0) n = -n;
    c = mix(c, c * moon(n), vLook.y);
  }
  color = vec4(haze(c, vPos), a);
}`

export const RAIN_V = `
uniform vec2 uSize; uniform vec2 uDrift; uniform float uTime;
out float vFade;
float h(float x) { return fract(sin(x) * 43758.5453); }
void main() {
  float i = float(gl_VertexID / 2), near = 0.45 + 0.55 * h(i * 3.7);
  vec2 room = uSize + 80.0, p = vec2(h(i * 127.1), h(i * 311.7)) * room;
  p += vec2(-0.05, 0.62) * uTime * near * 1000.0 + uDrift * near;
  p = mod(p, room) - 40.0;
  if (gl_VertexID % 2 == 1) p += vec2(-1.6, 20.0) * near;
  vFade = near;
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0);
}`
export const RAIN_F = `
in float vFade;
out vec4 color;
void main() { color = vec4(0.66, 0.84, 0.87, 0.05 + 0.17 * vFade * vFade); }`
