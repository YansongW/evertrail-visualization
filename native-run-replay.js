const exportedFiles = document.documentElement.dataset.files;
const available = exportedFiles === undefined ? null : new Set(exportedFiles.split(' '));
export const hasFile = name => available === null || available.has(name);
const runId = document.body.dataset.run;
export const directory = new URL(document.body.dataset.media, document.baseURI);
export const byId = id => document.getElementById(id);
const leftCamera = document.body.dataset.camera === 'left';
const millimetreTravel = leftCamera && document.body.dataset.travelUnit !== 'm';
const cameraName = leftCamera ? '原生左目' : '原生双目';
export const video = byId(leftCamera ? 'leftVideo' : 'stereo');
const videoStatus = byId('videoStatus');
const readout = byId('readout');
let telemetry;

export async function getJson(file) {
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
  const travel = millimetreTravel ? (distance * 1000).toFixed(3) + ' mm' : distance.toFixed(3) + ' m';
  readout.textContent = `仿真 ${time.toFixed(2)} s · X ${x.toFixed(millimetreTravel ? 5 : 3)} m · Y ${y.toFixed(millimetreTravel ? 5 : 3)} m · 已行驶 ${travel}`;
}

async function loadTelemetry() {
  try {
    if (!hasFile('telemetry.json')) throw new Error('telemetry');
    const data = await getJson('telemetry.json');
    if ((data.run && data.run !== runId) ||
        data.columns?.join(',') !== 'sim_s,x_m,y_m,travel_m' ||
        !Number.isFinite(data.video_origin_sim_s) || !Array.isArray(data.rows) || !data.rows.length ||
        !data.rows.every((row, i) => Array.isArray(row) && row.length === 4 &&
          row.every(Number.isFinite) && (i === 0 || row[0] >= data.rows[i-1][0]))) {
      throw new Error('telemetry');
    }
    telemetry = data;
    positionAtPlaybackTime();
    const moments = byId('moments');
    if (!moments) return;
    for (const button of moments.querySelectorAll('button')) {
      // MP4 timestamps are microsecond integers. Seek at or just after the event.
      const relative = Number(button.dataset.simTime) - data.video_origin_sim_s;
      const playbackTime = Math.ceil(relative * 1e6) / 1e6;
      button.disabled = playbackTime < 0 || playbackTime > video.duration;
      button.addEventListener('click', () => {
        video.pause();
        video.currentTime = playbackTime;
      });
    }
    moments.hidden = false;
  } catch {
    readout.textContent = '时间对齐的真值采样暂不可用';
  }
}

function showArchive(prefix, archive) {
  if (typeof archive?.url !== 'string' || !archive.url.startsWith('https://') ||
      !Number.isSafeInteger(archive.bytes) || archive.bytes < 1 ||
      !/^[a-f0-9]{64}$/i.test(archive.sha256 ?? '')) return;
  let url;
  try { url = new URL(archive.url); } catch { return; }
  const link = byId(prefix + 'Link');
  if (!link) return;
  link.href = url.href;
  link.textContent += ' · ' + (archive.bytes / 1e6).toFixed(1) + ' MB';
  link.hidden = false;
  byId(prefix + 'Status').hidden = true;
  const digest = byId(prefix + 'Digest');
  digest.textContent = 'SHA-256 · ' + archive.sha256;
  digest.hidden = false;
}

async function loadRun() {
  for (const element of document.querySelectorAll('[data-optional-file]')) {
    const file = element.dataset.optionalFile;
    const show = () => {
      const image = element.querySelector('img[data-filename]');
      if (image) image.src = new URL(image.dataset.filename, directory);
      element.hidden = false;
    };
    if (available) {
      if (available.has(file)) show();
    } else {
      fetch(new URL(file, directory), { method:'HEAD' })
        .then(response => { if (response.ok) show(); })
        .catch(() => {});
    }
  }
  let run;
  try {
    if (!hasFile('run.json')) throw new Error('run');
    run = await getJson('run.json');
    if (run.run !== runId) throw new Error('run');
  } catch {
    videoStatus.textContent = '本趟' + cameraName + '回放尚未就绪。';
    readout.textContent = '等待本趟原生录像';
    return;
  }
  byId('runManifest').hidden = false;
  if (leftCamera || document.body.dataset.archive === 'download') {
    if (hasFile('download.json')) {
      getJson('download.json').then(entry => {
        showArchive('publicArchive', entry);
        if (entry.original_archive) showArchive('originalArchive', entry.original_archive);
      }).catch(() => {});
    }
  } else {
    showArchive('publicArchive', run.public_archive);
  }
  showArchive('originalArchive', run.original_archive);
  const rgb = run.rgb_reference?.file;
  if ((leftCamera || run.frame_index?.file === 'frame-index.csv.gz') && hasFile('frame-index.csv.gz')) byId('frameIndex').hidden = false;
  if (!leftCamera && rgb === 'rgb-left.mp4' && hasFile(rgb)) {
    byId('rgbLink').href = new URL(rgb, directory);
    byId('rgbRow').hidden = false;
  }
  const camera = leftCamera ? run.left_video : run.stereo_video;
  const movie = leftCamera ? 'left.mp4' : 'stereo.mp4';
  if (camera?.file !== movie || !hasFile(movie)) {
    videoStatus.textContent = '本趟' + cameraName + '回放尚未就绪。';
    readout.textContent = '等待本趟原生录像';
    return;
  }
  if (leftCamera && hasFile('left-first.png')) {
    video.poster = new URL('left-first.png', directory);
  } else if (!leftCamera && hasFile('stereo-first.png') && run.stills?.some(frame => frame.file === 'stereo-first.png')) {
    video.poster = new URL('stereo-first.png', directory);
  }
  if (leftCamera && Number.isInteger(camera.frames)) {
    byId('videoInfo').textContent = `${camera.frames} 帧原生左目灰度图像 · ${camera.width} × ${camera.height} · 按 ROS 曝光时戳播放`;
  } else if (Number.isInteger(camera.frames) && camera.native_pixels_per_eye?.length === 2) {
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
    videoStatus.textContent = cameraName + '视频暂时无法播放，可在运行清单中核对来源。';
    readout.textContent = '等待可播放的时间轴';
  });
  for (const event of ['timeupdate','seeking','seeked']) video.addEventListener(event, positionAtPlaybackTime);
  video.hidden = false;
  const recordingUrl = new URL(movie, directory);
  if (document.body.dataset.bufferRecording !== 'full') {
    video.src = recordingUrl;
    return;
  }
  // These short recordings support a jump to the last exposure on the first
  // visit. A full GET avoids a second CDN range request for a distant keyframe.
  videoStatus.textContent = '正在载入整段原始录像…';
  try {
    const response = await fetch(recordingUrl);
    if (!response.ok) throw new Error('读取录像失败');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== camera.bytes) throw new Error('录像长度与运行清单不符');
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      if (hex !== camera.sha256) throw new Error('录像与运行清单的 SHA-256 不符');
    }
    video.src = URL.createObjectURL(new Blob([bytes], {type: 'video/mp4'}));
  } catch (error) {
    videoStatus.hidden = false;
    videoStatus.textContent = error.message + '。重新加载页面可重试。';
  }
}
loadRun();
