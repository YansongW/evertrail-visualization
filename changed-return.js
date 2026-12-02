import { byId, directory, getJson, video } from './native-run-replay.js';

const runId=document.body.dataset.run;
const gravel=runId.includes('-gravel-');
const wheels=['fl','fr','rl','rr'];
const seconds=t=>t.toFixed(3)+' s';
const records=new Map();
let log,motion,telemetry,cols,frames,last,origin,pinned;

function previous(rows,t,clock) {
  let lo=0,hi=rows.length;
  while(lo<hi) {
    const mid=Math.floor((lo+hi)/2);
    if(clock(rows[mid])<=t)lo=mid+1;else hi=mid;
  }
  return rows[lo-1];
}

async function opticalIndex() {
  const response=await fetch(new URL('frame-index.csv.gz',directory));
  if(!response.ok)throw Error('frame index');
  const buffer=new Uint8Array(await response.arrayBuffer());
  const raw=new Blob([buffer]).stream();
  const decoded=buffer[0]===31 && buffer[1]===139 ? raw.pipeThrough(new DecompressionStream('gzip')) : raw;
  const lines=(await new Response(decoded).text()).trimEnd().split(/\r?\n/);
  const header=lines.shift().split(',');
  if(header.slice(0,5).join(',')!=='frame,ros_sim_stamp_ns,mp4_pts_us,ros_left_png_sha256,ros_right_png_sha256')throw Error('index columns');
  return lines.map(line=>{
    const [frame,stamp,pts,left,right]=line.split(',');
    return {frame:Number(frame),stamp:Number(stamp),pts:Number(pts),left,right};
  });
}

function analysis(record) {
  const {exposure:use,audit,plan,controller,startup}=record;
  if(use) {
    byId('onboard').textContent='处理 '+seconds(use.sim_s)+' · 直接测深 '+use.directly_measured+' 格，直接路面 '+use.directly_roadlike+' 格。';
    const firstPath=plan?.paths?.[0];
    const hard=controller?.direct_near_hard_cells,limited=controller?.short_arcs_limited_by_measured_edges;
    byId('pathCells').textContent=!gravel && Number.isInteger(hard) && Number.isInteger(limited)?
      '本次控制日志 · 近场硬障碍 '+hard+' 格，障碍边缘距离限制 '+limited+' 条短弧。':firstPath ? '首条 '+firstPath.reach_m.toFixed(2)+' m 候选 · 共 '+firstPath.cells+' 格，铺装未确认 '+firstPath.unconfirmed_surface+' 格。' :
      '本次车载记录未列出逐弧的地面格明细。';
  }else if(controller?.candidate_limits) {
    const limits=controller.candidate_limits;
    byId('onboard').textContent='控制日志 · 受地面限制 '+limits.ground+' 条，受边缘限制 '+limits.edge+' 条。';
    byId('pathCells').textContent='近场硬障碍 '+controller.direct_near_hard_cells+' 格。';
  }else if(startup) {
    byId('onboard').textContent='定位判断 · '+(startup.confirmed?'旧图已确认':'尚未确认旧图')+
      (startup.native_scan?' · 实际扫描 '+startup.native_scan.points+' 点':' · 缺少完整扫描');
    byId('pathCells').textContent=startup.confirmed?
      (gravel?'较早雷达候选经新扫描核准。关联曝光保留了同一轮视觉输入。':'双目候选经前向雷达核准。'):
      (startup.visual_reason?'原始视觉记录 · '+startup.visual_reason:'');
  }else {
    byId('onboard').textContent='选取“规划曝光”可核对起步判断的输入。';byId('pathCells').textContent='';
  }
  if(audit) {
    const region=audit.areas[gravel?'gravel_interval':'box_location'];
    byId('patch').textContent=(gravel?'碎石断带核对区':'箱体投影核对区')+' · '+region.cells+' 格，测得平地 '+region.measured+' 格。';
    byId('counts').textContent='直接铺装 '+region.pavement+' 格 · 强路肩 '+region.shoulder+' 格 · 抬高 '+region.raised+' 格';
  }else {
    byId('patch').textContent='所选记录对应的曝光没有起步测深复算。';byId('counts').textContent='';
  }
}

