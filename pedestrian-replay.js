import { byId, getJson, hasFile, video } from './native-run-replay.js';

const runId = document.body.dataset.run;
const wheelKeys = ['wheel_fl_rad_s', 'wheel_fr_rad_s', 'wheel_rl_rad_s', 'wheel_rr_rad_s'];
const wheelNames = ['左前', '右前', '左后', '右后'];
const wheelColors = ['#93d9be', '#8db9f1', '#e7b96d', '#d298bc'];
let motion, physics, column, origin, events;
let plotEnd = 16, plotWidth, plotBase;
const plotHeight = 228, left = 48, right = 9;
const map = byId('crossingMap'), plot = byId('motionPlot');

function sampleBefore(rows, time) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (rows[mid][0] <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function seek(relative) {
  if (!Number.isFinite(video.duration)) return;
  video.pause();
  video.currentTime = Math.max(0, Math.min(video.duration, relative));
}

function selectEvent() {
  const event = events[byId('eventSelect').selectedIndex];
  const source = {
    controller_journal:'原始控制日志', independent_score:'独立判卷',
    offline_stereo_geometry:'事后双目几何核对', independent_physics_score:'独立物理判卷'
  }[event.source] || event.source;
  const timing = event.frame_alignment === 'same_exposure' ? '同刻曝光' : '此前最近曝光';
  byId('eventDetails').textContent = source + ' · 事件 ' + event.sim_s.toFixed(3) + ' s · ' +
    timing + ' ' + (event.ros_sim_stamp_ns / 1e9).toFixed(3) + ' s · 第 ' + event.frame_index + ' 帧（从 0 计）';
  return event;
}

function addModelProposals(data) {
  const panel = byId('modelPicker');
  if (!panel || !data.model_events?.length) return;
  const proposals = data.model_events.filter(e => e.event === 'viplanner_proposal');
  if (!proposals.length) return;
  const select = byId('modelSelect');
  for (const [i,e] of proposals.entries()) {
    select.add(new Option((i + 1) + ' / ' + proposals.length + ' · ' + e.sim_s.toFixed(3) + ' s · ' +
      (e.accepted ? '通行检查放行' : '通行检查拒绝'), String(i)));
  }
  const show = () => {
    const e = proposals[select.selectedIndex];
    byId('modelDetails').textContent = '通行检查 ' + e.reason + ' · 输入曝光 ' + (e.stamp_ns / 1e9).toFixed(3) +
      ' s · 第 ' + e.input_frame_index + ' 帧（从 0 计）';
    return e;
  };
  select.addEventListener('change', show);
  byId('modelExposure').addEventListener('click', () => seek((show().input_video_pts_us + 1) / 1e6));
  byId('modelDecision').addEventListener('click', () => seek(Math.ceil(show().video_time_s * 1e6) / 1e6));
  panel.hidden = false;
  show();
}

async function loadEvents() {
  const data = await getJson('events.json');
  if (data.run !== runId || !data.events?.length || !Number.isFinite(data.video_origin_sim_s)) throw Error('events');
  origin = data.video_origin_sim_s;
  events = data.events;
  const select = byId('eventSelect');
  for (const e of events) select.add(new Option(e.sim_s.toFixed(3) + ' s · ' + e.label, e.id));
  const atEvent = () => seek(Math.ceil(selectEvent().video_time_s * 1e6) / 1e6);
  select.addEventListener('change', atEvent);
  byId('atEvent').addEventListener('click', atEvent);
  // Seek inside the frame's decoded presentation interval without modifying its recorded stamp.
  byId('atExposure').addEventListener('click', () => seek((selectEvent().mp4_pts_us + 1) / 1e6));
  selectEvent();
  addModelProposals(data);
  byId('eventPicker').hidden = false;
  renderCurrent();
}

function line(ctx, a, b, color, width = 1) {
  ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

function drawMap(i) {
  const ctx = map.getContext('2d'), w = map.width, h = map.height;
  const scale = Math.min(w / 4.37, (h - 22) / 3.18);
  const px = y => w / 2 - y * scale, py = x => h - 10 - (x + .88) * scale;
  ctx.fillStyle = '#16231a'; ctx.fillRect(0, 0, w, h);
  const [roadMin, roadMax] = physics.road_y_bounds_m;
  ctx.fillStyle = '#40322d'; ctx.fillRect(px(roadMax), 0, px(roadMin) - px(roadMax), h);
  for (const bound of [roadMin, roadMax]) line(ctx, [px(bound), 0], [px(bound), h], '#a88e7c');
  ctx.setLineDash([6, 6]);
  for (const bound of physics.body_corridor_y_bounds_m) line(ctx, [px(bound), 0], [px(bound), h], '#789a88');
  ctx.setLineDash([]);
  const row = motion.rows[i], val = name => row[column[name]];
  for (const [prefix,color] of [['body','#75bc9d'],['actor','#c59a67']]) {
    ctx.beginPath();
    const point = r => [px(r[column[prefix + '_y']]), py(r[column[prefix + '_x']])];
    ctx.moveTo(...point(motion.rows[0]));
    for (let j = 10; j < i; j += 10) ctx.lineTo(...point(motion.rows[j]));
    ctx.lineTo(...point(row)); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  }
  const bx = val('body_x'), by = val('body_y');
  const [qw,qx,qy,qz] = ['body_qw','body_qx','body_qy','body_qz'].map(val);
  const yaw = Math.atan2(2*(qw*qz + qx*qy), 1 - 2*(qy*qy + qz*qz));
  const corner = (x,y) => [px(by + x*Math.sin(yaw) + y*Math.cos(yaw)), py(bx + x*Math.cos(yaw) - y*Math.sin(yaw))];
  // The official unloaded Ranger navigation envelope is 1.304 m long by 0.876 m wide.
  ctx.beginPath(); ctx.moveTo(...corner(.652,.438)); ctx.lineTo(...corner(.652,-.438));
  ctx.lineTo(...corner(-.652,-.438)); ctx.lineTo(...corner(-.652,.438)); ctx.closePath();
  ctx.fillStyle = '#739f8788'; ctx.fill(); ctx.strokeStyle = '#a1ddbe'; ctx.lineWidth = 2; ctx.stroke();
  line(ctx, corner(.45,.33), corner(.45,-.33), '#d2ead4', 4);
  const ax = val('actor_x'), ay = val('actor_y'), bounds = physics.actor_local_y_bounds_m;
  const from = [px(ay + bounds[0]), py(ax)], to = [px(ay + bounds[1]), py(ax)];
  line(ctx, from, to, '#f5c580', 5);
  for (const [x,y] of [from,to]) line(ctx,[x,y-5],[x,y+5],'#f5c580',2);
  ctx.beginPath(); ctx.arc(px(ay),py(ax),6,0,2*Math.PI); ctx.fillStyle = '#f5c580'; ctx.fill();
  ctx.fillStyle = '#ebd8af'; ctx.font = '17px system-ui'; ctx.fillText('行人',px(ay) - 17,py(ax) - 13);
  ctx.fillStyle = '#d9f4e2'; ctx.fillText('Ranger',px(by)-28,py(bx)+14);
  ctx.fillStyle = '#d4ded2'; ctx.fillText('前进 ↑',12,23); ctx.font = '15px system-ui';
  line(ctx,[12,h-13],[12+scale*.5,h-13],'#d4ded2',2); ctx.fillText('0.5 m',12,h-20);
}

function buildPlot() {
  if (!motion) return;
  plotWidth = Math.max(300, Math.round(plot.getBoundingClientRect().width));
  const density = Math.min(2, window.devicePixelRatio || 1);
  plot.width = Math.round(plotWidth * density); plot.height = Math.round(plotHeight * density);
  plotBase = document.createElement('canvas'); plotBase.width = plot.width; plotBase.height = plot.height;
  const ctx = plotBase.getContext('2d'); ctx.scale(density, density);
  const xPos = t => left + (plotWidth - left - right) * t / plotEnd;
  ctx.fillStyle = '#141d18'; ctx.fillRect(0,0,plotWidth,plotHeight);
  ctx.font = '11px system-ui'; ctx.fillStyle = '#aebeb2';
  for (let j = 0; j <= 4; j++) {
    const t = j * plotEnd / 4, x = xPos(t);
    line(ctx,[x,17],[x,plotHeight-21],'#35423b');
    ctx.textAlign = j === 4 ? 'right' : 'center';
    ctx.fillText(t.toFixed(0) + ' s',x,plotHeight-5);
  }
  ctx.textAlign = 'left';
  const lanes = [
    { keys:['actor_y'], colors:['#e6b568'], label:'行人 Y (m)', min:-1.7,max:1.7 },
    { keys:['body_speed_m_s'], colors:['#a2dcbc'], label:'车速 (m/s)', min:0,max:.21 },
    { keys:wheelKeys, colors:wheelColors, label:'轮速 (rad/s)', min:-1.65,max:1.65 }
  ];
  lanes.forEach((lane,index) => {
    const top = index*67+16, bottom = top + 49;
    const yPos = v => bottom - (v-lane.min)/(lane.max-lane.min)*(bottom-top);
    ctx.fillStyle = '#d4e2d7';ctx.fillText(lane.label,left,top-4);
    ctx.fillStyle = '#abb8ac';ctx.fillText(String(lane.max),2,top+7);ctx.fillText(String(lane.min),2,bottom);
    line(ctx,[left,yPos(0)],[plotWidth-right,yPos(0)],'#536259');
    lane.keys.forEach((key,k) => {
      ctx.beginPath();
      for (const row of motion.rows) {
        if (row[0] > plotEnd) break;
        ctx.lineTo(xPos(row[0]),yPos(row[column[key]]));
      }
      ctx.strokeStyle = lane.colors[k]; ctx.lineWidth = 1.35;ctx.stroke();
    });
  });
  renderCurrent();
}

function renderCurrent() {
  if (!motion || !plotBase || !Number.isFinite(origin)) return;
  const t = origin + video.currentTime, i = sampleBefore(motion.rows,t);
  if (i < 0) return;
  const row = motion.rows[i], v = name => row[column[name]];
  const ctx = plot.getContext('2d'); ctx.drawImage(plotBase,0,0);
  if (t <= plotEnd) {
    const density = plot.width / plotWidth, x = (left+(plotWidth-left-right)*t/plotEnd)*density;
    line(ctx,[x,4*density],[x,(plotHeight-20)*density],'#fff5c7',1.5*density);
  }
  drawMap(i);
  byId('poseReadout').textContent = '仿真 ' + row[0].toFixed(3) + ' s · 行人 (' + v('actor_x').toFixed(3) + ', ' + v('actor_y').toFixed(3) +
    ') m · 车体 (' + v('body_x').toFixed(3) + ', ' + v('body_y').toFixed(3) + ') m · 车速 ' + v('body_speed_m_s').toFixed(3) + ' m/s';
  byId('wheelReadout').textContent = wheelKeys.map((key,index) => wheelNames[index] + ' ' + v(key).toFixed(3)).join(' · ') +
    ' rad/s · 本步人车接触 ' + v('actor_contacts');
  const gaps = physics.nine_link_clearance_rows || [], gapIndex = sampleBefore(gaps,t);
  byId('gapReadout').textContent = gapIndex < 0 ? '等待首条几何采样' :
    gaps[gapIndex][1].toFixed(3) + ' m · 采样 ' + gaps[gapIndex][0].toFixed(3) + ' s';
}

async function loadMotion() {
  const [data, geometry] = await Promise.all([getJson('motion.json'),getJson('physics.json')]);
  if (data.run !== runId || geometry.run !== runId || !data.rows?.length || !data.columns) throw Error('motion');
  const names = ['sim_s','actor_x','actor_y','body_x','body_y','body_qw','body_qx','body_qy','body_qz','body_speed_m_s','actor_contacts',...wheelKeys];
  if (data.columns[0] !== 'sim_s' || !names.every(k => data.columns.includes(k))) throw Error('columns');
  motion = data; physics = geometry;
  column = Object.fromEntries(data.columns.map((name,index) => [name,index]));
  byId('motionStatus').hidden = true;
  byId('motionPanel').hidden = false;
  buildPlot();
  new ResizeObserver(() => {
    if (Math.round(plot.getBoundingClientRect().width) !== plotWidth) buildPlot();
  }).observe(plot);
  const full = byId('fullWindow'), interaction = byId('interactionWindow');
  for (const [button,end] of [[full,motion.rows.at(-1)[0]],[interaction,16]]) {
    button.addEventListener('click',() => {
      plotEnd = end;
      full.setAttribute('aria-pressed',String(button === full));
      interaction.setAttribute('aria-pressed',String(button === interaction));
      buildPlot();
    });
  }
  plot.addEventListener('click', e => {
    const relX = e.clientX - plot.getBoundingClientRect().left;
    seek(Math.min(1,Math.max(0,(relX-left)/(plotWidth-left-right))) * plotEnd - origin);
  });
  for (const event of ['loadedmetadata','timeupdate','seeking','seeked']) video.addEventListener(event,renderCurrent);
}

if (hasFile('events.json')) loadEvents().catch(() => { byId('eventPicker').hidden = true; });
if (hasFile('motion.json') && hasFile('physics.json')) {
  loadMotion().catch(() => { byId('motionStatus').textContent = '本趟物理时序暂不可用。'; });
} else {
  byId('motionStatus').textContent = '本趟物理时序暂不可用。';
}
