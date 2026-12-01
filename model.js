// Horizontal coordinates are local metres. Positive X is east and positive Z is south.
// Roads, trees, robot and observations are synthetic in both terrain presets.
import { lidar } from './front-lidar.js';
import { makeSeedMap } from './seed-map.js';
const terrainParams = new URLSearchParams(globalThis.location?.search || '');
const seedMap = terrainParams.get('terrain') === 'seeded' ? makeSeedMap(terrainParams) : null;
const WIDTH = seedMap?.width || 480;
const HALF = WIDTH / 2;
const RANGE = lidar.rangeM;
const ANGLE_STEP = (lidar.maxYawRad - lidar.minYawRad) / (lidar.beams - 1);
const HALF_LENGTH = 0.652;
const HALF_WIDTH = 0.438;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const distance = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const inside = (x, z) =>
  Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) < HALF - 1 && Math.abs(z) < HALF - 1;
const cell = (x, z) => Math.floor(z + HALF) * WIDTH + Math.floor(x + HALF);
const center = (id) => ({ x: (id % WIDTH) - HALF + 0.5, z: Math.floor(id / WIDTH) - HALF + 0.5 });
let seed = 217631;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}

function roadZ(x) {
  if (seedMap) return seedMap.roadZ(x);
  return 18 * Math.sin(x / 52) + 10 * Math.sin(x / 23 + 0.3);
}
function branchX(z) {
  return -107 + Math.sin(z / 28) * 13 - 0.23 * z;
}
function roadDistance(x, z) {
  if (seedMap) return seedMap.roadDistance(x, z);
  const slope = (18 / 52) * Math.cos(x / 52) + (10 / 23) * Math.cos(x / 23 + 0.3);
  const main = Math.abs(z - roadZ(x)) / Math.hypot(1, slope);
  if (z > roadZ(branchX(z))) return main;
  return Math.min(main, Math.abs(x - branchX(z)) + 1.3);
}
function surfaces(x, z) {
  const d = roadDistance(x, z);
  const halfRoad = seedMap ? seedMap.profile.roadWidth / 2 : 3.5;
  return d < halfRoad ? 'trail' : d < halfRoad + 3.5 ? 'edge' : 'understory';
}
function naturalHeight(x, z) {
  const undulation = Math.sin((x + z * 0.3) / 33) * 1.9 + Math.sin(z / 17 - x / 48) * 0.8;
  const ridge = 29 * Math.exp(-(((x + 46) / 155) ** 2) - ((z + 130) / 59) ** 2);
  const shoulder = 13 * Math.exp(-(((x - 80) / 100) ** 2) - ((z - 132) / 58) ** 2);
  return 23 - z * 0.065 + ridge + shoulder + undulation + 2.9 * Math.sin((x + z) / 91);
}
// Cache a height field shared by the mesh and analytic synthetic ray casts.
const TERRAIN_STEP = seedMap ? WIDTH / 512 : 2;
const SAMPLES = WIDTH / TERRAIN_STEP + 1;
const useDEM = terrainParams.get('terrain') === 'woraksan';
// A conservative interaction-model assumption, independently of the physical chassis rating.
const gradeLimit = Math.tan((15 * Math.PI) / 180);
let dem = null,
  terrainError = '';
if (useDEM) {
  try {
    const { loadWoraksanTerrain } = await import('./woraksan-terrain.js');
    dem = await loadWoraksanTerrain(terrainParams);
  } catch (error) {
    terrainError = error.message;
  }
}
const terrainHeight = dem?.height ?? seedMap?.height ?? naturalHeight;
const elevations = new Float32Array(SAMPLES * SAMPLES);
for (let j = 0; j < SAMPLES; j++) {
  for (let i = 0; i < SAMPLES; i++) {
    elevations[j * SAMPLES + i] = terrainHeight(i * TERRAIN_STEP - HALF, j * TERRAIN_STEP - HALF);
  }
}
function height(x, z) {
  if (dem && (Math.abs(x) > HALF || Math.abs(z) > HALF)) return dem.height(x, z);
  const fx = clamp((x + HALF) / TERRAIN_STEP, 0, SAMPLES - 1);
  const fz = clamp((z + HALF) / TERRAIN_STEP, 0, SAMPLES - 1);
  const i = Math.min(SAMPLES - 2, Math.floor(fx)),
    j = Math.min(SAMPLES - 2, Math.floor(fz));
  const u = fx - i,
    v = fz - j,
    k = j * SAMPLES + i;
  if (dem) {
    // Match the two faces used for this cell by Three.js PlaneGeometry.
    const a = elevations[k],
      b = elevations[k + SAMPLES];
    const c = elevations[k + SAMPLES + 1],
      d = elevations[k + 1];
    return u + v <= 1 ? a + u * (d - a) + v * (b - a) : c + (1 - u) * (b - c) + (1 - v) * (d - c);
  }
  return (
    (1 - v) * ((1 - u) * elevations[k] + u * elevations[k + 1]) +
    v * ((1 - u) * elevations[k + SAMPLES] + u * elevations[k + SAMPLES + 1])
  );
}

