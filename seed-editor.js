import { makeExpedition } from './expedition.js';
import { makeSeedMap, sizes } from './seed-map.js';

const $ = (id) => document.getElementById(id);
const season = { spring: '春季', summer: '夏季', autumn: '秋季', winter: '冬季' };
const weather = { clear: '晴朗', overcast: '阴天', fog: '雾', rain: '雨', snow: '降雪' };
export const formatArea = (p) =>
  sizes[p.size].label + ' · ' + ((p.width * p.width) / 1e6).toFixed(2) + ' km²';
export function climateLabel(p) {
  const minutes = Math.round(p.lightHour * 60);
  return (
    season[p.season] +
    ' · ' +
    weather[p.weather] +
    ' · ' +
    Math.floor(minutes / 60) +
    ':' +
    String(minutes % 60).padStart(2, '0')
  );
}

// This atlas is for the operator. The vehicle navigator receives only its local observations.
export function paintSeedTerrain(canvas, map) {
  const ctx = canvas.getContext('2d'),
    n = canvas.width,
    step = map.width / n,
    half = map.width / 2;
  const data = ctx.createImageData(n, n),
    p = map.profile;
  const base =
    p.season === 'winter' ? [105, 126, 123] : p.season === 'autumn' ? [107, 112, 72] : [72, 101, 76];
  let prev = new Float32Array(n),
    row = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const z = (j + 0.5) * step - half;
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * step - half,
        h = map.height(x, z),
        west = i ? row[i - 1] : h,
        north = j ? prev[i] : h;
      const shade = Math.max(-33, Math.min(32, (50 * (h - west + 0.9 * (h - north))) / step));
      const contour = Math.floor(h / (map.width / 100)) !== Math.floor(north / (map.width / 100)) ? 10 : 0;
      row[i] = h;
      const k = (i + j * n) * 4;
      for (let c = 0; c < 3; c++) data.data[k + c] = base[c] + shade + contour;
      data.data[k + 3] = 255;
    }
    [row, prev] = [prev, row];
  }
  ctx.putImageData(data, 0, 0);
  const at = (v) => (v + half) / step;
  ctx.strokeStyle = '#d2c899';
  ctx.lineWidth = Math.max(1.35, p.roadWidth / step);
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const z = at(map.roadZ(i * step - half));
    if (!i) ctx.moveTo(i, z);
    else ctx.lineTo(i, z);
  }
  ctx.stroke();
  ctx.lineWidth = Math.max(1, (p.roadWidth * 0.64) / step);
  ctx.beginPath();
  for (const b of map.branches) {
    ctx.moveTo(at(b.x), at(b.z));
    ctx.lineTo(at(b.endX), at(b.endZ));
  }
  ctx.stroke();
}

function drawPreview(map) {
  const canvas = $('seedPreview'),
    ctx = canvas.getContext('2d');
  paintSeedTerrain(canvas, map);
  const scale = canvas.width / map.width,
    half = canvas.width / 2;
  for (const place of [...map.landmarks.slice(2), ...map.landmarks.slice(0, 2)]) {
    const x = place.x * scale + half,
      z = place.z * scale + half;
    const symbol = place.id === 'camp' ? 'A' : place.id === 'supply' ? 'B' : '';
    ctx.fillStyle = symbol === 'A' ? '#d4ef91' : symbol === 'B' ? '#ffc079' : '#d4e0cb';
    ctx.strokeStyle = '#253627';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, z, symbol ? 8 : 3.5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    if (symbol) {
      ctx.fillStyle = '#152015';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(symbol, x, z + 4);
    }
  }
}
export function setupSeedEditor(current, initialMode = 'seeded') {
  let mode = initialMode;
  const modal = $('seedModal'),
    input = $('seedText'),
    size = $('seedSize'),
    relief = $('seedRelief');
  input.value = current?.profile.seed || '月岳山-长线41';
  const query = new URLSearchParams(location.search);
  size.value = current && Object.hasOwn(sizes, query.get('size')) ? query.get('size') : (mode === 'expedition' ? (current?.profile.size || 'giant') : 'auto');
  relief.value = current?.profile.reliefSource || 'valley';
  let timer;
  const params = () => {
    const value = new URLSearchParams({ terrain: mode, seed: input.value.trim(), size: size.value });
    if (mode === 'expedition' || relief.value === 'woraksan') value.set('relief', relief.value);
    return value;
  };
  function preview() {
    clearTimeout(timer);
    const valid = Boolean(input.value.trim());
    $('loadSeed').disabled = !valid;
    if (!valid) {
      $('seedProfile').replaceChildren();
      const canvas = $('seedPreview');
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const map = mode === 'expedition' ? makeExpedition(params()) : makeSeedMap(params()),
      p = map.profile,
      [a, b] = map.landmarks;
    let roadLength = 0,
      previous = a;
    for (let i = 1; i <= 256; i++) {
      const x = a.x + ((b.x - a.x) * i) / 256,
        z = map.roadZ(x);
      roadLength += Math.hypot(x - previous.x, z - previous.z);
      previous = { x, z };
    }
    let min = Infinity,
      max = -Infinity;
    for (let j = 0; j <= 32; j++)
      for (let i = 0; i <= 32; i++) {
        const h = map.height((i / 32 - 0.5) * map.width, (j / 32 - 0.5) * map.width);
        min = Math.min(min, h);
        max = Math.max(max, h);
      }
    const rows = [
      ['范围', formatArea(p)],
      ['天气 / 光照', climateLabel(p)],
      ['风速 / 风向', p.wind + ' m/s · ' + p.windDirection + '°'],
      ['地形起伏', Math.round(max - min) + ' m（采样高差）'],
      ['主路 / 支路', p.roadWidth + ' m 宽 · ' + map.branches.length + ' 条支路'],
      ['树距 / 针叶比例', p.treeSpacing + ' m · ' + Math.round(p.pineRatio * 100) + '%'],
      [
        '站点 / 营地至补给点',
        map.landmarks.length + ' 处 · 沿主路 ' + ((map.routeLengthM ?? roadLength) / 1000).toFixed(2) + ' km',
      ],
    ];
    $('seedProfile').replaceChildren(
      ...rows.map(([key, value]) => {
        const row = document.createElement('div'),
          dt = document.createElement('dt'),
          dd = document.createElement('dd');
        dt.textContent = key;
        dd.textContent = value;
        row.append(dt, dd);
        return row;
      }),
    );
    $('seedPreview').nextElementSibling.textContent =
      p.reliefSource === 'woraksan'
        ? '合成山形 · 地形参考 Mapzen · USGS / NASA / NGA · A 营地 / B 补给点'
        : '北向上 · 米制合成地形 · A 营地 / B 东侧补给点';
    drawPreview(map);
  }
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(preview, 110);
  };
  size.onchange = relief.onchange = preview;
  $('rollSeed').onclick = () => {
    const values = crypto.getRandomValues(new Uint32Array(2));
    input.value = '林区-' + Array.from(values, (v) => v.toString(36)).join('-');
    preview();
  };
  for (const button of modal.querySelectorAll('[data-seed]'))
    button.onclick = () => {
      input.value = button.dataset.seed;
      size.value = 'auto';
      preview();
    };
  $('seedForm').onsubmit = (e) => {
    e.preventDefault();
    if (input.value.trim()) location.assign(location.pathname + '?' + params());
  };
  return (choice = initialMode) => {
    mode = choice;
    $('seedTitle').textContent = mode === 'expedition' ? '生成长里程地图' : '生成种子森林';
    preview();
    modal.showModal();
  };
}
