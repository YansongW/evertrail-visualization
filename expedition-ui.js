const $ = id => document.getElementById(id);
const fmt = m => !Number.isFinite(m) ? '—' : m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(1) + ' m';

export function setupExpedition(world, mission, show, redraw) {
  const route = world.expedition;
  if (!route) return null;
  const sections = route.segments;
  $('expeditionInfo').hidden = false;
  $('timeControl').hidden = false;
  $('demWindow').hidden = false;
  document.querySelector('h1').textContent = '月岳山 · 长线配送';
  const dimension = (world.width / 1000).toFixed(3);
  $('scale').textContent = dimension + ' × ' + dimension + ' km';
  $('routeTotal').textContent = fmt(route.routeLengthM);
  $('stageStart').replaceChildren(...sections.map((s, i) =>
    new Option(s.name + ' · ' + fmt(s.startM), String(i))));
  function startStage(index) {
    const section = sections[index];
    if (!section) return;
    const pt = route.pointAt((section.startM + section.endM) / 2);
    const result = mission.setPoint('A', pt.x, pt.z);
    if (result.ok) {
      mission.a.name = section.name + '中段';
      $('stageStart').value = String(index);
      show('已从“' + section.name + '”中段另起一趟，本趟里程从零开始。');
      const url = new URL(location.href);
      url.searchParams.set('stage', index);
      history.replaceState(null, '', url);
      redraw();
    } else show(result);
  }
  $('startStage').onclick = () => startStage(Number($('stageStart').value));
  $('fullTrip').onclick = () => {
    const [a, b] = route.landmarks;
    const result = mission.command('从' + a.name + '去' + b.name);
    show(result);
    if (result.ok) {
      const url = new URL(location.href);
      url.searchParams.delete('stage');
      history.replaceState(null, '', url);
      $('stageStart').value = '0';
      redraw();
    }
  };
  const stage = new URLSearchParams(location.search).get('stage');
  if (stage !== null && /^\d+$/.test(stage)) startStage(Number(stage));
  const [a, b] = route.landmarks;
  const examples = route.landmarks.filter(p => p.id !== a.id).map(p => '从' + (p.access === 'forestry-only' ? '林务入口' : a.name) + '去' + p.name);
  $('instruction').value = '从' + a.name + '去' + b.name;
  $('examples').replaceChildren(...examples.map(text => new Option(text, text)));
  const forestry = route.landmarks.find(p => p.id === 'woodGate');
  const plot = route.landmarks.find(p => p.id === 'woodPlot');
  if (forestry && plot) {
    const button = document.createElement('button'); button.type='button';button.textContent='获准林下作业';
    button.onclick=()=>{ $('instruction').value='从'+forestry.name+'去'+plot.name; $('taskForm').requestSubmit(); };
    document.querySelector('.examples').append(button);
  }
  const near = route.landmarks.find(p => p.stationM > 0 && p.stationM < route.routeLengthM * 0.8);
  const walks = [b, near || b];
  document.querySelectorAll('[data-task]').forEach((button, i) => {
    button.dataset.task = '从' + a.name + '去' + walks[i].name;
    button.textContent = i ? '去' + walks[i].name : '全程配送';
  });
  if (stage === null) $('message').textContent = '启动可连续行驶。也可选择沿线分段，另起一趟。';
  $('terrainSource').textContent = '种子固定营区、路网、站点、地貌、植被与天气。营地路面、齐平碎石肩和露营设施参照现场影像；公里级线位、坡度与站点位置为生成数据。月岳山 DEM 分块与无路沿让行专项可在地形菜单单独打开。';
  $('sensorMethod').textContent = '浏览器从已知起点和放车朝向开始。车头单雷达在 −90° 至 +90° 之间采样 121 个方位角，车尾位于扫描盲区，安装外参待实车测量。模拟 IMU 与前向树干回波更新位姿。沿线路段使用理想近场地表分类选择局部航点，获准林下作业在已观测自由空间内选路。车体按 1.304 × 0.876 m 包络评分。正式 ROS 运行、车载双目图像和 rosbag 见“正式策略记录”。';
  $('surfaceLabels').textContent = '行车带 / 路肩 / 林下';
  return () => {
    const stats = mission.expeditionStats;
    if (!stats) return;
    $('stageInfo').textContent = stats.stage;
    $('plannedLength').textContent = fmt(stats.plannedRouteM);
    $('directLength').textContent = fmt(stats.directStartGoalM);
    $('tripDriven').textContent = fmt(mission.distance);
    $('tripProgress').textContent = fmt(stats.stationProgressM);
  };
}