const landmarks = seedMap?.landmarks ?? [
  { id: 'camp', name: '营地', x: -36, z: roadZ(-36) + 3, aliases: ['营地', '露营地', '营区', '帐篷'] },
  {
    id: 'supply',
    name: '东侧补给点',
    x: 44,
    z: roadZ(44) - 4,
    aliases: ['东侧补给点', '东侧补给站', '补给点', '补给站', '补给', '东站'],
  },
  { id: 'clearing', name: '林间空地', x: 10, z: -36, aliases: ['林间空地', '林中空地', '空地', '草甸'] },
  {
    id: 'ridge',
    name: '北坡观景台',
    x: -62,
    z: -108,
    aliases: ['北坡观景台', '北坡', '山脊', '观景台'],
  },
  { id: 'stream', name: '溪谷入口', x: 102, z: 69, aliases: ['溪谷入口', '溪谷', '溪边', '山谷'] },
];
const trees = [];
const buckets = new Map();
const bucketKey = (x, z) => Math.floor((x + HALF) / 12) + 64 * Math.floor((z + HALF) / 12);
for (let gz = -HALF + 3; !seedMap && gz < HALF; gz += 7) {
  for (let gx = -HALF + 3; gx < HALF; gx += 7) {
    const x = gx + (random() - 0.5) * 6;
    const z = gz + (random() - 0.5) * 6;
    if (
      roadDistance(x, z) < 4.4 ||
      landmarks.some((p) => distance(p, { x, z }) < (p.id === 'clearing' ? 9 : 5.8))
    )
      continue;
    const thinning = 0.12 + 0.18 * (1 + Math.sin(x / 27) * Math.sin(z / 19));
    if (random() < thinning) continue;
    const r = 0.16 + 0.24 * random();
    const tree = {
      x,
      z,
      r,
      h: 4 + 20 * r + 3.5 * random(),
      kind: random() < 0.55 ? 'pine' : 'broadleaf',
      seed: random(),
    };
    trees.push(tree);
    const key = bucketKey(x, z);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tree);
  }
}
function nearby(x, z, r) {
  if (seedMap) return seedMap.treesIn(x, z, r);
  const result = [];
  for (let j = Math.floor((z - r + HALF) / 12); j <= Math.floor((z + r + HALF) / 12); j++) {
    for (let i = Math.floor((x - r + HALF) / 12); i <= Math.floor((x + r + HALF) / 12); i++) {
      const group = buckets.get(i + 64 * j);
      if (group) for (const tree of group) if (Math.hypot(x - tree.x, z - tree.z) <= r) result.push(tree);
    }
  }
  return result;
}
function atTree(x, z, yaw) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  return nearby(x, z, 1.4).some((tree) => {
    const dx = tree.x - x,
      dz = tree.z - z;
    const ex = Math.max(Math.abs(dx * c + dz * s) - HALF_LENGTH, 0);
    const ez = Math.max(Math.abs(-dx * s + dz * c) - HALF_WIDTH, 0);
    return Math.hypot(ex, ez) <= tree.r;
  });
}
const terrain = dem || (seedMap ? { id: 'seeded', name: '种子森林' } : { id: 'synthetic', name: '合成林区' });
terrain.elevationRange = [Infinity, -Infinity];
for (const y of elevations) {
  terrain.elevationRange[0] = Math.min(terrain.elevationRange[0], y);
  terrain.elevationRange[1] = Math.max(terrain.elevationRange[1], y);
}
export const world = {
  seedMap,
  terrain,
  terrainError,
  width: WIDTH,
  depth: WIDTH,
  cellSize: 1,
  trees,
  landmarks,
  height,
  roadZ,
  branchX,
  roadDistance,
  surfaces,
  footprint: { length: 2 * HALF_LENGTH, width: 2 * HALF_WIDTH },
  lidarRange: RANGE,
  lidar,
  lidarOrigin,
  beams: lidar.beams,
};