function selected() {return records.get(byId('phase').value);}
function selectRecord() {
  const r=selected(),input=r.input,display=r.frame;
  byId('atFrame').disabled=!display;
  byId('atInput').disabled=!input;
  byId('phaseStamp').textContent='事件 '+seconds(r.simS)+' · '+(display?'同期 '+seconds(display.stamp/1e9)+'，帧 '+display.frame:'尚无相机曝光')+
    (input?' · 关联原图 '+seconds(input.stamp/1e9)+'，帧 '+input.frame:'');
  analysis(r);
}

function render() {
  if(!log || !selected() || !Number.isFinite(video.duration))return;
  if(pinned && (!video.paused || Math.abs(pinned.position-video.currentTime)>.0001))pinned=null;
  const t=pinned?.simS ?? origin+video.currentTime;
  const beforeCamera=t<origin,r=selected();
  byId('film').classList.toggle('before-camera',beforeCamera);
  byId('noImage').hidden=!beforeCamera;video.setAttribute('aria-hidden',String(beforeCamera));
  byId('simClock').textContent=seconds(t);
  byId('viewMode').textContent=beforeCamera?'尚无曝光':
    pinned?.mode==='input'?'本条记录关联的原生双目 · 帧 '+r.input.frame:
    pinned?.mode==='frame'?'事件同期双目 · 帧 '+r.frame.frame:
    t>last.stamp/1e9+.00001?'末次曝光 '+seconds(last.stamp/1e9)+' · 后续物理步 '+seconds(t):'原生录像与实录状态';
  const g=previous(log.gate_states,t,d=>d.now_ns/1e9),c=previous(log.controller_events,t,d=>d.sim_s);
  byId('mapState').textContent=t>=log.score.activation.time_s?
    (gravel?'旧图已确认 · 新扫描核准较早雷达候选':'旧图已确认 · 双目经前向雷达核验'):'旧图尚未确认';
  byId('gate').textContent=g?({map_unconfirmed:'旧图尚未确认',no_fresh_request:'尚无新鲜驱动请求',tracked:'已跟踪'}[g.state]??g.state):'尚无状态';
  const terminal=t>=log.final_progress.source_s;
  byId('order').textContent=!c?'尚未启动':c.event==='mission_started'?'旧图订单已启动':
    (terminal?'终态 · ':'')+c.event+(c.reason?' · '+c.reason:'');
  byId('stateStamp').textContent=c?'最近控制记录 '+seconds(c.sim_s):'';
  const row=previous(motion.rows,t,p=>p[0]),pose=previous(telemetry.rows,t,p=>p[0]);
  for(const w of wheels)byId(w).textContent=row?row[cols['wheel_'+w+'_deg_s']].toFixed(2)+' °/s':'—';
  byId('command').textContent=row?'已应用指令 '+seconds(row[0])+' · 线速度 '+row[cols.linear_cmd_m_s].toFixed(3)+' m/s · 角速度 '+row[cols.angular_cmd_rad_s].toFixed(3)+' rad/s':'尚无已应用指令';
  byId('bodySample').textContent=row?'仿真 '+seconds(row[0])+' · ('+['body_x','body_y','body_z'].map(k=>row[cols[k]].toFixed(5)).join(', ')+') m':'尚无物理步';
  byId('scoreSample').textContent=pose?'仿真 '+seconds(pose[0])+' · 累计 '+(pose[3]*1000).toFixed(6)+' mm':'首条评分姿态尚未到达';
}

function seek(mode) {
  if(!Number.isFinite(video.duration))return;
  const r=selected(),frame=mode==='input'?r.input:r.frame;
  if(!frame && mode!=='event')return;
  const position=frame?(frame.pts+1)/1e6:0;
  const simS=mode==='event'?r.simS:frame.stamp/1e9;
  video.pause();video.currentTime=position;pinned={simS,position,mode};render();
}
function jump(id,mode='event') {byId('phase').value=id;selectRecord();seek(mode);}

