// Synthetic service-road network and separate permitted forestry plot.
// Stationing is measured on a sampled route. Layout is for the renderer,
// scene setup, ideal observation generator and independent trip scoring.
import { makeSeedMap } from './seed-map.js';

export const expeditionSeed = '月岳山-长线41';
export function makeExpedition(input = new URLSearchParams()) {
  const params = new URLSearchParams(input);
  const customSeed = !!params.get('seed')?.trim();
  params.set('seed', params.get('seed')?.trim() || expeditionSeed);
  if (!['large', 'xl', 'giant', 'auto'].includes(params.get('size')))
    params.set('size', customSeed ? 'auto' : 'giant');
  params.set('relief', params.get('relief') === 'valley' ? 'valley' : 'woraksan');
  const base = makeSeedMap(params);
  const { profile, width } = base,
    { roadPhase: p, ridgePhase: q } = profile;
  const startX = -width * 0.46,
    endX = width * 0.46,
    k = (2 * Math.PI) / width;
  // Local campsite S-bend on top of valley-scale switchbacks.
  function campBend(x) {
    const d = x - startX,
      weight = 1.9 * Math.exp(-(((d - 24) / 23) ** 2));
    return weight * Math.sin(d / 6.2);
  }
  function campBendSlope(x) {
    const d = x - startX,
      w = 1.9 * Math.exp(-(((d - 24) / 23) ** 2));
    return w * (Math.cos(d / 6.2) / 6.2 - ((2 * (d - 24)) / 23 ** 2) * Math.sin(d / 6.2));
  }
  function centerZ(x) {
    return (
      width * (0.102 * Math.sin(3 * k * x + p) + 0.032 * Math.sin(6 * k * x - q)) +
      4.3 * Math.sin(x / 45 + p) +
      1.4 * Math.sin(x / 18 - q) +
      campBend(x)
    );
  }
  function slope(x) {
    return (
      width * k * (0.306 * Math.cos(3 * k * x + p) + 0.192 * Math.cos(6 * k * x - q)) +
      (4.3 / 45) * Math.cos(x / 45 + p) +
      (1.4 / 18) * Math.cos(x / 18 - q) +
      campBendSlope(x)
    );
  }
  const n = Math.ceil(endX - startX),
    step = (endX - startX) / n;
  const arc = new Float64Array(n + 1);
  let previous = centerZ(startX);
  for (let i = 1; i <= n; i++) {
    const z = centerZ(startX + i * step);
    arc[i] = arc[i - 1] + Math.hypot(step, z - previous);
    previous = z;
  }
  const routeLengthM = arc[n];
  function stationAtX(x) {
    const t = Math.max(0, Math.min(n, (x - startX) / step)),
      i = Math.min(n - 1, Math.floor(t));
    return arc[i] + (t - i) * (arc[i + 1] - arc[i]);
  }
  function xAtStation(s) {
    const t = Math.max(0, Math.min(routeLengthM, s));
    let lo = 0,
      hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arc[mid] <= t) lo = mid;
      else hi = mid;
    }
    return startX + step * (lo + (t - arc[lo]) / (arc[hi] - arc[lo]));
  }
  function pointAtX(x, lateralM = 0) {
    const g = slope(x),
      norm = Math.hypot(1, g);
    return { x: x - (g * lateralM) / norm, z: centerZ(x) + lateralM / norm };
  }
  const pointAt = (s, lateralM = 0) => pointAtX(xAtStation(s), lateralM);
  // Nearest point near the service road. Tangent-plane iteration converges
  // quickly for the vehicle envelope and nearby front-sensor returns.
  function projectedX(x, z) {
    let t = x;
    for (let i = 0; i < 4; i++) {
      const g = slope(t);
      t -= (t - x + g * (centerZ(t) - z)) / (1 + g * g);
    }
    return t;
  }
  const stationAt = (x, z) => stationAtX(projectedX(x, z));
  const specs = [
    [0, 'camp', '西营地窄铺装', 1.8],
    [0.014, 'gravel', '谷口碎石接驳', 3.2],
    [0.08, 'forest', '溪谷林道', 3.8],
    [0.216, 'ridge', '西侧盘山坡道', 3.0],
    [0.335, 'forest', '针阔混交林', 4.1],
    [0.462, 'gravel', '样地路口碎石带', 3.1],
    [0.549, 'ridge', '东岭折返坡道', 2.8],
    [0.722, 'forest', '背阴林道', 4.0],
    [0.879, 'gravel', '东谷补给通道', 3.3],
    [0.976, 'camp', '补给营地窄铺装', 2],
  ];
  const segments = specs.map(([fraction, kind, name, breadth], i) => {
    const jitter = i > 0 && i < specs.length - 1 ? 0.0025 * Math.sin(q + i * 2.4) : 0;
    const startM = (fraction + jitter) * routeLengthM;
    const widthM = kind === 'camp' ? breadth : breadth + 0.18 * Math.sin(p + i * 4.1);
    return {
      id: 'section' + i,
      kind,
      name,
      widthM,
      startM,
      startX: xAtStation(startM),
      access: kind === 'camp' ? 'paved-only' : 'service-road',
    };
  });
  segments.forEach((sec, i) => {
    sec.endM = segments[i + 1]?.startM ?? routeLengthM;
    sec.endX = segments[i + 1]?.startX ?? endX;
  });
  function sectionAtX(x) {
    for (let i = 1; i < segments.length; i++) if (x < segments[i].startX) return segments[i - 1];
    return segments.at(-1);
  }
  const segmentAt = (s) => sectionAtX(xAtStation(s));
  function clearance(x, z) {
    // Fast, local tangent distance in the synthetic scanner. Within the narrow
    // road this agrees closely with the projection used by the independent score.
    return sectionAtX(x).widthM / 2 - Math.abs(z - centerZ(x)) / Math.hypot(1, slope(x));
  }
  function scoredClearance(x, z) {
    const t = projectedX(x, z);
    return sectionAtX(t).widthM / 2 - Math.hypot(x - t, z - centerZ(t));
  }
  function station(id, name, s, aliases = []) {
    return { id, name, stationM: s, access: 'service-road', ...pointAt(s), aliases: [name, ...aliases] };
  }
  const landmarks = [
    station('camp', '西侧营地', 0, ['营地入口', '营地', '起点']),
    station('supply', '跨区东侧补给点', routeLengthM, ['跨区补给点', '东侧补给点', '补给站', '投递点', '补给']),
  ];
  const stops = [
    ['gate', '营地检查站', Math.min(40, segments[0].endM / 2), ['检查站']],
    ['brook', '溪口转运站', segments[2].startM + 12, ['溪口']],
    ['ridge', '西岭观察台', segments[3].startM + 18, ['观察台']],
    ['woodGate', '林务入口', segments[5].startM + 25, ['林务站']],
    ['pass', '东岭垭口', segments[6].startM + 25, ['垭口']],
    ['east', '东谷驿站', segments[8].startM + 14, ['驿站']],
  ];
  for (const [id, name, s, aliases] of stops) landmarks.push(station(id, name, s, aliases));
  const extraNames = ['松林水站', '巡护小屋', '溪谷测站', '北坡堆场', '东林驿点', '山地气象站', '跨谷维修点'];
  const extraCount = profile.seedHash % 8;
  for (let i = 0; i < extraCount; i++) {
    const t = 0.1 + 0.78 * ((i + 0.5 + 0.3 * Math.sin(p + i * 1.7)) / extraCount);
    landmarks.push(station('depot' + i, extraNames[i], t * routeLengthM));
  }
  const gate = landmarks.find((v) => v.id === 'woodGate'),
    forestrySide = profile.seedHash & 1 ? 1 : -1;
  const plotCenter = pointAt(gate.stationM, forestrySide * 19),
    plotGoal = pointAt(gate.stationM + 9, forestrySide * 34);
  const woodland = { ...plotCenter, radiusM: 30, access: 'forestry-only', stationM: gate.stationM };
  landmarks.push({
    id: 'woodPlot',
    name: '获准林下样地',
    ...plotGoal,
    stationM: gate.stationM,
    access: 'forestry-only',
    aliases: ['获准林下样地', '林下样地', '林务样地'],
  });
  const pads = [
    [1.2, -5.3, 7, 4.5],
    [12, 5.2, 6.5, 4.4],
    [gate.stationM, -5.3, 7, 4.5],
    [routeLengthM - 7, 5.6, 6.5, 4.5],
  ].map(([s, d, lengthM, widthM]) => ({
    ...pointAt(s, d),
    lengthM,
    widthM,
    yaw: Math.atan(slope(xAtStation(s))),
  }));
  // Decorated side roads terminate at operating sites. The through-run never
  // acquires blanket off-road permission at a turnoff.
  const branches = [2, 3, 6, 8].map((i, j) => {
    const x = segments[i].startX,
      z = centerZ(x),
      side = j % 2 ? 1 : -1;
    return {
      x,
      z,
      endX: x + 0.04 * width * Math.sin(p + j),
      endZ: z + side * width * (0.05 + 0.02 * Math.sin(q + j)),
    };
  });
  // Denser stands cluster beside the forest and ridge sections. Cache whole
  // world-aligned tiles so the renderer and each scan see identical stems.
  const forestTiles = new Map();
  function treeFits(tree, extraMargin) {
    if (roadDistance(tree.x, tree.z) < sectionAtX(tree.x).widthM / 2 + tree.r + extraMargin) return false;
    if (landmarks.some((p) => Math.hypot(p.x - tree.x, p.z - tree.z) < 2)) return false;
    return !pads.some((p) => Math.abs(p.x - tree.x) < p.lengthM && Math.abs(p.z - tree.z) < p.widthM);
  }
  function tileTrees(i, j) {
    const key = i + ',' + j;
    if (forestTiles.has(key)) return forestTiles.get(key);
    const trees = [];
    for (let k = 0; k < 64; k++) {
      let state =
        profile.seedHash ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k + 1, 83492791);
      const next = () => {
        state = (Math.imul(1664525, state) + 1013904223) | 0;
        return (state >>> 0) / 4294967296;
      };
      const x = i * 64 + ((k % 8) + 0.15 + 0.7 * next()) * 8,
        z = j * 64 + (Math.floor(k / 8) + 0.15 + 0.7 * next()) * 8;
      const kind = sectionAtX(x).kind;
      if (Math.abs(x) > width / 2 || Math.abs(z) > width / 2 || (kind !== 'forest' && kind !== 'ridge'))
        continue;
      if (next() > (kind === 'forest' ? 0.74 : 0.38)) continue;
      const tree = {
        x,
        z,
        r: 0.11 + 0.12 * next(),
        h: 5 + 7 * next(),
        kind: next() < profile.pineRatio ? 'pine' : 'broadleaf',
        seed: next(),
      };
      if (treeFits(tree, 2)) trees.push(tree);
    }
    if (forestTiles.size >= 256) forestTiles.delete(forestTiles.keys().next().value);
    forestTiles.set(key, trees);
    return trees;
  }
  function treesIn(x, z, r) {
    const trees = base.treesIn(x, z, r).filter((t) => treeFits(t, 0.65));
    for (let j = Math.floor((z - r) / 64); j <= Math.floor((z + r) / 64); j++)
      for (let i = Math.floor((x - r) / 64); i <= Math.floor((x + r) / 64); i++)
        for (const tree of tileTrees(i, j))
          if ((tree.x - x) ** 2 + (tree.z - z) ** 2 <= r * r) trees.push(tree);
    return trees;
  }
  function roadDistance(x, z) {
    let d = Math.abs(z - centerZ(x)) / Math.hypot(1, slope(x));
    for (const b of branches) {
      const dx = b.endX - b.x,
        dz = b.endZ - b.z;
      const t = Math.max(0, Math.min(1, ((x - b.x) * dx + (z - b.z) * dz) / (dx * dx + dz * dz)));
      d = Math.min(d, Math.hypot(x - b.x - t * dx, z - b.z - t * dz) + 0.7);
    }
    return d;
  }
  // Warp the mountain relief's valley into the course of this service road.
  function terrainHeight(x, z) {
    const valleyZ = centerZ(x),
      offset = z - valleyZ;
    const mountain = base.height(x, offset + base.roadZ(x));
    // A graded service-road formation blends into the mountain embankment.
    // Keep at least two terrain-grid cells on each side to resolve the bed on
    // the overview mesh. Natural grades remain outside the formation.
    const d = Math.abs(offset) / Math.hypot(1, slope(x));
    const formation = Math.max(7, (width / 512) * 2.6);
    const blend = Math.max(0, Math.min(1, (d - formation) / formation));
    const smooth = blend * blend * (3 - 2 * blend);
    const roadBed =
      225 +
      profile.valleyGrade * x +
      3.1 * Math.sin(x / 80 + q) +
      1.5 * Math.sin(x / 42 - p) +
      (0.025 * offset) / Math.hypot(1, slope(x));
    return roadBed * (1 - smooth) + mountain * smooth;
  }
  return {
    version: 1,
    seed: profile.seed,
    size: profile.size,
    width,
    profile,
    routeLengthM,
    startX,
    endX,
    centerZ,
    roadZ: centerZ,
    slope,
    pointAt,
    pointAtX,
    stationAt,
    stationAtX,
    segments,
    segmentAt,
    sectionAtX,
    roadWidthAt: (x) => sectionAtX(x).widthM,
    clearance,
    scoredClearance,
    roadDistance,
    landmarks,
    woodland,
    pads,
    branches,
    terrainHeight,
    height: terrainHeight,
    treesIn,
  };
}
