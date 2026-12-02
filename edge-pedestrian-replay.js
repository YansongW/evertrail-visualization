import { byId, getJson, video } from './native-run-replay.js';

const runId = document.body.dataset.run;
const wheelIds = ['fl', 'fr', 'rl', 'rr'];
const view = byId('actorMap');
const stateNames = {
  occupied: '观测仍占用', out_of_view: '不在观测视野内', unverified: '尚未验证',
  clear: '观测报告清空', clear_candidate: '候选清空观测'
};
let motion, indices, physics, events, origin, lastFrame, latestWait, pinned = null, frameCallback;

function recent(array, t, timeOf) {
  let low = 0, high = array.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (timeOf(array[mid]) <= t) low = mid + 1;
    else high = mid;
  }
  return array[low - 1];
}

function drawMap(row) {
  const c = view.getContext('2d'), w = view.width, h = view.height;
  const scale = Math.min(w / 4.5, (h - 12) / 3.15);
  const px = y => w / 2 - y * scale, py = x => h - 10 - (x + .86) * scale;
  function stroke(a,b,color,width) {
    c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.strokeStyle=color;c.lineWidth=width;c.stroke();
  }
  c.fillStyle='#19261e';c.fillRect(0,0,w,h);
  const [lo,hi]=physics.road_y_bounds_m;
  c.fillStyle='#57403a';c.fillRect(px(hi),0,px(lo)-px(hi),h);
  for(const edge of [lo,hi]) stroke([px(edge),0],[px(edge),h],'#d2a38e',2);
  c.setLineDash([6,5]);
  for(const edge of physics.body_corridor_y_bounds_m) stroke([px(edge),0],[px(edge),h],'#89aa96',1.5);
  c.setLineDash([]);
  const value = key => row[indices[key]];
  const [qx,qy,qz,qw] = ['body_qx','body_qy','body_qz','body_qw'].map(value);
  const yaw = Math.atan2(2*(qw*qz + qx*qy),1-2*(qy*qy+qz*qz));
  const x=value('body_x'),y=value('body_y'), ax=value('actor_x'),ay=value('actor_y');
  function vertex(forward, lateral) {
    return [px(y+forward*Math.sin(yaw)+lateral*Math.cos(yaw)),py(x+forward*Math.cos(yaw)-lateral*Math.sin(yaw))];
  }
  c.beginPath();c.moveTo(...vertex(.652,.438));c.lineTo(...vertex(.652,-.438));
  c.lineTo(...vertex(-.652,-.438));c.lineTo(...vertex(-.652,.438));c.closePath();
  c.fillStyle='#599b7d9e';c.fill();c.strokeStyle='#a5e4bf';c.lineWidth=2;c.stroke();
  stroke(vertex(.46,.31),vertex(.46,-.31),'#d7f1d4',4);
  c.font='16px system-ui';c.fillStyle='#dff4e5';c.fillText('Ranger',px(y)-26,py(x)+7);
  const actorRange = physics.actor_local_y_bounds_m.map(v=>v+ay);
  const a=px(actorRange[0]),b=px(actorRange[1]),v=py(ax);
  stroke([a,v],[b,v],'#f3c17d',5);
  for(const xx of [a,b])stroke([xx,v-6],[xx,v+6],'#f3c17d',2);
  c.beginPath();c.arc(px(ay),v,5,0,2*Math.PI);c.fillStyle='#f3c17d';c.fill();
  c.fillText('行人',px(ay)-15,v-11);
  c.fillStyle='#d7e3d9';c.fillText('前进 ↑',12,22);c.font='14px system-ui';
  stroke([12,h-12],[12+scale*.5,h-12],'#d7e3d9',2);c.fillText('0.5 m',12,h-18);
  const intersects = bounds=>actorRange[0]<=bounds[1] && actorRange[1]>=bounds[0];
  const road=intersects(physics.road_y_bounds_m), corridor=intersects(physics.body_corridor_y_bounds_m);
  const occupiedNow=road ? (corridor ? '人体占用铺装与车体走廊' : '人体部分占据铺装，车体走廊内无人') : '人体在铺装范围外';
  byId('coverage').textContent=occupiedNow;
  byId('locations').textContent='人体横向范围 '+actorRange[0].toFixed(3)+' 至 '+actorRange[1].toFixed(3)+' m · 车体中心 ('+
    x.toFixed(3)+', '+y.toFixed(3)+') m';
  view.setAttribute('aria-label',occupiedNow+'。行人原点 X '+ax.toFixed(3)+' m，Y '+ay.toFixed(3)+' m');
}

