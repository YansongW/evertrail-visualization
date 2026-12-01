// Fictional layout inspired by the campsite footage. Widths are simulation cases.
// Coordinates are metres east (x), south (z). Both sides of the pavement are flush.
const centerZ = (x) => 1.55 * Math.sin(x / 4.8);
const slope = (x) => (1.55 / 4.8) * Math.cos(x / 4.8);
const curvature = (x) => -(1.55 / 4.8 ** 2) * Math.sin(x / 4.8);
function pointAt(x, lateralM = 0) {
  const dz = slope(x),
    norm = Math.hypot(1, dz);
  return { x: x - (lateralM * dz) / norm, z: centerZ(x) + lateralM / norm };
}
function distanceToPath(x, z) {
  // Orthogonal projection onto the smooth centre curve. The near-road solution
  // is unique for both widths; iterate again at corners for the scoring pass.
  let t = x;
  for (let i = 0; i < 5; i++) {
    const dz = slope(t),
      offset = centerZ(t) - z;
    t -= (t - x + dz * offset) / Math.max(0.4, 1 + dz * dz + offset * curvature(t));
  }
  return Math.hypot(x - t, z - centerZ(t));
}
export function makeCampPath(params) {
  const widthM = Number(params.get('roadWidth')) === 2 ? 2 : 1.8;
  const pads = [
    [-9, -5.3, 7, 4.5],
    [2, -5.4, 6, 4.7],
    [11.5, 5.6, 6.8, 4.8],
    [-5, 6.2, 5.6, 4],
    [21, -5.3, 6, 4.4],
  ].map(([x, offset, lengthM, widthM]) => ({
    ...pointAt(x, offset),
    yaw: Math.atan(slope(x)),
    lengthM,
    widthM,
  }));
  return {
    widthM,
    startX: -10,
    goalX: 10,
    shoulderM: 1.35,
    pads,
    centerZ,
    pointAt,
    distanceToPath,
    height: (x, z) => 0.015 * x + 0.09 * Math.sin(z / 6),
    clearance: (x, z) => widthM / 2 - distanceToPath(x, z),
    landmarks: [
      {
        id: 'camp',
        name: '营地入口',
        ...pointAt(-10),
        aliases: ['营地入口', '营地出发点', '营地', '露营地', '营区', '帐篷'],
      },
      {
        id: 'supply',
        name: '东侧投递点',
        ...pointAt(10),
        aliases: ['东侧投递点', '投递', '配送点', '补给', '东站'],
      },
      { id: 'picnic', name: '野餐区停靠点', ...pointAt(0), aliases: ['野餐区', '中途停靠点', '野餐桌'] },
    ],
  };
}

// Independent score. A rectangular bound around chassis and wheels (1.304 x
// 0.876 m); perimeter samples are <= 0.11 m apart. No wheel-joint physics.
export function envelopeClearance(path, pose, footprint) {
  const a = footprint.length / 2,
    b = footprint.width / 2,
    c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw);
  let minimum = Infinity;
  function sample(u, v) {
    minimum = Math.min(minimum, path.clearance(pose.x + c * u - s * v, pose.z + s * u + c * v));
  }
  for (let i = 0; i <= 14; i++) {
    const u = a * (i / 7 - 1);
    sample(u, -b);
    sample(u, b);
  }
  for (let i = 1; i < 9; i++) {
    const v = b * ((2 * i) / 9 - 1);
    sample(-a, v);
    sample(a, v);
  }
  return minimum;
}

export const personRadiusM = 0.23;
export function pedestrianAt(crossing, elapsed, path) {
  if (!crossing) return { x: 0, z: 0, yaw: 0, visible: false, walking: false };
  const t = Math.max(0, elapsed - crossing.start);
  // An independent actor enters from the shoulder, pauses, and leaves. The
  // controller sees sparse front-view measurements, never this schedule.
  const approach = 2.2 / 0.65,
    hold = 2.8,
    finish = approach + hold + 2.6 / 0.65;
  const lateral =
    t < approach ? -2.2 + t * 0.65 : t < approach + hold ? 0 : Math.min(2.6, (t - approach - hold) * 0.65);
  return {
    ...path.pointAt(crossing.x, lateral),
    yaw: Math.atan(slope(crossing.x)) + Math.PI / 2,
    walking: t < approach || (t >= approach + hold && t < finish),
    visible: true,
  };
}
export function personClearance(pose, person, footprint) {
  const dx = person.x - pose.x,
    dz = person.z - pose.z,
    c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw);
  const a = Math.abs(c * dx + s * dz) - footprint.length / 2;
  const b = Math.abs(-s * dx + c * dz) - footprint.width / 2;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(0, Math.max(a, b)) - personRadiusM;
}

// An ideal forward semantic sensor. Samples identify the synthetic material
// directly at visible ground positions. No stereo image or neural classifier.
// The observations, sampled in body coordinates, are the sole road input to
// the local controller. An opaque actor removes the ground samples behind it.
export function observePavement(pose, path, person) {
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw);
  const nose = 0.4;
  let actor = null;
  if (person.visible) {
    const dx = person.x - pose.x,
      dz = person.z - pose.z;
    const u = c * dx + s * dz,
      v = -s * dx + c * dz;
    if (u > nose && u < 6.5 && Math.abs(v) <= 2.2 * (u - nose)) actor = { u, v };
  }
  function occluded(u, v) {
    if (!actor) return false;
    const x = u - nose,
      dx = actor.u - nose;
    const t = (dx * x + actor.v * v) / (x * x + v * v);
    return t > 0 && t < 1.05 && Math.hypot(t * x - dx, t * v - actor.v) < personRadiusM;
  }
  const rows = [],
    samples = [];
  for (const u of [0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.2]) {
    const span = Math.min(3.6, (u - nose) * 2.2),
      sideSteps = Math.floor(span / 0.1);
    let first = null,
      last = null,
      leftShoulder = false,
      rightShoulder = false;
    const clear = [];
    for (let i = -sideSteps; i <= sideSteps; i++) {
      const v = i * 0.1;
      if (occluded(u, v)) continue;
      const paved = path.clearance(pose.x + c * u - s * v, pose.z + s * u + c * v) >= 0;
      if (paved) {
        first ??= v;
        last = v;
        clear.push(v);
        samples.push({ u, v });
      } else if (first === null) leftShoulder = true;
      else rightShoulder = true;
    }
    if (leftShoulder && rightShoulder && first !== null && last - first > 0.95) {
      const middle = (first + last) / 2;
      // Require positive pavement labels across the swept-width strip.
      const sweep = clear.filter((v) => Math.abs(v - middle) <= 0.5);
      const open =
        sweep.length >= 9 &&
        sweep.at(-1) - sweep[0] >= 0.8 - 1e-8 &&
        sweep.every((v, i) => !i || v - sweep[i - 1] <= 0.101);
      rows.push({ u, v: middle, left: first, right: last, open });
    }
  }
  return { actor, rows, samples };
}
