import { byId, getJson, hasFile, video } from './native-run-replay.js';

// All 40 views on a run share a metric scale. Only recorded proposal points
// are connected. The robot origin is a separate marker.
function drawProposal(canvas, event, bounds) {
  const ctx = canvas.getContext('2d');
  const { x0, x1, y0, y1 } = bounds;
  const margin = 18;
  const scale = Math.min((canvas.width - 2*margin) / (x1-x0), (canvas.height - 2*margin) / (y1-y0));
  const x = m => margin + (m-x0) * scale;
  const y = m => canvas.height/2 - (m-(y0+y1)/2) * scale;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#34463a';
  ctx.beginPath();
  for (let i=x0; i<=x1; i++) { ctx.moveTo(x(i),y(y0)); ctx.lineTo(x(i),y(y1)); }
  for (let i=y0; i<=y1; i++) { ctx.moveTo(x(x0),y(i)); ctx.lineTo(x(x1),y(i)); }
  ctx.stroke();
  ctx.fillStyle = '#edf1e9';
  ctx.fillRect(x(0)-3, y(0)-3, 6, 6);
  ctx.beginPath();
  for (const [i,[forward,left]] of event.local_model_xy_m.entries()) {
    if (i === 0) ctx.moveTo(x(forward),y(left));
    else ctx.lineTo(x(forward),y(left));
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#95dbc1';
  ctx.stroke();
  const [forward,left] = event.lookahead_xy_m;
  ctx.beginPath(); ctx.arc(x(forward),y(left),5,0,2*Math.PI);
  ctx.fillStyle = '#e9b168'; ctx.fill();
}

async function loadDecisions() {
  if (!hasFile('decisions.json')) return;
  const data = await getJson('decisions.json');
  if (data.run !== document.body.dataset.run || !Array.isArray(data.events)) return;
  const proposals = data.events.filter(e => e.event === 'viplanner_proposal');
  if (!proposals.length) return;
  const points = [[0,0], ...proposals.flatMap(e => e.local_model_xy_m)];
  const bounds = {
    x0: Math.floor(Math.min(...points.map(p => p[0]))), x1: Math.ceil(Math.max(...points.map(p => p[0]))),
    y0: Math.floor(Math.min(...points.map(p => p[1]))), y1: Math.ceil(Math.max(...points.map(p => p[1]))),
  };
  const select = byId('proposalSelect');
  for (const [i, event] of proposals.entries()) {
    select.add(new Option(`第 ${i + 1} 次 · ${event.sim_s.toFixed(3)} s`, String(i)));
  }
  function selected() { return proposals[Number(select.value)]; }
  function showProposal() {
    const e = selected();
    drawProposal(byId('proposalPlot'), e, bounds);
    byId('proposalReason').textContent = e.accepted ? '已接受' : '已拒绝 · ' + e.reason;
    byId('proposalCurve').textContent = Number.isFinite(e.requested_curvature_per_m)
      ? e.requested_curvature_per_m.toFixed(4) + ' m⁻¹' : '未记录';
    byId('proposalStamp').textContent = `${(e.stamp_ns / 1e9).toFixed(3)} s · 第 ${e.input_frame_index} 帧（从 0 计）`;
  }
  function seek(time) {
    if (!Number.isFinite(time) || time < 0 || time >= video.duration) return;
    video.pause();
    video.currentTime = time;
    video.scrollIntoView({block:'nearest'});
  }
  const terminal = data.events.findLast(e => e.event === 'failed' || e.terminal);
  if (terminal) {
    byId('terminalEvent').textContent = `原生终态 · ${terminal.sim_s.toFixed(3)} s · ${terminal.reason}`;
  }
  select.addEventListener('change', showProposal);
  byId('atDecision').addEventListener('click', () => seek(Math.ceil(selected().video_time_s * 1e6) / 1e6));
  byId('atExposure').addEventListener('click', () => seek((selected().input_video_pts_us + 1) / 1e6));
  function enablePlayback() {
    byId('atDecision').disabled = false;
    byId('atExposure').disabled = false;
  }
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) enablePlayback();
  else video.addEventListener('loadedmetadata', enablePlayback, {once:true});
  showProposal();
  byId('proposalPanel').hidden = false;
  byId('decisionPending').hidden = true;
  if (!byId('offlineRows') || !hasFile('offline.json')) return;
  const offline = await getJson('offline.json');
  if (offline.run !== data.run) return;
  for (const moment of offline.moments) {
    const row = byId('offlineRows').insertRow();
    const index = proposals.findIndex(e => e.stamp_ns === moment.policy_exposure_ns &&
      Math.abs(e.sim_s - moment.decision_ns / 1e9) < 1e-6);
    const time = (moment.decision_ns / 1e9).toFixed(3) + ' s';
    const first = row.insertCell();
    if (index === -1) {
      first.textContent = time;
    } else {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = time;
      button.title = '定位原生提案及模型输入';
      button.addEventListener('click', () => {
        select.value = String(index);
        showProposal();
        byId('atExposure').click();
        select.focus({preventScroll:true});
      });
      first.append(button);
    }
    row.insertCell().textContent = moment.model_curvature_per_m.toFixed(3) + ' m⁻¹';
    row.insertCell().textContent = moment.unsupported_rear_right_ground_distance_m.toFixed(3) + ' m';
    row.insertCell().textContent = moment.offline_straight_m > 0
      ? '直行 ' + moment.offline_straight_m.toFixed(2) + ' m' : '等待';
  }
  byId('offlineTable').hidden = false;
}
loadDecisions().catch(() => { byId('decisionPending').textContent = '本趟决策清单暂不可用。'; });
