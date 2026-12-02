import { byId, getJson, video } from './native-run-replay.js';

const runId=document.body.dataset.run;
const wheelIds=['fl','fr','rl','rr'];
const percent=value=>(100*value).toFixed(2)+'%';
const seconds=value=>value.toFixed(3)+' s';
const hasFrame=index=>Number.isSafeInteger(index) && index>=0;
let data, motion, poses, columns, first, last, records, decisions, pinned;

function atOrBefore(rows, time, key) {
  let low=0,high=rows.length;
  while(low<high) {
    const middle=Math.floor((low+high)/2);
    if(key(rows[middle])<=time)low=middle+1;else high=middle;
  }
  return rows[low-1];
}

function current() {return records.get(byId('phase').value);}
function showRecord() {
  const {event:e,decision:d}=current();
  byId('atFrame').disabled=!hasFrame(e.frame_index);
  byId('atInput').disabled=!hasFrame(e.input_frame_index);
  byId('phaseStamp').textContent='记录 '+seconds(e.sim_s)+' · '+
    (hasFrame(e.frame_index)?'同期曝光 '+seconds(e.ros_sim_stamp_ns/1e9)+'，帧 '+e.frame_index:'此时尚无相机曝光')+
    (hasFrame(e.input_frame_index)?' · 实际输入 '+seconds(e.input_stamp_ns/1e9)+'，帧 '+e.input_frame_index:'');
  const rays=d?.visual_verification, lidar=d?.native_scan;
  byId('vision').textContent=d ? (d.visual_reason==='stereo_geometry_verified'?
    '双目几何通过 · '+d.visual_inliers+' 个内点':d.scan_reason==='no_complete_scan'?'缺少完整雷达扫描，未进入双目候选与射线核对。':'视觉判断未形成候选。') : '该事件未使用独立的视觉候选。';
  byId('ray').textContent=rays?.status==='ray_rejected' ?
    '雷达拒绝 · 射线吻合 '+percent(rays.ray_match)+' · 矛盾 '+percent(rays.ray_contradiction) :
    d ? '本次没有完成射线复核。' : '';
  byId('scan').textContent=lidar ? lidar.points.toLocaleString('zh-CN')+' 个原始点' : '无关联扫描';
  byId('scanStamp').textContent=lidar ? '扫描起止 '+seconds(lidar.header_ns/1e9)+' 至 '+seconds(lidar.end_ns/1e9) : '';
}

function render() {
  if(!records || !Number.isFinite(video.duration))return;
  if(pinned && (!video.paused || Math.abs(video.currentTime-pinned.position)>.0001))pinned=null;
  const t=pinned?.t ?? first+video.currentTime;
  const noImage=t<first;
  byId('film').classList.toggle('before-camera',noImage);byId('noImage').hidden=!noImage;
  video.setAttribute('aria-hidden',String(noImage));
  byId('simClock').textContent=seconds(t);
  const e=current().event;
  byId('viewMode').textContent=noImage?'尚无同期曝光':pinned?.mode==='input'?'决策输入原图 · 帧 '+e.input_frame_index:
    pinned?.mode==='frame'?'同期曝光 · 帧 '+e.frame_index:t>last.sim_s+.00001?'末次双目曝光 '+seconds(last.sim_s)+' · 独立物理时钟 '+seconds(t):
    '原生录像 · 同期实录状态';
  const d=atOrBefore(data.startup_decisions,t,r=>r.published_s);
  byId('alignment').textContent=d?.visual_verification?.status==='ray_rejected'?'旧图未激活 · 最近雷达复核拒绝':
    d?'旧图未激活 · 等待完整扫描':'尚无旧图匹配结果';
  const g=atOrBefore(data.gate_states,t,r=>r.sim_s),control=atOrBefore(data.controller_events,t,r=>r.sim_s);
  byId('gate').textContent=g?.state==='map_unconfirmed'?'旧图尚未确认':g?.state??'尚无门状态记录';
  byId('gateStamp').textContent=g?'最近门状态 '+seconds(g.sim_s)+' · '+g.state:'';
  byId('order').textContent=control?.event==='failed'?'未启动 · 规划器已报 '+control.reason:'尚未启动';
  const row=atOrBefore(motion.rows,t,r=>r[0]);
  if(row) {
    for(const w of wheelIds)byId(w).textContent=row[columns['wheel_'+w+'_deg_s']].toFixed(2)+' °/s';
    byId('command').textContent='已应用指令 '+seconds(row[0])+' · 线速度 '+row[columns.linear_cmd_m_s].toFixed(3)+' m/s · 角速度 '+row[columns.angular_cmd_rad_s].toFixed(3)+' rad/s';
    byId('bodySample').textContent='仿真 '+seconds(row[0])+' · 车体位置 ('+
      [row[columns.body_x],row[columns.body_y],row[columns.body_z]].map(v=>v.toFixed(5)).join(', ')+') m · 相邻物理步平面速度 '+row[columns.body_speed_m_s].toFixed(5)+' m/s';
  }else{
    for(const w of wheelIds)byId(w).textContent='—';
    byId('command').textContent='等待首条已应用指令';byId('bodySample').textContent='等待首个物理步';
  }
  const pose=atOrBefore(poses.rows,t,r=>r[0]);
  byId('scoreSample').textContent=pose?'仿真 '+seconds(pose[0])+' · 累计 '+(pose[3]*1000).toFixed(6)+' mm':'首条独立姿态采样尚未到达';
}

