import { byId, directory, getJson, hasFile, video } from './native-run-replay.js';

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

loadObstacleDiagnosis();
