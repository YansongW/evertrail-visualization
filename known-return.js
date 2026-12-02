import { byId, getJson, video } from './native-run-replay.js';

const runId=document.body.dataset.run;
const wheels=['fl','fr','rl','rr'];
const gateNames={map_unconfirmed:'旧图尚未确认',no_fresh_request:'没有新鲜运动请求',tracked:'已跟踪'};
const scanNames={no_complete_scan:'缺少完整扫描',available:'已有完整扫描'};
const eventIds={firstGate:'gate_locked',confirm:'map_confirmed',surface:'surface_hold',terminal:'terminal',end:'trace_end'};
let data, motion, poses, index, origin, lastExposure, locked, initial=true;

function latest(rows,t,key) {
  let lo=0,hi=rows.length;
  while(lo<hi){const mid=Math.floor((lo+hi)/2);if(key(rows[mid])<=t)lo=mid+1;else hi=mid;}
  return rows[lo-1];
}

function selected() {
  return data.events.find(r=>r.id===byId('phase').value);
}
function phase() {
  const e=selected(), before=e.frame_index===null, input=Number.isSafeInteger(e.input_frame_index);
  byId('atFrame').disabled=before;
  byId('atInput').disabled=!input;
  byId('phaseStamp').textContent='事件 '+e.sim_s.toFixed(3)+' s · '+(before?'当时尚无曝光':
    '同期双目 '+(e.ros_sim_stamp_ns/1e9).toFixed(3)+' s，第 '+e.frame_index+' 帧')+
    (input?' · 判断使用 '+(e.input_stamp_ns/1e9).toFixed(3)+' s，第 '+e.input_frame_index+' 帧':'');
}

function display(mode) {
  if(!Number.isFinite(video.duration))return;
  const e=selected();
  if(mode==='input' && !Number.isSafeInteger(e.input_video_pts_us))return;
  if(mode==='frame' && !Number.isSafeInteger(e.mp4_pts_us))return;
  let t=e.sim_s, position=Math.ceil((t-origin)*1e6)/1e6;
  if(mode==='frame'){t=e.ros_sim_stamp_ns/1e9;position=(e.mp4_pts_us+1)/1e6;}
  if(mode==='input'){t=e.input_stamp_ns/1e9;position=(e.input_video_pts_us+1)/1e6;}
  if(t>=lastExposure.sim_s)position=(lastExposure.mp4_pts_us+1)/1e6;
  position=Math.min(video.duration,Math.max(0,position));
  video.pause();video.currentTime=position;
  locked={t,position,mode};render();
}
function jump(id,mode='event') {
  byId('phase').value=id;phase();display(mode);
}

function render() {
  if(!data)return;
  if(locked && (!video.paused || Math.abs(video.currentTime-locked.position)>.0001))locked=null;
  const t=locked?.t ?? origin+video.currentTime;
  const hasImage=t>=origin;
  byId('film').classList.toggle('before-camera',!hasImage);
  byId('noImage').hidden=hasImage;
  video.setAttribute('aria-hidden',String(!hasImage));
  const e=selected();
  byId('viewMode').textContent=!hasImage?'尚无曝光 · 保留原门锁时间，不显示后续帧':
    locked?.mode==='input'?'正在查看原始决策输入 · 第 '+e.input_frame_index+' 帧':
    locked?.mode==='frame'?'正在查看同期曝光 · 第 '+e.frame_index+' 帧':
    t>lastExposure.sim_s+.00001?'物理时钟继续，画面保留最后原生曝光 '+lastExposure.sim_s.toFixed(3)+' s':
    '正在查看录像与对应时刻的实录状态';
  byId('simClock').textContent=t.toFixed(3)+' s';
  const decision=latest(data.startup_decisions,t,r=>r.published_s);
  byId('alignment').textContent=decision?.confirmed?'旧图位姿已确认':
    decision?'等待确认 · 最新曝光 '+(decision.exposure_ns/1e9).toFixed(3)+' s':'尚无旧图匹配结果';
  const gate=latest(data.gate_states,t,r=>r.now_ns/1e9);
  byId('gate').textContent=gate ? (gateNames[gate.state] || gate.state) : '尚无门状态记录';
  byId('gateStamp').textContent=gate?'最近门状态 '+(gate.now_ns/1e9).toFixed(3)+' s · '+gate.state:'';
  const control=latest(data.controller_events,t,r=>r.sim_s);
  byId('order').textContent=control ? (
    control.terminal || control.event==='failed'?'已终止 · '+control.reason:
    control.event==='safe_stop'?'停车 · '+control.reason:
    control.event==='mission_started'?'已收到旧图目标 B':control.event) : '尚未启动';
  const row=latest(motion.rows,t,r=>r[0]);
  if(row) {
    for(const w of wheels)byId(w).textContent=row[index['wheel_'+w+'_deg_s']].toFixed(2)+' °/s';
    byId('command').textContent='已应用指令 '+row[0].toFixed(3)+' s · 线速度 '+row[index.linear_cmd_m_s].toFixed(3)+' m/s · 角速度 '+row[index.angular_cmd_rad_s].toFixed(3)+' rad/s';
    byId('bodySample').textContent='仿真 '+row[0].toFixed(3)+' s · 位置 ('+row[index.body_x].toFixed(5)+', '+row[index.body_y].toFixed(5)+
      ', '+row[index.body_z].toFixed(5)+') m · 相邻物理步平面速度 '+row[index.body_speed_m_s].toFixed(5)+' m/s';
  } else {
    for(const w of wheels)byId(w).textContent='—';
    byId('command').textContent='等待首条已应用指令';byId('bodySample').textContent='等待首个物理步';
  }
  const p=latest(poses.rows,t,r=>r[0]);
  byId('scoreSample').textContent=p?'仿真 '+p[0].toFixed(3)+' s · 累计 '+(p[3]*1000).toFixed(6)+' mm':'首条独立姿态采样尚未到达';
}