function orderAt(t) {
  const e=recent(events.controller_events,t,r=>r.sim_s), w=recent(events.wait_observations,t,r=>r.consumed);
  const started=physics.original_order_starts_s[0];
  let status='尚未收到目的地指令', evidence='';
  if(t>=started) {
    status='原单已启动';evidence='启动 '+started.toFixed(3)+' s';
    if(e?.event==='selected') {status='原单执行已选路径';evidence='选择路径 '+e.sim_s.toFixed(3)+' s';}
    if(e?.event==='safe_stop') {status=e.reason==='waiting_for_observed_clearance'?'原单等待观测确认清场':'原单请求停车';evidence=e.reason+' · '+e.sim_s.toFixed(3)+' s';}
    if(w && (!e || w.consumed>=e.sim_s || e.event==='stereo_yield_observation')) {
      status='原单等待观测确认清场';evidence='最近等待观测 '+w.consumed.toFixed(3)+' s';
    }
    if(t>=events.final_progress.source_s && (!e || !e.terminal)) {
      status='原单等待观测确认清场';evidence='末次进度 '+events.final_progress.source_s.toFixed(3)+' s · hold · terminal=false';
    }
  }
  latestWait=w;
  byId('lastWaitFrame').disabled=!w || !Number.isSafeInteger(w.mp4_pts_us);
  byId('orderState').textContent=status;
  byId('orderSample').textContent=evidence;
  byId('observation').textContent=w ? '最新等待观测 · '+(stateNames[w.state] || w.state)+' · 使用 '+w.consumed.toFixed(3)+' s · '+(w.clear?'已接受清场':'未接受清场') : '尚无等待清场观测';
}

function refresh(frameSimS) {
  if (!motion || !events) return;
  if(pinned!==null && (!video.paused || Math.abs(video.currentTime-pinned.playS)>0.0001)) pinned=null;
  const t=pinned?.simS ?? (Number.isFinite(frameSimS) ? frameSimS : video.currentTime+origin);
  const row=recent(motion.rows,t,r=>r[0]);
  if(!row) return;
  byId('clock').textContent=row[0].toFixed(3)+' s';
  byId('physicsTime').value=String(t);
  const last=lastFrame.ros_sim_stamp_ns/1e9;
  byId('clockNote').textContent=t>last+.00001 ? '画面保留最后实际曝光 '+last.toFixed(3)+' s · 当前物理采样 '+row[0].toFixed(3)+' s' :
    t<origin ? '尚无同期相机曝光，画面显示首帧。' : '录像与物理记录按各自的原始仿真时戳对齐。';
  byId('bodyMotion').textContent='车速 '+row[indices.body_speed_m_s].toFixed(4)+' m/s · 偏航角速度 '+row[indices.yaw_rate_rad_s].toFixed(4)+
    ' rad/s · 本步人车接触 '+row[indices.actor_contacts];
  for(const wheel of wheelIds)byId(wheel).textContent=row[indices['wheel_'+wheel+'_rad_s']].toFixed(3);
  drawMap(row);orderAt(t);
}

function seekSim(t, opticalPts) {
  if(!Number.isFinite(video.duration))return;
  // The ROS video ends before the final physics tick. Hold the actual last decoded
  // image for later physics samples, keeping the two clocks available separately.
  const lastStamp=lastFrame.ros_sim_stamp_ns/1e9;
  const pts = opticalPts ?? (t>=lastStamp ? lastFrame.mp4_pts_us : Math.ceil((t-origin)*1e6));
  const playS=Math.max(0,Math.min(video.duration,(pts+(opticalPts!==undefined || t>=lastStamp?1:0))/1e6));
  video.pause(); video.currentTime=playS;
  pinned={simS:t,playS};
  refresh();
}

