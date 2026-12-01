// One IndexedDB database per origin. Keep sensor frames and operator actions for each run ID.
const $ = id => document.getElementById(id);
const encoder = new TextEncoder();
const streams = ['imu','lidar','semantics','control','poses','events'];
const labels = {running:'运行中',paused:'已暂停',arrived:'已到达',blocked:'受阻',
  reset:'更换任务或重置',left:'离开页面',snapshot:'已保存进度'};
const requestResult = req => new Promise((resolve,reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
function dbOpen() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('evertrail-browser-runs-v1',1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('runs',{keyPath:'id'});
      req.result.createObjectStore('chunks',{keyPath:['run','seq']});
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function transactionDone(tx) {
  return new Promise((resolve,reject) => {
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(tx.error || Error('记录事务未完成'));
  });
}
function tarHeader(name,size,time) {
  const h = new Uint8Array(512);
  const str = (at,s) => h.set(encoder.encode(s),at);
  const oct = (at,n,v) => str(at,v.toString(8).padStart(n-1,'0')+'\0');
  str(0,name); oct(100,8,0o644); oct(108,8,0); oct(116,8,0);
  oct(124,12,size); oct(136,12,Math.floor(time/1000));
  str(148,'        '); str(156,'0'); str(257,'ustar\0'); str(263,'00');
  str(148,h.reduce((a,b)=>a+b,0).toString(8).padStart(6,'0')+'\0 ');
  return h;
}
async function* tarRun(db,run) {
  const manifest = encoder.encode(JSON.stringify(run,null,2)+'\n');
  yield tarHeader('manifest.json',manifest.length,run.started);
  yield manifest; yield new Uint8Array((512-manifest.length%512)%512);
  for (const key of streams) {
    yield tarHeader(key+'.jsonl',run.bytes[key],run.started);
    for (let first=0; first<run.chunks; first+=32) {
      const range = IDBKeyRange.bound([run.id,first],[run.id,Math.min(first+31,run.chunks-1)]);
      const rows = await requestResult(db.transaction('chunks').objectStore('chunks').getAll(range));
      for (const row of rows) if (row.files[key]) yield encoder.encode(row.files[key]);
    }
    yield new Uint8Array((512-run.bytes[key]%512)%512);
  }
  yield new Uint8Array(1024);
}
async function downloadRun(db,run) {
  const records = tarRun(db,run);
  let stream = new ReadableStream({
    async pull(c) {const r=await records.next(); if(r.done)c.close(); else c.enqueue(r.value);},
    cancel() {return records.return();}
  });
  const gzip = typeof CompressionStream === 'function';
  if (gzip) stream = stream.pipeThrough(new CompressionStream('gzip'));
  const href = URL.createObjectURL(await new Response(stream).blob());
  const a=document.createElement('a');a.href=href;a.download=run.id+(gzip?'.tar.gz':'.tar');
  a.click();setTimeout(()=>URL.revokeObjectURL(href),60000);
}
const blank = value => Object.fromEntries(streams.map(k=>[k,value]));
async function buildInfo() {
  try {
    const response=await fetch('./release.json',{cache:'no-cache'});
    if(!response.ok) throw Error('local edition');
    const manifest=await response.json();
    return {edition:manifest.edition, modules:Object.fromEntries(Object.entries(manifest.files).filter(([name])=>
      ['model.js','camp-path.js','expedition.js','front-lidar.js','seed-map.js','run-archive.js'].includes(name)))};
  } catch {return {edition:'workstation',releaseManifest:'unavailable'};}
}
export function setupArchive(m,world,initialObservation,notify) {
  let db, run, latest=initialObservation, files=blank(''), flushAt=0, pending=Promise.resolve();
  let failure=null;
  function storageFailure(e) {
    failure=e;
    if(m.status==='running')m.pause();
    $('recordingState').textContent = '记录保存失败 · '+(e.name || e.message);
    notify('运行记录无法保存，模型已暂停。此前已提交的数据可在运行记录中下载。');
  }
  const dbReady = dbOpen().then(v=>{db=v;}).catch(storageFailure);
  const build = buildInfo();
  function line(key,obj) {
    files[key]+=JSON.stringify(obj)+'\n';
    run.counts[key]++;
  }
  function flush() {
    if(!run || !db || failure)return pending;
    const tx=db.transaction(['runs','chunks'],'readwrite');
    if (streams.some(k=>files[k].length)) {
      for (const k of streams)run.bytes[k]+=encoder.encode(files[k]).length;
      tx.objectStore('chunks').put({run:run.id,seq:run.chunks++,files});
      files=blank('');
    }
    tx.objectStore('runs').put(run);
    pending=transactionDone(tx).catch(storageFailure);
    flushAt=performance.now();
    return pending;
  }
  function event(name,details={}) {
    if(!run)return;
    line('events',{t:m.elapsed,wall:new Date().toISOString(),name,...details});
  }
  function observe(f) {
    latest=f;
    if(!run || failure)return;
    line('lidar',{t:f.t,revision:f.revision,origin:f.scanOrigin,hits:f.scan,rays:f.rays});
    if (f.road)line('semantics',{t:f.t,...f.road});
  }
  function step(f) {
    if(!run || failure)return;
    if (f.t > run.elapsedSimS) line('imu',{t:f.t,...f.imu});
    line('control',{t:f.t,command:f.command,speedMps:f.speedMps,status:f.status});
    line('poses',{t:f.t,estimated:f.estimate,truth:f.truth,distanceM:f.distanceM});
    run.elapsedSimS=f.t;run.distanceM=f.distanceM;run.lastScore=f.score;run.status=f.status;
    if (f.status==='blocked' || f.status==='arrived')finish(f.status,m.message);
    else if (performance.now()-flushAt>500 || files.lidar.length>250000)flush();
  }
  function finish(status,reason) {
    if(!run)return;
    event(status,{reason,modelEvents:m.campScore?.events});
    run.status=status;run.finished=new Date().toISOString();
    flush();run=null;
    $('recordingState').textContent='本趟已归档';
  }
  async function start() {
    await dbReady;
    const version=await build;
    if (!db || failure)throw Error('当前浏览器无法持久保存本趟记录。');
    if (run) {run.status='running';event('resume');flush();return;}
    const stamp=new Date();
    const nonce=crypto.getRandomValues(new Uint32Array(2)).join('-');
    run={schema:1,id:'browser-'+stamp.toISOString().replace(/[:.]/g,'-')+'-'+nonce,
      started:stamp.getTime(),startedUtc:stamp.toISOString(),version,source:'browser_kinematic_model',
      controller:'EverTrail browser local navigation in model.js; no ROS or Isaac runtime',
      channels:{imu:'simulated planar inertial values at model updates; SI units',
        lidar:'idealized single front scan; u forward, v right, dy up in metres; scan origin uses estimated pose',
        semantics:'ideal forward material labels when used by this controller',
        control:'model velocity commands; metres/s and radians/s',poses:'estimated and simulated truth in local metres/radians',
        stereo:'not generated',rosbag:'not generated'},
      scene:{url:location.pathname+location.search,terrain:world.terrain.id,profile:world.seedMap?.profile,
        dimensionsM:[world.width,world.depth],roadWidthM:world.campPath?.widthM,referenceRouteM:world.expedition?.routeLengthM,
        lidar:world.lidar,a:{...m.a},b:{...m.b}},status:'running',elapsedSimS:m.elapsed,distanceM:m.distance,
      chunks:0,counts:blank(0),bytes:blank(0)};
    files=blank('');event('start',{instruction:$('instruction').value});
    if(latest)observe(latest);
    await flush();
    if(failure)throw failure;
    $('recordingState').textContent='正在记录本趟';
  }
  function pause() {
    if(!run)return;
    event('pause');run.status='paused';flush();$('recordingState').textContent='已保存暂停位置';
  }
  m.onObservation=observe;m.onStep=step;
  m.onBeforeReset=()=>finish('reset','任务、起点或终点已更改');
  window.addEventListener('pagehide',()=>{if(m.status==='running')m.pause();finish('left','离开页面');});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush();});
  async function refresh() {
    await dbReady;if(!db)return;
    await flush();
    const list=$('browserRunList');
    const rows=await requestResult(db.transaction('runs').objectStore('runs').getAll());
    list.replaceChildren();
    if(!rows.length){list.textContent='这个浏览器还没有运行记录。启动一次浏览器演示后会自动保存。';return;}
    for(const item of rows.sort((a,b)=>b.started-a.started)) {
      const row=document.createElement('li'), desc=document.createElement('div'), button=document.createElement('button');
      const when=new Date(item.started).toLocaleString('zh-CN',{hour12:false});
      const state=item.status==='running' && item.id!==run?.id ? '已存检查点 · 无结束记录' : labels[item.status]||item.status;
      desc.textContent=when+' · '+item.scene.a.name+' → '+item.scene.b.name+' · '+state+' · '+item.distanceM.toFixed(1)+' m';
      button.textContent='下载本趟';button.type='button';button.dataset.runId=item.id;
      button.onclick=async()=>{button.disabled=true;try{await downloadRun(db,item);}catch(e){$('recordingState').textContent='下载未完成 · '+e.message;}finally{button.disabled=false;}};
      row.append(desc,button);list.append(row);
    }
  }
  $('runLog').onclick=async()=>{$('runModal').showModal();await refresh();};
  $('refreshRuns').onclick=refresh;
  return {start,pause,event};
}
