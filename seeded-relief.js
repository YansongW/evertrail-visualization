// Synthetic terrain shaped with sampled Woraksan DEM ridges. The returned metres
// replace the procedural highland term. They have no geographic position or datum.
import { patches, side } from './seeded-relief-samples.js';

function mix(bits) {
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return (bits ^ (bits >>> 16)) >>> 0;
}
const smooth = (t) => t * t * (3 - 2 * t);
function reflect(v) {
  const f = ((v % 2) + 2) % 2;
  return f <= 1 ? f : 2 - f;
}

function sample(patch, u, v) {
  const x = reflect(u) * (side - 1),
    z = reflect(v) * (side - 1);
  const i = Math.min(side - 2, Math.floor(x)),
    j = Math.min(side - 2, Math.floor(z));
  const a = smooth(x - i),
    b = smooth(z - j),
    start = j * side + i,
    h = patch.heights;
  const top = h[start] + a * (h[start + 1] - h[start]);
  const bottom = h[start + side] + a * (h[start + side + 1] - h[start + side]);
  return (top + b * (bottom - top) - patch.low) / (patch.high - patch.low);
}

export function makeWoraksanRelief({ seedHash, width, roadZ, profile }) {
  const draw = (i) => mix((seedHash + Math.imul(i, 0x9e3779b9)) >>> 0) / 4294967296;
  const index = Math.floor(draw(1) * patches.length);
  const broad = patches[index],
    fine = patches[(index + 1 + Math.floor(draw(2) * 3)) % patches.length];
  const theta = draw(3) * 2 * Math.PI,
    cos = Math.cos(theta),
    sin = Math.sin(theta);
  const u0 = 0.43 + 0.14 * draw(4),
    v0 = 0.43 + 0.14 * draw(5);
  const broadScale = (0.73 + 0.25 * draw(6)) / width;
  const fineCell = 16 + 12 * draw(7);
  const fineScale = 1 / ((side - 1) * fineCell);
  const amplitude = width * profile.relief;
  const shoulder = width * (0.14 + 0.09 * draw(8));
  const halfRoad = profile.roadWidth / 2 + 1;
  return (x, z) => {
    const roadGradeXZ = (roadZ(x + 1) - roadZ(x - 1)) / 2;
    const offRoad = Math.abs(z - roadZ(x)) / Math.hypot(1, roadGradeXZ) - halfRoad;
    if (offRoad <= 0) return 0;
    const valley = smooth(Math.min(1, offRoad / shoulder));
    const margin = smooth(Math.min(1, offRoad / 22));
    const u = cos * x - sin * z,
      v = sin * x + cos * z;
    const macro = sample(broad, u0 + u * broadScale, v0 + v * broadScale);
    const detail = sample(fine, v0 + v * fineScale, u0 - u * fineScale);
    return amplitude * (0.12 + 0.96 * macro) * valley + (2 + fineCell * 0.13) * margin * detail;
  };
}
