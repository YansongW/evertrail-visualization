const exportedFiles = document.documentElement.dataset.files;
const available = exportedFiles === undefined ? null : new Set(exportedFiles.split(' '));
const hasFile = name => available === null || available.has(name);
const directory = new URL('./native/red-clear-200/', document.baseURI);
const byId = id => document.getElementById(id);
const video = byId('stereo');
const videoStatus = byId('videoStatus');
const readout = byId('readout');
let telemetry;

async function getJson(file) {
  const response = await fetch(new URL(file, directory));
  if (!response.ok) throw new Error(file);
  return response.json();
}

function positionAtPlaybackTime() {
  if (!telemetry) return;
  const { rows, video_origin_sim_s: origin } = telemetry;
  const at = origin + video.currentTime;
  if (at < rows[0][0]) {
    readout.textContent = '等待首条真值采样';
    return;
  }
  if (at > rows.at(-1)[0]) {
    readout.textContent = '真值采样已结束';
    return;
  }

  // Select the most recent recorded sample at or before the video instant.
  let lower = 0, upper = rows.length;
  while (lower + 1 < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (rows[middle][0] <= at) lower = middle;
    else upper = middle;
  }
  const [time, x, y, distance] = rows[lower];
  readout.textContent = `仿真 ${time.toFixed(2)} s · X ${x.toFixed(3)} m · Y ${y.toFixed(3)} m · 已行驶 ${distance.toFixed(3)} m`;
}

async function loadTelemetry() {
  try {
    if (!hasFile('telemetry.json')) throw new Error('telemetry');
    const data = await getJson('telemetry.json');
    if ((data.run && data.run !== 'front180-red-clear-200-102-r01') ||
        data.columns?.join(',') !== 'sim_s,x_m,y_m,travel_m' ||
        !Number.isFinite(data.video_origin_sim_s) || !Array.isArray(data.rows) || !data.rows.length ||
        !data.rows.every((row, i) => Array.isArray(row) && row.length === 4 &&
          row.every(Number.isFinite) && (i === 0 || row[0] >= data.rows[i-1][0]))) {
      throw new Error('telemetry');
    }
    telemetry = data;
    positionAtPlaybackTime();
    for (const button of byId('moments').querySelectorAll('button')) {
      // MP4 timestamps are microsecond integers. Seek at or just after the event.
      const relative = Number(button.dataset.simTime) - data.video_origin_sim_s;
      const playbackTime = Math.ceil(relative * 1e6) / 1e6;
      button.disabled = playbackTime < 0 || playbackTime > video.duration;
      button.addEventListener('click', () => {
        video.pause();
        video.currentTime = playbackTime;
      });
    }
    byId('moments').hidden = false;
  } catch {
    readout.textContent = '时间对齐的真值采样暂不可用';
  }
}

async function loadObstacleDiagnosis() {
  if (!hasFile('obstacle-diagnosis.json')) return;
  let diagnosis;
  try {
    diagnosis = await getJson('obstacle-diagnosis.json');
  } catch {
    return;
  }
  if (diagnosis.run !== 'front180-red-clear-200-102-r01') return;
  byId('obstacleJson').hidden = false;
  if (hasFile('obstacle-diagnosis.png')) {
    const image = byId('obstacleImage');
    image.addEventListener('load', () => { byId('obstacleFigure').hidden = false; }, { once:true });
    image.src = new URL('obstacle-diagnosis.png', directory);
  }

  const frameLabels = {
    write:'写入障碍格',
    reobserve_1:'清空观测 A',
    reobserve_2:'清空观测 B',
  };
  function showFrameLinks() {
    if (!Array.isArray(diagnosis.frames)) return;
    const controls = byId('obstacleFrames');
    for (const frame of diagnosis.frames) {
      if (!Object.hasOwn(frameLabels, frame.role) ||
          !Number.isSafeInteger(frame.ros_sim_stamp_ns) || frame.ros_sim_stamp_ns < 0 ||
          !Number.isSafeInteger(frame.mp4_pts_us) || frame.mp4_pts_us < 0) continue;
      // Seek inside the exposure. Chromium may truncate an exact decimal
      // boundary by one microsecond and display the preceding frame.
      const time = (frame.mp4_pts_us + 1) / 1e6;
      if (time >= video.duration) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.title = `ROS ${frame.ros_sim_stamp_ns} ns · 视频 PTS ${frame.mp4_pts_us} μs`;
      button.textContent = `查看 ${(frame.ros_sim_stamp_ns / 1e9).toFixed(3)} s · ${frameLabels[frame.role]}`;
      button.addEventListener('click', () => {
        video.pause();
        video.currentTime = time;
        byId('videoTitle').scrollIntoView({ block:'start' });
        video.focus({ preventScroll:true });
      });
      controls.append(button);
    }
    controls.hidden = controls.childElementCount === 0;
    byId('obstacleTiming').hidden = controls.hidden;
  }
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) showFrameLinks();
  else video.addEventListener('loadedmetadata', showFrameLinks, { once:true });
}