function seek(mode) {
  if(!Number.isFinite(video.duration))return;
  const e=current().event;
  let t=e.sim_s,position=hasFrame(e.frame_index)?(e.mp4_pts_us+1)/1e6:0;
  if(mode==='frame') {
    if(!hasFrame(e.frame_index))return;
    t=e.ros_sim_stamp_ns/1e9;
  }else if(mode==='input') {
    if(!hasFrame(e.input_frame_index))return;
    t=e.input_stamp_ns/1e9;position=(e.input_video_pts_us+1)/1e6;
  }
  video.pause();video.currentTime=position;
  pinned={t,position,mode};render();
}
function jump(value) {
  byId('phase').value=value;showRecord();seek('event');
}

async function boot() {
  [data,motion,poses]=await Promise.all(['events.json','motion.json','telemetry.json'].map(getJson));
  if([data,motion,poses].some(d=>d.run!==runId) || !data.startup_decisions?.length ||
      !data.events?.length || !motion.rows?.length || !poses.rows?.length)throw Error('原始记录不完整');
  first=data.video_origin_sim_s;last=data.events.find(e=>e.id==='last_exposure');
  columns=Object.fromEntries(motion.columns.map((key,i)=>[key,i]));
  decisions=new Map(data.startup_decisions.map(d=>[d.input_stamp_ns,d]));
  const selector=byId('phase');records=new Map();
  function group(label){const g=document.createElement('optgroup');g.label=label;selector.append(g);return g;}
  const milestones=group('实录事件');
  for(const e of data.events) {
    records.set(e.id,{event:e,decision:decisions.get(e.input_stamp_ns)});
    milestones.append(new Option(seconds(e.sim_s)+' · '+e.label,e.id));
  }
  const checks=group('全部 '+data.startup_decisions.length+' 次启动判断');
  data.startup_decisions.forEach((d,i)=>{
    const id='decision-'+i, ratio=d.visual_verification?.ray_match;
    records.set(id,{event:d,decision:d});
    checks.append(new Option((i+1)+' · '+seconds(d.published_s)+' · '+(Number.isFinite(ratio)?'射线吻合 '+percent(ratio):'缺少完整扫描'),id));
  });
  for(const [control,id] of Object.entries({firstGate:'gate_locked',firstReject:'first_rejection',
    lastReject:'last_rejection',terminal:'terminal',end:'trace_end'})) {
    if(!records.has(id))throw Error('缺少封存事件 '+control);
    byId(control).addEventListener('click',()=>jump(id));
  }
  selector.addEventListener('change',()=>jump(selector.value));
  for(const [control,mode] of [['atEvent','event'],['atInput','input'],['atFrame','frame']])byId(control).addEventListener('click',()=>seek(mode));
  for(const type of ['seeking','seeked','timeupdate','play'])video.addEventListener(type,render);
  const start=()=>{byId('controls').hidden=false;byId('loading').hidden=true;jump('first_rejection');};
  if(Number.isFinite(video.duration))start();else video.addEventListener('loadedmetadata',start,{once:true});
}
boot().catch(()=>{byId('loading').textContent='此趟原始判断、应用指令或物理记录暂不可用。';});