export function lidarOrigin(pose) {
  const { x, z, yaw } = pose, c = Math.cos(yaw), s = Math.sin(yaw);
  // Same YXZ body rotation and ground support as the chassis mesh.
  const gx = height(x + 0.5, z) - height(x - 0.5, z);
  const gz = height(x, z + 0.5) - height(x, z - 0.5);
  const roll = -Math.atan(-gx * s + gz * c), pitch = Math.atan(gx * c + gz * s);
  const u = lidar.forwardM * Math.cos(pitch) - lidar.heightM * Math.sin(pitch);
  const up = lidar.forwardM * Math.sin(pitch) + lidar.heightM * Math.cos(pitch);
  const v = up * Math.sin(roll) + lidar.rightM * Math.cos(roll);
  return { x: x + u * c - v * s, z: z + u * s + v * c,
    y: height(x, z) + up * Math.cos(roll) - lidar.rightM * Math.sin(roll), yaw };
}

// Returns are expressed in the scanner frame, with +u forward and +v right.
// Explicit tree lists permit a reproducible visibility check with isolated targets.
export function measureLidar(pose, obstacles) {
  const origin = lidarOrigin(pose);
  const steepReturns = [];
  const ranges = new Float64Array(lidar.beams).fill(RANGE);
  const originY = origin.y;
  const slopeX = (height(pose.x + 0.65, pose.z) - height(pose.x - 0.65, pose.z)) / 1.3;
  const slopeZ = (height(pose.x, pose.z + 0.45) - height(pose.x, pose.z - 0.45)) / 0.9;
  for (const tree of obstacles ?? nearby(origin.x, origin.z, RANGE + 0.5)) {
    const dx = tree.x - origin.x, dz = tree.z - origin.z, d = Math.hypot(dx, dz);
    const beamY = originY + dx * slopeX + dz * slopeZ, base = height(tree.x, tree.z);
    if (base > beamY || base + tree.h < beamY) continue;
    const angle = wrap(Math.atan2(dz, dx) - pose.yaw);
    const span = Math.asin(Math.min(1, tree.r / d));
    const first = Math.max(0, Math.ceil((angle - span - lidar.minYawRad) / ANGLE_STEP));
    const last = Math.min(lidar.beams - 1, Math.floor((angle + span - lidar.minYawRad) / ANGLE_STEP));
    for (let n = first; n <= last; n++) {
      const delta = lidar.minYawRad + n * ANGLE_STEP - angle;
      const cross = d * Math.sin(delta);
      const entry = d * Math.cos(delta) - Math.sqrt(Math.max(0, tree.r * tree.r - cross * cross));
      ranges[n] = Math.min(ranges[n], Math.max(0, entry));
    }
  }
  const hits = [], rays = [];
  for (let n = 0; n < lidar.beams; n++) {
    const local = lidar.minYawRad + n * ANGLE_STEP,
      lx = Math.cos(local),
      lz = Math.sin(local);
    const wx = Math.cos(local + pose.yaw),
      wz = Math.sin(local + pose.yaw);
    const incline = wx * slopeX + wz * slopeZ;
    const limit = ranges[n];
    let end = limit,
      kind = limit < RANGE ? 'trunk' : null,
      groundRing = 0;
    const slopes = [0.42, 0.15, 0.055];
    let previousRange = 0,
      previousHeight = height(origin.x, origin.z) - originY;
    // Compare successive observed ground returns, starting at the known scanner
    // mounting offset. Only their endpoints can become grade observations.
    function observeGrade(range, dy) {
      if (range > previousRange && Math.abs(dy - previousHeight) > gradeLimit * (range - previousRange))
        steepReturns.push({ u: range * lx, v: range * lz });
      previousRange = range;
      previousHeight = dy;
    }
    for (let d = 0.6; d <= limit; d += 0.6) {
      const x = origin.x + d * wx,
        z = origin.z + d * wz;
      if (!inside(x, z)) {
        end = d - 0.6;
        kind = null;
        break;
      }
      const relativeGround = height(x, z) - originY;
      const drop = d * incline - relativeGround;
      while (groundRing < slopes.length && drop <= slopes[groundRing] * d) {
        hits.push({ u: d * lx, v: d * lz, dy: relativeGround, kind: 'ground' });
        if (dem || seedMap) observeGrade(d, relativeGround);
        groundRing++;
      }
      if (drop <= 0) {
        end = d;
        kind = 'ground';
        if (dem || seedMap) observeGrade(d, relativeGround);
        break;
      }
    }
    if (kind) {
      const dy =
        (dem || seedMap) && kind === 'ground'
          ? height(origin.x + end * wx, origin.z + end * wz) - originY
          : end * incline;
      hits.push({ u: end * lx, v: end * lz, dy, kind });
    }
    rays.push({ u: end * lx, v: end * lz, trunk: kind === 'trunk' });
  }
  return { origin, hits, rays, steepReturns, tiltGrade: Math.hypot(slopeX, slopeZ) };
}