function showArchive(prefix, archive) {
  if (typeof archive?.url !== 'string' || !archive.url.startsWith('https://') ||
      !Number.isSafeInteger(archive.bytes) || archive.bytes < 1 ||
      !/^[a-f0-9]{64}$/i.test(archive.sha256 ?? '')) return;
  let url;
  try { url = new URL(archive.url); } catch { return; }
  const link = byId(prefix + 'Link');
  link.href = url.href;
  link.textContent += ' · ' + (archive.bytes / 1e6).toFixed(1) + ' MB';
  link.hidden = false;
  byId(prefix + 'Status').hidden = true;
  const digest = byId(prefix + 'Digest');
  digest.textContent = 'SHA-256 · ' + archive.sha256;
  digest.hidden = false;
}

async function loadRun() {
  for (const [file, id] of [['checks.json', 'checkManifest'], ['controller.json', 'controllerManifest']]) {
    if (available) {
      byId(id).hidden = !available.has(file);
    } else {
      // The source tree is served by the workstation without export metadata.
      fetch(new URL(file, directory), { method:'HEAD' })
        .then(response => { byId(id).hidden = !response.ok; })
        .catch(() => {});
    }
  }
  let run;
  try {
    if (!hasFile('run.json')) throw new Error('run');
    run = await getJson('run.json');
    if (run.run !== 'front180-red-clear-200-102-r01') throw new Error('run');
  } catch {
    videoStatus.textContent = '本趟原生双目回放尚未就绪。';
    readout.textContent = '等待本趟原生录像';
    return;
  }
  byId('runManifest').hidden = false;
  showArchive('publicArchive', run.public_archive);
  showArchive('originalArchive', run.original_archive);
  const rgb = run.rgb_reference?.file;
  if (run.frame_index?.file === 'frame-index.csv.gz' && hasFile('frame-index.csv.gz')) byId('frameIndex').hidden = false;
  if (rgb === 'rgb-left.mp4' && hasFile(rgb)) {
    byId('rgbLink').href = new URL(rgb, directory);
    byId('rgbRow').hidden = false;
  }
  if (run.stereo_video?.file !== 'stereo.mp4' || !hasFile('stereo.mp4')) {
    videoStatus.textContent = '本趟原生双目回放尚未就绪。';
    readout.textContent = '等待本趟原生录像';
    return;
  }
  if (hasFile('stereo-first.png') && run.stills?.some(frame => frame.file === 'stereo-first.png')) {
    video.poster = new URL('stereo-first.png', directory);
  }
  const camera = run.stereo_video;
  if (Number.isInteger(camera.frames) && camera.native_pixels_per_eye?.length === 2) {
    const [width, height] = camera.native_pixels_per_eye;
    byId('videoInfo').textContent = `${camera.frames} 对同步灰度图像 · 左 / 右各 ${width} × ${height} · 底栏显示原始采集时刻。可在播放器中拖动时间。`;
  }
  video.addEventListener('loadedmetadata', () => {
    videoStatus.hidden = true;
    video.hidden = false;
    loadTelemetry();
  }, { once:true });
  video.addEventListener('error', () => {
    video.hidden = true;
    videoStatus.hidden = false;
    videoStatus.textContent = '原生双目视频暂时无法播放，可在运行清单中核对来源。';
    readout.textContent = '等待可播放的时间轴';
  });
  for (const event of ['timeupdate','seeking','seeked']) video.addEventListener(event, positionAtPlaybackTime);
  video.hidden = false;
  video.src = new URL('stereo.mp4', directory);
}
loadRun();
loadObstacleDiagnosis();
