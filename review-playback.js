import { byId, directory, getJson, hasFile, video } from './native-run-replay.js';

const runId = document.body.dataset.run;
const peer = document.body.dataset.peer;
const map = byId('pathMap'), ctx = map.getContext('2d');
const overlay = byId('peerTrail');
let path, peerPath, origin, background, project, metresToPixels;
let mapIsFull = false;

function line(c, a, b) {
  c.moveTo(a[0],a[1]); c.lineTo(b[0],b[1]);
}

function history(c, rows, count) {
  c.beginPath();
  for (let i = 0; i < count; i++) {
    const xy = project(rows[i][1],rows[i][2]);
    if (i === 0) c.moveTo(...xy);
    else c.lineTo(...xy);
  }
  c.stroke();
}

function baseMap() {
  if (!path) return;
  const {road_xy:faces, goal_xy:goal, poses} = path;
  const start = poses[0].slice(1,3);
  // The mission view includes the entire measured route, the start and the requested goal.
  const bounds = mapIsFull ? faces.flat() : [start,goal,...poses.map(r=>r.slice(1,3))];
  const xs=bounds.map(q=>q[0]), ys=bounds.map(q=>q[1]);
  const lowX=Math.min(...xs), highX=Math.max(...xs), lowY=Math.min(...ys), highY=Math.max(...ys);
  const w=map.width,h=map.height;
  metresToPixels = Math.min(w/(highX-lowX+2.8),h/(highY-lowY+2));
  project = (x,y) => [w*.5+(x-(lowX+highX)/2)*metresToPixels, h*.5-(y-(lowY+highY)/2)*metresToPixels];
  background=document.createElement('canvas'); background.width=w; background.height=h;
  const c=background.getContext('2d');
  c.fillStyle='#17211b';c.fillRect(0,0,w,h);
  const edges=new Map();
  c.beginPath();
  for (const face of faces) {
    c.moveTo(...project(...face[0]));
    for (let i=0; i<face.length;i++) {
      const a=face[i],b=face[(i+1)%face.length],key=[a.join(','),b.join(',')].sort().join('/');
      // Coordinates of shared survey vertices are identical in the exported USD.
      if (edges.has(key)) edges.delete(key); else edges.set(key,[a,b]);
      c.lineTo(...project(...b));
    }
    c.closePath();
  }
  c.fillStyle='#67443c';c.fill();
  c.beginPath();
  for(const [a,b] of edges.values()) line(c,project(...a),project(...b));
  c.strokeStyle='#ca9a88';c.lineWidth=2;c.stroke();
  c.beginPath();
  const [x0,y0]=project(0,0);
  for(let x=(x0%metresToPixels+metresToPixels)%metresToPixels;x<w;x+=metresToPixels)line(c,[x,0],[x,h]);
  for(let y=(y0%metresToPixels+metresToPixels)%metresToPixels;y<h;y+=metresToPixels)line(c,[0,y],[w,y]);
  c.strokeStyle='#afc2ac28';c.lineWidth=1;c.stroke();
  const [gx,gy]=project(...goal);
  c.strokeStyle='#ffe49d';c.lineWidth=2.5;c.beginPath();c.arc(gx,gy,7,0,2*Math.PI);c.stroke();
  c.beginPath();line(c,[gx-10,gy],[gx+10,gy]);line(c,[gx,gy-10],[gx,gy+10]);c.stroke();
  c.fillStyle='#ffe1a4';c.font='18px system-ui';c.fillText('目标',gx+13,gy+4);
  const [sx,sy]=project(...start);c.fillStyle='#f0edda';c.beginPath();c.arc(sx,sy,3,0,2*Math.PI);c.fill();
  c.fillText('起点',sx-15,sy+metresToPixels*.45+20);
  c.fillStyle='#d6e2d3';c.font='15px system-ui';c.fillText('X →   Y ↑',12,22);
  c.strokeStyle='#d6e2d3';c.lineWidth=2;c.beginPath();line(c,[14,h-14],[14+metresToPixels,h-14]);c.stroke();
  c.fillText('1 m',14,h-21);
  drawPose();
}

function drawPose() {
  if(!background) return;
  ctx.drawImage(background,0,0);
  if(!Number.isFinite(origin)) return;
  const rows=path.poses, t=origin+video.currentTime;
  let lo=0,hi=rows.length;
  while(lo+1<hi){const m=(lo+hi)>>1; if(rows[m][0]<=t)lo=m;else hi=m;}
  if(t>=rows[0][0]) {
    ctx.strokeStyle='#a7edba';ctx.lineWidth=5;history(ctx,rows,lo+1);
  }
  if(overlay.checked && peerPath) {
    // Draw the dashed line last so both recordings remain legible where their tracks coincide.
    ctx.setLineDash([8,6]);ctx.strokeStyle='#8bbeff';ctx.lineWidth=2.8;
    history(ctx,peerPath.poses,peerPath.poses.length);ctx.setLineDash([]);
  }
  if(t<rows[0][0]) { byId('mapClock').textContent='等待首条真值采样'; return; }
  const [sim,x,y,yaw]=rows[lo];
  const [sx,sy]=project(x,y);
  ctx.save();ctx.translate(sx,sy);ctx.rotate(-yaw);ctx.scale(metresToPixels,metresToPixels);
  ctx.fillStyle='#244c3cda';ctx.fillRect(-.652,-.438,1.304,.876);ctx.strokeStyle='#b6f4c8';ctx.lineWidth=2/metresToPixels;
  ctx.strokeRect(-.652,-.438,1.304,.876);
  ctx.fillStyle='#ddffdd';ctx.beginPath();ctx.moveTo(.48,0);ctx.lineTo(-.06,-.20);ctx.lineTo(-.06,.20);ctx.closePath();ctx.fill();
  ctx.restore();
  byId('mapClock').textContent=(t>rows.at(-1)[0]?'末次采样 ':'仿真 ')+sim.toFixed(3)+' s · 航向 '+(yaw*180/Math.PI).toFixed(1)+'°';
  map.setAttribute('aria-label','事后测绘路面，采样车体中心 X '+x.toFixed(3)+' m，Y '+y.toFixed(3)+' m，航向 '+(yaw*180/Math.PI).toFixed(1)+' 度');
}