// Small correlative scan-to-map translation search around an inertial prediction.
const MATCH_SCALE = 5; // 20 cm reference buckets retain distinct trunk surfaces.
const MATCH_WIDTH = WIDTH * MATCH_SCALE;
const matchIndex = (v) => Math.floor((v + HALF) * MATCH_SCALE);
function mapCorrection(estimate, origin, hits, reference) {
  if (!reference.size) return;
  const c = Math.cos(estimate.yaw),
    s = Math.sin(estimate.yaw);
  const trunks = hits
    .filter((p) => p.kind === 'trunk')
    .map((p) => ({ x: origin.x + p.u * c - p.v * s, z: origin.z + p.u * s + p.v * c }));
  if (trunks.length < 5) return;
  let best = Infinity,
    shiftX = 0,
    shiftZ = 0,
    matched = 0;
  for (const dx of [0, -0.08, 0.08])
    for (const dz of [0, -0.08, 0.08]) {
      let sum = 0,
        count = 0;
      for (const p of trunks) {
        const x = p.x + dx,
          z = p.z + dz;
        const row = matchIndex(z),
          col = matchIndex(x);
        let closest = 0.28 ** 2;
        for (let j = row - 1; j <= row + 1; j++)
          for (let i = col - 1; i <= col + 1; i++) {
            const old = reference.get(j * MATCH_WIDTH + i);
            if (old) closest = Math.min(closest, (old.x - x) ** 2 + (old.z - z) ** 2);
          }
        sum += closest;
        if (closest < 0.28 ** 2) count++;
      }
      const score = sum / trunks.length + 0.06 * (dx * dx + dz * dz);
      if (score < best) {
        best = score;
        shiftX = dx;
        shiftZ = dz;
        matched = count;
      }
    }
  if (matched >= 5) {
    estimate.x += shiftX * 0.45;
    estimate.z += shiftZ * 0.45;
  }
}

function project(local, estimate) {
  const c = Math.cos(estimate.yaw),
    s = Math.sin(estimate.yaw);
  return { x: estimate.x + c * local.u - s * local.v, z: estimate.z + s * local.u + c * local.v };
}

