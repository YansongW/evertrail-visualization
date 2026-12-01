import { setupAtlasControls } from './atlas-controls.js';
import { setupSeedEditor, climateLabel, formatArea } from './seed-editor.js';
import { Mission, world } from './model.js';
import { Atlas, ObservedMap } from './maps.js';
const $ = (id) => document.getElementById(id);
const mission = new Mission({ frontOnly: document.documentElement.dataset.edition === 'public' });
const atlas = new Atlas($('atlas'), world),
  observed = new ObservedMap($('observed'), world);
setupAtlasControls(atlas, mission, () => atlas.draw(mission));
let scene,
  pick = null,
  atlasMode = false,
  rendered = 0,
  sampleStart = performance.now(),
  frameTime = 0,
  nextUi = 0;
let sceneError = '',
  redrawAtlas = true,
  priorState = mission.status;
const stateName = {
  ready: '待启动',
  running: '导航中',
  paused: '已暂停',
  arrived: '已到达',
  blocked: '受阻',
};
const show = (value) => {
  $('message').textContent = value?.message || value;
};
function chooseTab(map) {
  atlasMode = map;
  $('tab3d').setAttribute('aria-pressed', String(!map));
  $('tabMap').setAttribute('aria-pressed', String(map));
  $('forest').hidden = map;
  $('atlas').hidden = !map;
  $('viewbar').hidden = map;
  $('viewportNote').textContent = pick
    ? '点击可通行位置设置 ' + pick + ' 点'
    : map
      ? '完整场景地形 · 选择 A 或 B 后点击地图'
      : $('camera').value === 'overview' && world.seedMap
        ? '高空地貌 · 概化林冠与路网'
        : '拖动旋转 · 滚轮缩放';
  if (map) atlas.draw(mission);
  redrawAtlas = true;
  resetFPS();
}
function select(which) {
  pick = which;
  chooseTab(true);
  show('点击地图设置 ' + which + ' 点，成功后将重置本轮任务。');
}
function picked(x, z) {
  if (!pick) return;
  const r = mission.setPoint(pick, x, z);
  show(r);
  if (r.ok) {
    pick = null;
    chooseTab(atlasMode);
    sync();
  }
}
$('atlas').onclick = (e) => {
  const p = atlas.point(e);
  if (p) picked(p.x, p.z);
};
$('chooseA').onclick = () => select('A');
$('chooseB').onclick = () => select('B');
$('tabMap').onclick = () => chooseTab(true);
$('tab3d').onclick = () => {
  if (sceneError) {
    show(sceneError);
    return;
  }
  chooseTab(false);
};
$('taskForm').onsubmit = (e) => {
  e.preventDefault();
  const r = mission.command($('instruction').value);
  show(r);
  if (r.ok) {
    pick = null;
    chooseTab(atlasMode);
    sync();
  }
};
for (const button of document.querySelectorAll('[data-task]')) {
  button.onclick = () => {
    $('instruction').value = button.dataset.task;
    $('taskForm').requestSubmit();
  };
}
$('run').onclick = () => {
  const r = mission.status === 'running' ? mission.pause() : mission.start();
  show(r);
  sync();
};
$('reset').onclick = () => {
  pick = null;
  show(mission.reset());
  chooseTab(atlasMode);
  sync();
};
$('camera').onchange = (e) => {
  scene?.setView(e.target.value);
  if (!atlasMode) chooseTab(false);
};
$('cloud').onchange = (e) => scene?.setPointCloud(e.target.checked);
$('sources').onclick = () => $('sourceModal').showModal();
for (const b of document.querySelectorAll('.close')) b.onclick = () => b.closest('dialog').close();
if ($('ros')) await import('./workstation-controls.js');
const fmtClock = (s) =>
  Math.floor(s / 60)
    .toString()
    .padStart(2, '0') +
  ':' +
  Math.floor(s % 60)
    .toString()
    .padStart(2, '0');