async function loadPath() {
  const survey=await getJson('path.json');
  if(survey.run!==runId || survey.pose_columns?.join(',')!=='sim_s,x_m,y_m,yaw_rad,travel_m' ||
    !survey.poses?.length || !survey.road_xy?.length || survey.goal_xy?.length!==2) throw Error('survey');
  path=survey;baseMap();
  const full=byId('showFullRoad');
  full.disabled=false;
  full.addEventListener('change',()=>{mapIsFull=full.checked;baseMap();});
  for(const name of ['loadedmetadata','timeupdate','seeking','seeked'])video.addEventListener(name,drawPose);
  const url=new URL('../review-'+peer+'-200/path.json',directory);
  const response=await fetch(url);
  if(!response.ok) return;
  const paired=await response.json();
  if(paired.run!=='front180-review-'+peer+'-200-102-r02' || !paired.poses?.length ||
     JSON.stringify(survey.road_xy)!==JSON.stringify(paired.road_xy))return;
  peerPath=paired;overlay.disabled=false;overlay.addEventListener('change',drawPose);
}

function seek(t) {
  if (!Number.isFinite(video.duration) || !Number.isFinite(t)) return;
  video.pause();video.currentTime=Math.min(video.duration,Math.max(0,t));
}

async function loadEvents() {
  const data=await getJson('events.json');
  if(data.run!==runId || !Number.isFinite(data.video_origin_sim_s) || !data.events?.length)throw Error('events');
  origin=data.video_origin_sim_s;drawPose();
  const events=data.events,select=byId('eventSelect');
  for(const e of events) select.add(new Option(e.sim_s.toFixed(3)+' s · '+e.label,e.id));
  const selected=() => {
    const e=events[select.selectedIndex];
    const input=Number.isSafeInteger(e.input_video_pts_us);
    byId('showEventInput').hidden=!input;
    const source=e.source==='body_ground_truth'?'车体真值采样':'控制器记录';
    byId('eventReadout').textContent=source+' · 事件 '+e.sim_s.toFixed(3)+' s · 同期双目曝光 '+(e.ros_sim_stamp_ns/1e9).toFixed(3)+
      ' s · 第 '+e.frame_index+' 帧（从 0 计）'+ (input?' · 决策输入 '+(e.input_stamp_ns/1e9).toFixed(3)+' s，第 '+e.input_frame_index+' 帧':'');
    return e;
  };
  const atEvent = () => seek(Math.ceil((selected().sim_s-origin)*1e6)/1e6);
  // Seek a microsecond inside the source frame interval without altering its recorded stamp.
  byId('showFrame').addEventListener('click',()=>seek((selected().mp4_pts_us+1)/1e6));
  byId('showEventInput').addEventListener('click',()=>seek((selected().input_video_pts_us+1)/1e6));
  byId('showEvent').addEventListener('click',atEvent);select.addEventListener('change',atEvent);
  selected();byId('eventPanel').hidden=false;
  const inputs=data.exposures;
  if(!inputs?.length) return;
  const consume=byId('exposureSelect');
  for(const [i,e] of inputs.entries())consume.add(new Option((i+1)+' / '+inputs.length+' · 曝光 '+(e.stamp_ns/1e9).toFixed(3)+' s',String(i)));
  const input=() => {
    const e=inputs[consume.selectedIndex];
    const review=e.review_tracked==null?'重查关闭':'跟踪 '+e.review_tracked+' 格 · 撤回 '+e.review_withdrawn+' 格';
    byId('exposureReadout').textContent='采集 '+(e.stamp_ns/1e9).toFixed(3)+' s · 导航使用 '+e.sim_s.toFixed(3)+' s · 第 '+
      e.input_frame_index+' 帧 · '+review;
    return e;
  };
  consume.addEventListener('change',input);
  byId('showInput').addEventListener('click',()=>seek((input().input_video_pts_us+1)/1e6));
  byId('showConsumed').addEventListener('click',()=>seek(Math.ceil((input().sim_s-origin)*1e6)/1e6));
  input();byId('exposurePanel').hidden=false;
}

if(hasFile('path.json')) loadPath().catch(()=>{ if(!path)byId('mapClock').textContent='本趟测绘轨迹暂不可用'; });
if(hasFile('events.json')) loadEvents().catch(()=>{ byId('eventPanel').hidden=true; });