async function load() {
  let audit;
  [log,motion,telemetry,audit,frames]=await Promise.all([getJson('events.json'),getJson('motion.json'),getJson('telemetry.json'),getJson('startup-audit.json'),opticalIndex()]);
  if([log,motion,telemetry,audit].some(doc=>doc.run!==runId) || !log.score.activation || frames.length!==599)throw Error('run');
  origin=log.video_origin_sim_s;last=frames.at(-1);
  cols=Object.fromEntries(motion.columns.map((k,i)=>[k,i]));
  const uses=new Map(log.exposures.map(u=>[u.stamp_ns,u]));
  const areas=new Map(audit.comparison.rows.map(a=>[a.stamp_ns,a]));
  const plans=new Map(log.surface_candidates.map(p=>[p.input_stamp_ns,p]));
  const controls=new Map(log.controller_events.map(c=>[c.sim_s,c]));
  const startups=new Map(log.startup_decisions.map(d=>[d.input_stamp_ns,d]));
  const selector=byId('phase');
  function group(label) {const group=document.createElement('optgroup');group.label=label;selector.append(group);return group;}
  function register(group,id,label,simS,inputIndex) {
    const frame=previous(frames,Math.round(simS*1e9),f=>f.stamp);
    const input=Number.isSafeInteger(inputIndex)?frames[inputIndex]:null;
    const exposure=input?uses.get(input.stamp):null,audit=input?areas.get(input.stamp):null;
    records.set(id,{simS,frame,input,exposure,audit,plan:input?plans.get(input.stamp):null,controller:controls.get(simS),startup:input?startups.get(input.stamp):null});
    group.append(new Option(seconds(simS)+' · '+label,id));
  }
  const events=group('原始事件');
  for(const e of log.events)register(events,e.id,e.label,e.sim_s,e.input_frame_index);
  const startup=group('旧图定位判断');
  log.startup_decisions.forEach((d,i)=>register(startup,'startup-'+i,'定位判断 '+(i+1),d.sim_s,d.input_frame_index));
  const samples=group('40 对真正用于起步判断的曝光');
  for(const [i,u] of log.exposures.entries()) {
    const frame=frames[u.input_frame_index],area=areas.get(u.stamp_ns);
    if(!frame || frame.left!==u.left_png_sha256 || frame.right!==u.right_png_sha256 || frame.stamp!==u.stamp_ns ||
      frame.pts!==u.input_video_pts_us || !area || area.left_sha256!==frame.left)throw Error('exposure linkage');
    register(samples,'plan-'+i,'规划曝光 '+(i+1)+' · 帧 '+frame.frame,u.sim_s,u.input_frame_index);
  }
  selector.addEventListener('change',()=>jump(selector.value));
  for(const [id,mode] of [['atEvent','event'],['atFrame','frame'],['atInput','input']])byId(id).addEventListener('click',()=>seek(mode));
  for(const [control,id] of Object.entries({lock:'gate_locked',confirm:'map_confirmed',firstPlan:'plan-0',
      lastPlan:'plan-'+(log.exposures.length-1),endOrder:'terminal',endPhysics:'trace_end'})) {
    if(!records.has(id))throw Error('milestone');
    byId(control).addEventListener('click',()=>jump(id,id.startsWith('plan-')?'input':'event'));
  }
  for(const name of ['seeking','seeked','timeupdate','play'])video.addEventListener(name,render);
  const start=()=>{byId('loading').hidden=true;byId('controls').hidden=false;jump('plan-0','input');};
  if(Number.isFinite(video.duration))start();else video.addEventListener('loadedmetadata',start,{once:true});
}
load().catch(()=>{byId('loading').textContent='尚未取得本趟录像的完整输入与核对记录。';});