function start() {
  if(!data || !initial || !Number.isFinite(video.duration))return;
  initial=false;
  byId('controls').hidden=false;
  jump('map_confirmed');
}
async function boot() {
  const [events,physical,telemetry]=await Promise.all([getJson('events.json'),getJson('motion.json'),getJson('telemetry.json')]);
  if([events,physical,telemetry].some(d=>d.run!==runId) || !events.events?.length || !physical.rows?.length ||
    !telemetry.rows?.length || !events.startup_decisions?.length)throw Error('run');
  index=Object.fromEntries(physical.columns.map((k,i)=>[k,i]));
  const needed=['sim_s','body_x','body_y','body_z','body_speed_m_s','linear_cmd_m_s','angular_cmd_rad_s',...wheels.map(w=>'wheel_'+w+'_deg_s')];
  if(!needed.every(k=>k in index) || index.sim_s!==0)throw Error('motion');
  motion=physical;poses=telemetry;data=events;origin=events.video_origin_sim_s;
  lastExposure=events.events.find(e=>e.id==='last_exposure');
  const selector=byId('phase');
  for(const e of events.events)selector.add(new Option(e.sim_s.toFixed(3)+' s · '+e.label,e.id));
  selector.addEventListener('change',()=>{phase();display('event');});
  for(const [button,id] of Object.entries(eventIds))byId(button).addEventListener('click',()=>jump(id));
  for(const [button,mode] of [['atEvent','event'],['atFrame','frame'],['atInput','input']])byId(button).addEventListener('click',()=>display(mode));
  for(const decision of events.startup_decisions) {
    const tr=byId('decisionRows').insertRow();
    tr.insertCell().textContent=decision.published_s.toFixed(3)+' s';
    const input=document.createElement('button');
    const h=events.events.find(e=>e.input_stamp_ns===decision.exposure_ns && Math.abs(e.sim_s-decision.published_s)<.00001);
    if(!h)throw Error('decision exposure');
    input.type='button';input.textContent=(decision.exposure_ns/1e9).toFixed(3)+' s · 帧 '+decision.input_frame_index;
    input.addEventListener('click',()=>jump(h.id,'input'));tr.insertCell().append(input);
    tr.insertCell().textContent=scanNames[decision.scan_reason] || decision.scan_reason;
    tr.insertCell().textContent=decision.confirmed?'已确认':'待确认';
  }
  for(const name of ['loadedmetadata','seeking','seeked','timeupdate','play'])video.addEventListener(name,render);
  video.addEventListener('loadedmetadata',start);
  byId('loading').hidden=true; start();
}
boot().catch(()=>{byId('loading').textContent='此趟原始门状态、启用证据或物理记录暂不可用。';});