const result = (ok, message) => ({ ok, message });
function distanceInMetres(text) {
  if (/^[0-9]/.test(text)) return Number(text);
  const digit = (word) => '零一二三四五六七八九'.indexOf(word.replace('两', '二'));
  const tens = text.split('十');
  if (tens.length === 1) return digit(text);
  return 10 * (tens[0] ? digit(tens[0]) : 1) + (tens[1] ? digit(tens[1]) : 0);
}
// Named road endpoints sit on the existing road. They do not alter seed generation.
const commandLandmarks = landmarks.concat(
  [
    { id: 'westRoad', name: '林道西口', x: seedMap ? landmarks[0].x : -20 },
    { id: 'eastRoad', name: '林道东口', x: seedMap ? landmarks[0].x + 40 : 16 },
  ].map((p) => ({ ...p, z: roadZ(p.x), aliases: [p.name] })),
);
function landmarkFrom(text) {
  const matches = commandLandmarks.filter((p) => p.aliases.some((alias) => text.includes(alias)));
  return matches.length === 1 ? matches[0] : null;
}
export class Mission {
  constructor() {
    this.a = { ...landmarks[0] };
    this.b = { ...landmarks[1] };
    this.reset();
  }
  reset() {
    const yaw = Math.atan2(this.b.z - this.a.z, this.b.x - this.a.x);
    this.pose = { x: this.a.x, z: this.a.z, yaw };
    this.estimate = { ...this.pose };
    this.status = 'ready';
    this.elapsed = 0;
    this.distance = 0;
    this.surfaceDistance = { trail: 0, edge: 0, understory: 0 };
    this.speed = 0;
    this.imuSpeed = 0;
    this.imu = { yawRate: 0, acceleration: 0 };
    this.trail = [{ ...this.pose, y: height(this.a.x, this.a.z) }];
    this.estimateTrail = [{ ...this.trail[0] }];
    this.scan = [];
    this.occupied = new Set();
    this.free = new Set();
    this.inflated = new Set();
    this.reference = new Map();
    this.mapRevision = (this.mapRevision || 0) + 1;
    this.scanClock = 0;
    this.planClock = 0;
    this.plan = [];
    this.bestRemaining = distance(this.pose, this.b);
    this.lastProgress = 0;
    this.message = '已就绪';
    this.observe();
    return result(true, '已回到 A 点并清空本轮轨迹');
  }
  setPoint(which, x, z) {
    if (!['A', 'B'].includes(which) || !inside(x, z)) return result(false, '请选择林区边界内的点');
    const other = which === 'A' ? this.b : this.a;
    if (distance({ x, z }, other) < 1.5) return result(false, '两点至少相距 1.5 m');
    if (
      nearby(x, z, 1.5).some(
        (t) => Math.hypot(x - t.x, z - t.z) < Math.hypot(HALF_LENGTH, HALF_WIDTH) + t.r + 0.15,
      )
    )
      return result(false, '此点靠近树干，请选择有车体净空的位置');
    this[which.toLowerCase()] = { x, z, name: '自选' + which + '点' };
    this.reset();
    return result(true, which + ' 点已更新');
  }
  command(text) {
    const msg = String(text ?? '')
      .trim()
      .replace(/[。！!.]+$/, '');
    if (/(不要|别去|不去|禁止|避开|绕过|途经|经过|沿着)/.test(msg))
      return result(false, '当前支持单一目的地。请明确起点与终点后启动。');
    const relative = msg.match(
      /^(?:请)?(?:从\s*A\s*点)?\s*[向往朝](东北|东南|西北|西南|东|西|南|北)(?:方|边)?\s*(?:前进|行驶|移动|走)?\s*(\d+(?:\.\d+)?|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])\s*(?:米|m)$/i,
    );
    if (relative) {
      const [, direction, amount] = relative;
      const metres = distanceInMetres(amount);
      const east = Number(direction.includes('东')) - Number(direction.includes('西'));
      const south = Number(direction.includes('南')) - Number(direction.includes('北'));
      const component = metres / Math.hypot(east, south);
      const applied = this.setPoint('B', this.a.x + east * component, this.a.z + south * component);
      if (!applied.ok) return applied;
      this.b.name = direction + ' ' + metres + ' m';
      return result(true, (this.a.name || 'A 点') + ' → ' + this.b.name);
    }
    const parts = msg.split(/(?:前往|开往|驶往|走到|到达|抵达|去往|到|去|→|->)/);
    if (parts.length !== 2) return result(false, '请输入“从营地去东侧补给点”或“去林间空地”');
    const from = landmarkFrom(parts[0]),
      to = landmarkFrom(parts[1]);
    const implicitStart =
      /^(?:请|现在|直接|帮我|带我|我们|车辆|Ranger|机器人|出发|导航|移动|开车|行驶|驾驶|带车|\s)*$/i.test(
        parts[0],
      );
    if (!to || (!from && !implicitStart)) return result(false, '未能唯一匹配地标，请使用地图上的地标名称');
    const a = from || this.a;
    if (distance(a, to) < 1.5) return result(false, '起点和终点重合');
    this.a = { ...a };
    this.b = { ...to };
    this.reset();
    return result(true, (a.name || 'A 点') + ' → ' + to.name);
  }
  start() {
    if (this.status === 'arrived' || this.status === 'blocked') return result(false, '请重置后重新启动');
    this.status = 'running';
    this.message = '正在导航';
    return result(true, this.message);
  }
  pause() {
    if (this.status !== 'running') return result(false, '当前没有运行中的任务');
    this.status = 'paused';
    this.message = '已暂停';
    return result(true, this.message);
  }
  observe() {
    const measured = measureLidar(this.pose);
    this.imu.tiltGrade = measured.tiltGrade;
    // Rotate the measured mount offset into estimated yaw. The mapper never
    // ray-clears from the body centre or queries terrain at its estimated pose.
    const dx = measured.origin.x - this.pose.x, dz = measured.origin.z - this.pose.z;
    const c = Math.cos(this.pose.yaw), s = Math.sin(this.pose.yaw);
    const lever = { u: dx * c + dz * s, v: -dx * s + dz * c };
    const est = this.estimate;
    mapCorrection(est, project(lever, est), measured.hits, this.reference);
    const origin = { ...project(lever, est), y: measured.origin.y, yaw: est.yaw };
    this.scanOrigin = origin;
    for (const hit of measured.steepReturns) {
      const p = project(hit, origin);
      if (inside(p.x, p.z)) this.inflated.add(cell(p.x, p.z));
    }
    this.scan = measured.hits.map((p) => ({ ...project(p, origin), y: origin.y + p.dy, kind: p.kind }));
    for (const p of this.scan)
      if (p.kind === 'trunk' && inside(p.x, p.z)) {
        const id = cell(p.x, p.z);
        if (!this.occupied.has(id)) {
          this.occupied.add(id);
          this.free.delete(id);
          for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) this.inflated.add(id + j * WIDTH + i);
        }
        const matchId = matchIndex(p.z) * MATCH_WIDTH + matchIndex(p.x);
        if (!this.reference.has(matchId)) this.reference.set(matchId, { x: p.x, z: p.z });
      }
    for (const ray of measured.rays) {
      const end = project(ray, origin),
        dx = end.x - origin.x,
        dz = end.z - origin.z;
      const steps = Math.ceil(Math.hypot(dx, dz) / 0.65);
      for (let k = 0; k < steps; k++) {
        const x = origin.x + (dx * k) / steps,
          z = origin.z + (dz * k) / steps;
        if (!inside(x, z)) break;
        const id = cell(x, z);
        if (!this.occupied.has(id)) this.free.add(id);
      }
    }
    this.mapRevision++;
    if (this.plan.some((p) => this.inflated.has(cell(p.x, p.z)))) this.planClock = 0;
  }

  // Breadth-first search is confined to previously sighted free cells. A reachable
  // cell nearest B is the next local frontier if B is outside the planning window.
  chooseWaypoint() {
    const start = cell(this.estimate.x, this.estimate.z),
      desired = cell(this.b.x, this.b.z);
    const parent = new Map([[start, -1]]),
      queue = [start],
      s = center(start);
    let best = start,
      bestScore = distance(s, this.b);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      if (id === desired) {
        best = id;
        break;
      }
      for (const [dx, dz] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ]) {
        const next = id + dz * WIDTH + dx;
        if (parent.has(next) || !this.free.has(next) || this.inflated.has(next)) continue;
        if (
          dx &&
          dz &&
          (!this.free.has(id + dx) ||
            !this.free.has(id + dz * WIDTH) ||
            this.inflated.has(id + dx) ||
            this.inflated.has(id + dz * WIDTH))
        )
          continue;
        const p = center(next);
        if (Math.abs(p.x - s.x) > 18 || Math.abs(p.z - s.z) > 18) continue;
        parent.set(next, id);
        queue.push(next);
        const score = distance(p, this.b);
        if (score < bestScore) {
          best = next;
          bestScore = score;
        }
      }
    }
    this.plan = [];
    if (best === start && start !== desired) return false;
    for (let id = best; id !== start; id = parent.get(id)) this.plan.push(center(id));
    this.plan.reverse();
    if (best === desired) this.plan.push({ x: this.b.x, z: this.b.z });
    // Skip early grid stair-steps only when the complete segment is observed and clear.
    let skip = 0;
    for (let i = 1; i < this.plan.length; i++) {
      const p = this.plan[i],
        d = distance(this.estimate, p);
      if (d > 6) break;
      let clear = true;
      for (let k = 1; k <= Math.ceil(d / 0.25); k++) {
        const f = k / Math.ceil(d / 0.25),
          id = cell(
            this.estimate.x + (p.x - this.estimate.x) * f,
            this.estimate.z + (p.z - this.estimate.z) * f,
          );
        if (id !== start && (!this.free.has(id) || this.inflated.has(id))) {
          clear = false;
          break;
        }
      }
      if (!clear) break;
      skip = i;
    }
    this.plan.splice(0, skip);
    return this.plan.length > 0;
  }
  update(dt) {
    if (this.status !== 'running' || !Number.isFinite(dt) || dt <= 0) return;
    let left = Math.min(dt, 0.5);
    while (left > 1e-8 && this.status === 'running') {
      const step = Math.min(left, 0.05);
      this.step(step);
      left -= step;
    }
  }
  step(dt) {
    if (distance(this.estimate, this.b) < 0.6) {
      this.status = 'arrived';
      this.message = '估计位置已进入 0.6 m 到点范围';
      this.speed = 0;
      this.recordTrail();
      return;
    }
    if (dem || seedMap) {
      if (this.imu.tiltGrade > gradeLimit) return this.stopBlocked('车载倾角观测超过 15° 浏览器通行限制');
      const remaining = distance(this.estimate, this.b);
      if (remaining < this.bestRemaining - 0.8) {
        this.bestRemaining = remaining;
        this.lastProgress = this.elapsed;
      }
      if (this.elapsed - this.lastProgress > 40)
        return this.stopBlocked('连续 40 s 未向目标取得进展，结束本轮探索');
    }
    this.elapsed += dt;
    this.planClock -= dt;
    while (this.plan.length && distance(this.estimate, this.plan[0]) < 0.36) this.plan.shift();
    if (this.planClock <= 0 || !this.plan.length) {
      if (!this.chooseWaypoint()) return this.stopBlocked('观测图上暂无可达前沿');
      this.planClock = 1.2;
    }
    const p = this.plan[0],
      yaw = Math.atan2(p.z - this.estimate.z, p.x - this.estimate.x);
    const turn = clamp(wrap(yaw - this.estimate.yaw) / 0.4, -1.05, 1.05);
    const old = this.speed;
    const target =
      clamp(distance(this.estimate, this.b) * 0.9, 0.22, 1.4) *
      Math.max(0, Math.cos(wrap(yaw - this.estimate.yaw))) ** 3;
    this.speed += clamp(target - old, -1.6 * dt, 0.95 * dt);
    const heading = this.pose.yaw + (turn * dt) / 2,
      length = this.speed * dt;
    const x = this.pose.x + Math.cos(heading) * length,
      z = this.pose.z + Math.sin(heading) * length;
    const endYaw = wrap(this.pose.yaw + turn * dt);
    if (!inside(x, z) || atTree(x, z, endYaw)) return this.stopBlocked('车体包络触及边界或树干');
    this.pose = { x, z, yaw: endYaw };
    this.distance += length;
    this.surfaceDistance[surfaces(x, z)] += length;
    this.imu.yawRate = turn + 0.00025 * Math.sin(this.elapsed * 0.8);
    this.imu.acceleration = (this.speed - old) / dt + 0.0007 * Math.sin(this.elapsed * 0.4);
    this.imuSpeed = clamp(this.imuSpeed + this.imu.acceleration * dt, 0, 1.45);
    const estimatedYaw = this.estimate.yaw + (this.imu.yawRate * dt) / 2;
    this.estimate.x += this.imuSpeed * dt * Math.cos(estimatedYaw);
    this.estimate.z += this.imuSpeed * dt * Math.sin(estimatedYaw);
    this.estimate.yaw = wrap(this.estimate.yaw + this.imu.yawRate * dt);
    if (distance(this.trail.at(-1), this.pose) > 0.28) this.recordTrail();
    this.scanClock += dt;
    if (this.scanClock >= 0.25) {
      this.scanClock %= 0.25;
      this.observe();
    }
  }
  recordTrail() {
    this.trail.push({ ...this.pose, y: height(this.pose.x, this.pose.z) });
    this.estimateTrail.push({ ...this.estimate, y: height(this.estimate.x, this.estimate.z) });
  }
  stopBlocked(message) {
    this.speed = 0;
    this.status = 'blocked';
    this.message = message;
    this.recordTrail();
  }
}
