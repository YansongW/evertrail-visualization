import { makeWoraksanRelief } from './seeded-relief.js';
// Version 1. Separate random streams keep trees independent of viewing order and tile eviction.
export const sizes = {
  large: { label: '大', metres: 1024 },
  xl: { label: '超大', metres: 3072 },
  giant: { label: '巨无霸', metres: 8192 },
};
const TAU = 2 * Math.PI;
function hash(text) {
  let h = 2166136261;
  for (const byte of new TextEncoder().encode(text)) h = Math.imul(h ^ byte, 16777619);
  return h >>> 0;
}
function sequence(state) {
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (rng, a, b) => a + (b - a) * rng();
const pick = (rng, items) => items[Math.floor(rng() * items.length)];
const rounded = (n, p = 1) => Number(n.toFixed(p));

export function makeSeedMap(params) {
  const seed = (params.get('seed') || '月岳山-01').trim().normalize('NFC').slice(0, 64) || '月岳山-01';
  const seedHash = hash('EverTrail/forest-v1/' + seed);
  const rng = sequence(seedHash);
  const auto = pick(rng, Object.keys(sizes));
  const requested = params.get('size') || 'auto';
  const size = Object.hasOwn(sizes, requested) ? requested : auto;
  const width = sizes[size].metres,
    half = width / 2;
  const season = pick(rng, ['spring', 'summer', 'autumn', 'winter']);
  const weather = pick(
    rng,
    season === 'winter' ? ['clear', 'overcast', 'fog', 'snow'] : ['clear', 'overcast', 'fog', 'rain'],
  );
  const profile = {
    version: 1,
    reliefSource: params.get('relief') === 'woraksan' ? 'woraksan' : 'valley',
    seed,
    seedHash,
    size,
    width,
    season,
    weather,
    lightHour: rounded(between(rng, 6.1, 18.6)),
    wind: rounded(between(rng, 0.5, 10.5)),
    windDirection: Math.floor(rng() * 360),
    roadWidth: rounded(between(rng, 2.9, 8.1)),
    pineRatio: rounded(between(rng, 0.23, 0.79), 2),
    understory: rounded(between(rng, 0.45, 1.75), 2),
    treeSpacing: rounded(between(rng, 4.9, 9.8)),
    treeHeight: rounded(between(rng, 9.4, 17.5)),
    relief: rounded(between(rng, 0.04, 0.16), 3),
    roadPhase: between(rng, 0, TAU),
    ridgePhase: between(rng, 0, TAU),
    windPhase: between(rng, 0, TAU),
    canopyVariation: rounded(between(rng, 0.23, 0.64), 2),
    bend: rounded(between(rng, 0.035, 0.1), 3),
    valleyGrade: rounded(between(rng, -0.038, 0.038), 3),
  };
  const phase = profile.roadPhase;
  const amp = width * profile.bend,
    wave = width * between(rng, 0.105, 0.24),
    offset = width * between(rng, -0.07, 0.07);
  function roadZ(x) {
    return offset + amp * Math.sin(x / wave + phase) + 0.22 * amp * Math.sin((x / wave) * 2.7 - phase);
  }
  function roadSlope(x) {
    return (amp / wave) * (Math.cos(x / wave + phase) + 0.594 * Math.cos((x / wave) * 2.7 - phase));
  }
  const branches = [];
  const branchCount = 2 + Math.floor(rng() * 4) + (size === 'giant' ? 3 : 0);
  for (let i = 0; i < branchCount; i++) {
    const x = width * (-0.42 + (0.84 * (i + 0.25 + 0.5 * rng())) / branchCount),
      z = roadZ(x);
    const endZ = z + (i % 2 ? 1 : -1) * width * between(rng, 0.11, 0.3);
    branches.push({ x, z, endX: x + width * between(rng, -0.08, 0.08), endZ });
  }
  function roadDistance(x, z) {
    let best = Math.abs(z - roadZ(x)) / Math.hypot(1, roadSlope(x));
    for (const b of branches) {
      const dx = b.endX - b.x,
        dz = b.endZ - b.z;
      const t = Math.max(0, Math.min(1, ((x - b.x) * dx + (z - b.z) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - b.x - t * dx, z - b.z - t * dz) + profile.roadWidth * 0.18);
    }
    return best;
  }
  const highlandHeight =
    profile.reliefSource === 'woraksan'
      ? makeWoraksanRelief({ seedHash, width, roadZ, profile })
      : (x, z) => {
          const q = profile.ridgePhase,
            lateral = (z - roadZ(x)) / width;
          return (
            width *
            profile.relief *
            (0.65 + 0.24 * Math.sin((x / width) * 14 + q) + 0.11 * Math.sin((z / width) * 29 - q)) *
            (1 - Math.exp(-((lateral / 0.21) ** 2)))
          );
        };
  function height(x, z) {
    const q = profile.ridgePhase,
      highlands = highlandHeight(x, z);
    return (
      225 +
      profile.valleyGrade * x +
      highlands +
      4.2 * Math.sin(x / 72 + q) * Math.sin(z / 101 + phase) +
      0.65 * Math.sin(x / 19 + z / 15 + q)
    );
  }
  const campX = width * between(rng, -0.36, -0.23),
    supplyX = width * between(rng, 0.15, 0.37);
  const campZ = roadZ(campX);
  const place = (id, name, x, z, aliases = []) => ({
    id,
    name,
    x: rounded(x, 2),
    z: rounded(z, 2),
    aliases: [name, ...aliases],
  });
  const landmarks = [
    place('camp', '营地', campX, campZ, ['营区', '露营地', '帐篷']),
    place('supply', '东侧补给点', supplyX, roadZ(supplyX), ['补给', '东站']),
    place('clearing', '林间空地', campX + between(rng, 26, 64), campZ - between(rng, 32, 75), [
      '空地',
      '草甸',
    ]),
    place('ridge', '北坡观景台', between(rng, -0.25, 0.25) * width, -width * between(rng, 0.25, 0.43), [
      '北坡',
      '观景台',
    ]),
    place('stream', '溪谷入口', between(rng, -0.1, 0.33) * width, width * between(rng, 0.16, 0.32), [
      '溪谷',
      '溪边',
    ]),
  ];
  const names = [
    '林务站',
    '测候站',
    '木材堆场',
    '山口营位',
    '护林小屋',
    '观测塔',
    '西山岗',
    '谷口驿站',
    '山脊平台',
    '南坡站',
    '水文站',
    '样地入口',
    '溪口棚屋',
    '松林岗',
    '林缘补水点',
    '落叶谷地',
  ];
  const extraCount = 2 + Math.floor(rng() * 5) + (size === 'xl' ? 3 : size === 'giant' ? 7 : 0);
  for (let i = 0; i < extraCount; i++) {
    let x, z;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (attempt === 0 && i < branches.length) {
        x = branches[i].endX;
        z = branches[i].endZ;
      } else {
        x = between(rng, -0.44, 0.44) * width;
        z = between(rng, -0.44, 0.44) * width;
      }
      if (!landmarks.some((p) => Math.hypot(x - p.x, z - p.z) < width * 0.045)) break;
    }
    landmarks.push(place('station' + i, names[i], x, z));
  }
  const treeCache = new Map(),
    tile = 64,
    n = Math.round(tile / profile.treeSpacing),
    step = tile / n;
  function tileTrees(i, j) {
    const key = i + ',' + j;
    if (treeCache.has(key)) return treeCache.get(key);
    const rand = sequence(seedHash ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663)),
      trees = [];
    for (let v = 0; v < n; v++)
      for (let u = 0; u < n; u++) {
        const x = i * tile + step * (u + 0.08 + 0.84 * rand()),
          z = j * tile + step * (v + 0.08 + 0.84 * rand());
        const thinning =
          0.15 + (profile.canopyVariation * (1 + Math.sin(x / 83 + phase) * Math.sin(z / 89))) / 2;
        if (
          rand() < thinning ||
          Math.abs(x) > half ||
          Math.abs(z) > half ||
          roadDistance(x, z) < profile.roadWidth / 2 + 0.75
        )
          continue;
        if (landmarks.some((p) => Math.hypot(p.x - x, p.z - z) < (p.id === 'clearing' ? 8 : 5))) continue;
        trees.push({
          x,
          z,
          r: between(rand, 0.14, 0.45),
          h: profile.treeHeight * between(rand, 0.6, 1.35),
          kind: rand() < profile.pineRatio ? 'pine' : 'broadleaf',
          seed: rand(),
        });
      }
    if (treeCache.size >= 256) treeCache.delete(treeCache.keys().next().value);
    treeCache.set(key, trees);
    return trees;
  }
  function treesIn(x, z, radius) {
    const trees = [],
      r2 = radius * radius;
    for (let j = Math.floor((z - radius) / tile); j <= Math.floor((z + radius) / tile); j++)
      for (let i = Math.floor((x - radius) / tile); i <= Math.floor((x + radius) / tile); i++)
        for (const t of tileTrees(i, j)) if ((t.x - x) ** 2 + (t.z - z) ** 2 <= r2) trees.push(t);
    return trees;
  }
  return { width, profile, landmarks, roadZ, roadDistance, height, branches, treesIn };
}