function sync() {
  const m = mission;
  $('status').textContent = stateName[m.status];
  $('run').textContent =
    m.status === 'running' ? 'Ⅱ　暂停任务' : m.status === 'paused' ? '▶　继续任务' : '▶　启动任务';
  $('run').disabled = ['arrived', 'blocked'].includes(m.status);
  if (m.status !== priorState && ['arrived', 'blocked'].includes(m.status)) show(m.message);
  priorState = m.status;
  $('pointA').textContent = m.a.name;
  $('pointB').textContent = m.b.name;
  $('distance').textContent = m.distance.toFixed(1);
  $('remaining').textContent = Math.hypot(m.estimate.x - m.b.x, m.estimate.z - m.b.z).toFixed(1);
  $('speed').textContent = (m.status === 'running' ? m.speed : 0).toFixed(1);
  $('elapsed').textContent = fmtClock(m.elapsed);
  $('terrainSplit').textContent =
    ['trail', 'edge', 'understory'].map((k) => m.surfaceDistance[k].toFixed(1)).join(' / ') + ' m';
  $('position').textContent = m.estimate.x.toFixed(1) + ' / ' + (-m.estimate.z).toFixed(1) + ' m';
  $('coverage').textContent =
    m.scan.length + ' / ' + (m.free.size + m.occupied.size).toLocaleString() + ' m²';
  $('imu').textContent = ((-m.imu.yawRate * 180) / Math.PI).toFixed(1) + ' °/s';
  observed.draw(m);
  if (atlasMode && (m.status === 'running' || redrawAtlas)) {
    atlas.draw(m);
    redrawAtlas = false;
  }
}
function resetFPS() {
  rendered = 0;
  sampleStart = performance.now();
  $('fps').textContent = '— FPS';
}
new ResizeObserver(() => {
  redrawAtlas = true;
}).observe($('atlas'));
function animate(now) {
  const dt = frameTime ? (now - frameTime) / 1000 : 0;
  frameTime = now;
  mission.update(dt);
  if (!atlasMode && scene) scene.render(mission, now / 1000);
  if (now >= nextUi) {
    sync();
    nextUi = now + 140;
  }
  if (!atlasMode && scene) {
    rendered++;
    if (now - sampleStart >= 1200) {
      $('fps').textContent = ((1000 * rendered) / (now - sampleStart)).toFixed(1) + ' FPS';
      rendered = 0;
      sampleStart = now;
    }
  } else $('fps').textContent = '2D';
  requestAnimationFrame(animate);
}
document.addEventListener('visibilitychange', () => {
  frameTime = 0;
  resetFPS();
});
const useDem = world.terrain?.id === 'woraksan';
const currentTerrain = useDem || world.terrainError ? 'woraksan' : world.terrain.id;
const openSeedEditor = setupSeedEditor(world.seedMap);
$('terrain').value = currentTerrain;
$('seedEditor').onclick = openSeedEditor;
$('terrain').onchange = (event) => {
  const choice = event.target.value;
  if (choice === 'seeded') {
    $('terrain').value = currentTerrain;
    openSeedEditor();
    return;
  }
  const url = new URL(location.href);
  for (const name of ['terrain', 'seed', 'size', 'relief', 'east', 'north', 'generator'])
    url.searchParams.delete(name);
  if (choice === 'woraksan') url.searchParams.set('terrain', 'woraksan');
  location.assign(url);
};
if (world.seedMap) {
  const p = world.seedMap.profile;
  document.querySelector('h1').textContent = '种子森林';
  $('demWindow').hidden = false;
  $('demWindow').textContent =
    p.seed + ' · ' + formatArea(p) + ' · ' + climateLabel(p) + ' · ' + world.landmarks.length + ' 个站点';
  $('terrainSource').textContent =
    '种子 v1 根据局部米制坐标生成山谷、林道、树木和站点。完整地形可在场景全貌查看。导航使用车辆当场观测到的栅格，初始地图为空。';
  if (p.reliefSource === 'woraksan') {
    $('demWindow').append(' · 合成山形，地形参考 Mapzen · USGS / NASA / NGA');
    $('terrainSource').append(
      ' 山形来自离线月岳山 DEM 的四个象限，经旋转、缩放和平移生成。坐标和高度属于本次合成林区。',
    );
  }
  $('sensorMethod').append(
    ' 种子坡面由模拟地面回波与车身倾角观测；倾角超过 15° 时暂停行驶。天气与光照作用于可视画面。',
  );
  for (const place of world.landmarks) {
    const option = document.createElement('option');
    option.value = '从营地去' + place.name;
    $('examples').append(option);
  }
}
if (new URLSearchParams(location.search).get('generator') === '1') openSeedEditor();
if (useDem) {
  const { east, north } = world.terrain.centerOffset;
  const [low, high] = world.terrain.elevationRange;
  $('demWindow').hidden = false;
  $('demWindow').textContent =
    'E ' +
    east +
    ' / N ' +
    north +
    ' m · 海拔 ' +
    Math.round(low) +
    '–' +
    Math.round(high) +
    ' m · 高程采样 31.25 m · 树木、林道与地标由程序布设';
  $('sensorMethod').append(
    ' 高程场景中的陡坡由地面回波辨别，模拟车身倾角超过 15° 时停车。这是交互模型的通行阈值。',
  );
  $('terrainSource').textContent =
    '480 × 480 m 地面高度由月岳山 31.25 m 间距的 DEM 栅格双线性插值得到。景物、营地、林道与树位为合成布局，传感器仅使用局部场景模拟观测。';
}
$('scale').textContent = world.width + ' × ' + world.depth + ' m';
if (world.terrainError) {
  $('status').textContent = '加载失败';
  $('viewportNote').textContent = '高程窗口不可用';
  $('forest').hidden = $('atlas').hidden = $('viewbar').hidden = true;
  show(world.terrainError);
  for (const control of document.querySelectorAll('.mission button, .mission input, .tabs button'))
    control.disabled = true;
} else {
  sync();
  try {
    const { ForestScene } = await import('./scene.js');
    scene = new ForestScene($('forest'), world, { onPick: picked });
    scene.setView($('camera').value);
    scene.setPointCloud($('cloud').checked);
  } catch (err) {
    console.error(err);
    sceneError = '三维视图不可用 · ' + err.message;
    show(sceneError);
    chooseTab(true);
  }
  requestAnimationFrame(animate);
}