function phaseChanged() {
  const id=byId('phase').value, e=events.events.find(x=>x.id===id);
  const source={
    controller_journal:'控制日志',independent_physics_score:'独立物理判卷',
    offline_stereo_geometry:'事后双目几何核对',independent_score:'独立判卷',
    recorded_physics:'原始物理记录',ros_camera:'原生双目'
  }[e.source] || e.source;
  byId('phaseStamp').textContent=source+' · 事件 '+e.sim_s.toFixed(3)+' s · 对应双目曝光 '+
    (e.ros_sim_stamp_ns/1e9).toFixed(3)+' s · 第 '+e.frame_index+' 帧（从 0 计）';
  return e;
}
function jumpTo(id) {
  byId('phase').value=id; const e=phaseChanged(); seekSim(e.sim_s);
}

async function load() {
  const [record,data,geometry] = await Promise.all([getJson('events.json'),getJson('motion.json'),getJson('physics.json')]);
  if([record,data,geometry].some(d=>d.run!==runId) || !data.rows?.length || !record.events?.length ||
    !record.wait_observations?.length || !Number.isFinite(record.final_progress?.source_s))throw Error('sources');
  indices=Object.fromEntries(data.columns.map((v,i)=>[v,i]));
  const required=['sim_s','actor_x','actor_y','body_x','body_y','body_qx','body_qy','body_qz','body_qw','body_speed_m_s',
    'yaw_rate_rad_s','actor_contacts',...wheelIds.map(p=>'wheel_'+p+'_rad_s')];
  if(!required.every(k=>k in indices) || indices.sim_s!==0)throw Error('columns');
  motion=data;physics=geometry;events=record;origin=record.video_origin_sim_s;
  lastFrame=events.events.find(e=>e.id==='last_exposure');
  if(!lastFrame || !events.events.some(e=>e.id==='trace_end'))throw Error('final clocks');
  for(const e of events.events)byId('phase').add(new Option(e.sim_s.toFixed(3)+' s · '+e.label,e.id));
  const range=byId('physicsTime');
  range.min=String(data.rows[0][0]);range.max=String(data.rows.at(-1)[0]);
  range.addEventListener('input',()=>seekSim(Number(range.value)));
  byId('lastWaitFrame').addEventListener('click',()=>{
    if(latestWait)seekSim(latestWait.ros_sim_stamp_ns/1e9,latestWait.mp4_pts_us);
  });
  byId('eventTime').addEventListener('click',()=>seekSim(phaseChanged().sim_s));
  byId('sourceFrame').addEventListener('click',()=>{const e=phaseChanged();seekSim(e.ros_sim_stamp_ns/1e9,e.mp4_pts_us);});
  byId('phase').addEventListener('change',()=>seekSim(phaseChanged().sim_s));
  byId('lastExposure').addEventListener('click',()=>jumpTo('last_exposure'));
  byId('lastPhysics').addEventListener('click',()=>jumpTo('trace_end'));
  byId('occupancy').addEventListener('click',()=>jumpTo(runId.includes('edge-hold')?'corridor_exit':'whole_person_clear'));
  for(const event of ['loadedmetadata','timeupdate','seeked','seeking','play'])video.addEventListener(event,refresh);
  if(video.requestVideoFrameCallback) {
    function frame(_, metadata) {
      if(!video.paused) {
        refresh(origin+metadata.mediaTime);
        frameCallback=video.requestVideoFrameCallback(frame);
      }
    }
    video.addEventListener('play',()=>{
      if(frameCallback!==undefined)video.cancelVideoFrameCallback(frameCallback);
      frameCallback=video.requestVideoFrameCallback(frame);
    });
  }
  byId('loading').hidden=true;
  if (Number.isFinite(video.duration)) byId('timeline').hidden=false;
  else video.addEventListener('loadedmetadata',()=>{byId('timeline').hidden=false;},{once:true});
  phaseChanged();refresh();
}
load().catch(()=>{byId('loading').textContent='当前无法读取此趟完整的原单与物理时序。';});
