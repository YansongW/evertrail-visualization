import { setupAtlasControls } from './atlas-controls.js';
import { setupSeedEditor, climateLabel, formatArea } from './seed-editor.js';
import { Mission, world } from './model.js';
import { setupArchive } from './run-archive.js';
import { setupExpedition } from './expedition-ui.js';
import { Atlas, ObservedMap } from './maps.js';
const $ = (id) => document.getElementById(id);
let initialObservation;
const mission = new Mission({onObservation:frame=>{initialObservation=frame;}});
const isCamp = Boolean(world.campPath);
const atlas = new Atlas($('atlas'), world),
  observed = new ObservedMap($('observed'), world);
setupAtlasControls(atlas, mission, () => atlas.draw(mission));
let syncExpedition;
let playback = 1;
let changingRun = false;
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
const archive = setupArchive(mission, world, initialObservation, show);
initialObservation = undefined;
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
$('run').onclick = async () => {
  if (changingRun) return;
  changingRun = true;
  const starting = mission.status !== 'running';
  $('run').disabled = true;
  try {
    if (starting) {
      await archive.start();
      show(mission.start());
    } else {
      show(mission.pause());
      archive.pause();
    }
  } catch (error) { show(error.message); }
  finally { changingRun = false; }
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
const campEventLabels = {crossing: '行人进入场景', detect: '发现占道', stop: '车速归零', clear: '连续三帧确认通路', resume: '继续原任务', arrive: '到达目标'};
let eventSignature = '';
function syncCampsite(m) {
  const score = m.campScore;
  const latest = score.events.at(-1)?.type;
  const phase = $('campPhase');
  phase.dataset.phase = m.campPhase;
  phase.textContent = m.status === 'arrived' ? '已到达' : m.campPhase === 'braking' ? '正在制动'
    : m.campPhase === 'waiting' ? '已停稳 · 等待通路' : latest === 'resume' ? '已恢复原任务'
    : m.crossing ? '正在观测行人' : '空道';
  $('crossing').disabled = Boolean(m.crossing) || ['blocked', 'arrived'].includes(m.status);
  $('campClearance').textContent = score.minClearanceM.toFixed(3) + ' m';
  $('campBoundary').textContent = score.boundaryExits;
  $('campContacts').textContent = score.contacts;
  $('campPersonGap').textContent = score.minPersonClearanceM === null ? '—' : score.minPersonClearanceM.toFixed(2) + ' m';
  const signature = score.events.map(e => e.type + e.t).join(',');
  if (signature === eventSignature) return;
  eventSignature = signature;
  $('campEvents').replaceChildren(...score.events.map(e => {
    const item = document.createElement('li');
    item.dataset.event = e.type;
    item.textContent = e.t.toFixed(1) + ' s · ' + campEventLabels[e.type];
    return item;
  }));
}
function sync() {
  const m = mission;
  $('status').textContent = stateName[m.status];
  $('run').textContent =
    m.status === 'running' ? 'Ⅱ　暂停任务' : m.status === 'paused' ? '▶　继续任务' : '▶　启动浏览器演示';
  $('run').disabled = changingRun || ['arrived', 'blocked'].includes(m.status);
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
  if (isCamp) syncCampsite(m);
  syncExpedition?.();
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
  if (playback === 1) mission.update(dt);
  else {
    // Step the same model on every sub-interval. Keep slower devices responsive.
    let remaining = Math.min(dt, 0.25) * playback;
    const deadline = performance.now() + 12;
    while (remaining > 0 && mission.status === 'running') {
      const step = Math.min(remaining, 0.25);
      mission.update(step);
      remaining -= step;
      if (performance.now() >= deadline) break;
    }
  }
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
const openSeedEditor = setupSeedEditor(world.seedMap, world.expedition ? 'expedition' : 'seeded');
$('terrain').value = currentTerrain;
$('seedEditor').onclick = () => openSeedEditor(currentTerrain === 'seeded' ? 'seeded' : 'expedition');
$('timeScale').onchange = e => { playback = Number(e.target.value); archive.event('time_scale',{value:playback}); };
$('terrain').onchange = (event) => {
  const choice = event.target.value;
  if (choice === 'seeded') {
    $('terrain').value = currentTerrain;
    openSeedEditor(choice);
    return;
  }
  const url = new URL(location.href);
  for (const name of ['terrain', 'seed', 'size', 'relief', 'east', 'north', 'generator', 'roadWidth', 'stage'])
    url.searchParams.delete(name);
  url.searchParams.set('terrain', choice);
  location.assign(url);
};
if (isCamp) {
  document.querySelector('h1').textContent = '月岳山 · 营地让行专项';
  for (const id of ['widthControl', 'campInteraction', 'campMetrics', 'demWindow']) $(id).hidden = false;
  const legend = document.querySelector('.legend');
  legend.querySelector('.amber').hidden = true;
  for (const entry of legend.querySelectorAll('.pavement, .observed-person')) entry.hidden = false;
  $('roadWidth').value = String(world.campPath.widthM);
  $('roadWidth').onchange = () => {
    const url = new URL(location.href);
    url.searchParams.set('roadWidth', $('roadWidth').value);
    location.assign(url);
  };
  $('crossing').onclick = () => { const result = mission.startCrossing(); show(result); if(result.ok) archive.event('request_crossing'); sync(); };
  $('surfaceLabels').textContent = '铺装 / 碎石肩 / 路外';
  $('demWindow').textContent = '参考营地现场影像 · 布局与尺寸为仿真设定';
  $('terrainSource').textContent = '第二段营地实拍可见无路沿铺装弯道、齐平的碎石肩、营位与林缘。这里在 64 × 64 m 内重建这些特征。道路曲线、营位与投递点位置、地面高度均为示意。1.80 m 和 2.00 m 来自主线仿真试验的路宽设定，现场路宽尚待测量。';
  $('sensorMethod').textContent = '车头单雷达每秒更新 4 次，在 −90° 至 +90° 之间采样 121 个方位角，量程 24 m。车尾位于扫描盲区。安装外参待实车测量。模型配合模拟 IMU 从已知起始位姿估计行迹。另一组理想观测直接识别前方铺装和行人，行人会遮住后方地面。控制器根据当下可见的路边选路，停车后须连续三帧观测到通路才继续。0.20 m 栅格记录已见铺装。评分按 1.304 × 0.876 m 车体与轮组外包矩形采样，单位为米。真实双目识别、轮胎动力学与实车配送仍需独立验证。';
  const commands = ['从营地入口去东侧投递点', '从营地入口去野餐区停靠点'];
  $('instruction').value = commands[0];
  $('examples').replaceChildren(...commands.map(text => new Option(text, text)));
  document.querySelectorAll('[data-task]').forEach((b, i) => {
    b.dataset.task = commands[i]; b.textContent = ['全程配送', '野餐区短程'][i];
  });
  $('message').textContent = '点击启动，从营地入口出发。可在行驶前或途中让行人横穿。';
} else {
  document.querySelector('h1').textContent = useDem ? '月岳山地形分块' : '月岳山森林';
}
if (world.seedMap && !world.expedition) {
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
if (new URLSearchParams(location.search).get('generator') === '1') openSeedEditor(currentTerrain === 'seeded' ? 'seeded' : 'expedition');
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
if (world.expedition) {
  const p = world.expedition.profile;
  $('demWindow').textContent = '全线 ' + (world.expedition.routeLengthM / 1000).toFixed(2) + ' km · ' + world.expedition.segments.length + ' 个路段 · ' + world.landmarks.length + ' 个站点 · ' + p.seed + ' · ' + climateLabel(p);
  syncExpedition = setupExpedition(world, mission, show, () => { redrawAtlas = true; sync(); });
}
document.title = 'EverTrail · ' + document.querySelector('h1').textContent;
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
