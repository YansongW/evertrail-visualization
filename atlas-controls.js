export function setupAtlasControls(atlas, mission, redraw) {
  const canvas = atlas.canvas,
    bar = document.getElementById('atlasControls');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '场景全貌地图操作');
  const level = document.createElement('output');
  level.setAttribute('aria-label', '地图缩放倍率');

  function draw() {
    level.textContent = Number(atlas.zoom.toFixed(1)) + '×';
    minus.disabled = atlas.zoom <= 1;
    plus.disabled = atlas.zoom >= atlas.world.width / 16;
    redraw();
  }
  function button(id, text, title, action) {
    const b = document.createElement('button');
    b.id = id;
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', () => {
      action();
      draw();
    });
    bar.append(b);
    return b;
  }
  const minus = button('atlasMinus', '−', '缩小地图', () => atlas.zoomAt(1 / 1.7));
  const plus = button('atlasPlus', '+', '放大地图', () => atlas.zoomAt(1.7));
  bar.append(level);
  button('atlasLocate', '车旁', '定位到车辆周边', () =>
    atlas.move(mission.pose.x, mission.pose.z, Math.max(atlas.zoom, 2, atlas.world.width / 90)),
  );
  button('atlasReset', '全图', '还原完整地图', () => atlas.move(0, 0, 1));
  level.textContent = '1×';
  minus.disabled = true;

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const anchor = atlas.point(event);
      if (!anchor) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      atlas.zoomAt(Math.exp(-Math.max(-480, Math.min(480, event.deltaY * unit)) * 0.0024), anchor);
      draw();
    },
    { passive: false },
  );

  let drag = null,
    handled = false;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    handled = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, center: { ...atlas.center } };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!handled && Math.hypot(dx, dy) < 5) return;
    handled = true;
    canvas.classList.add('atlas-dragging');
    const { s } = atlas.geometry();
    atlas.move(drag.center.x - dx / s, drag.center.z - dy / s);
    draw();
  });
  function endDrag(e) {
    if (e.pointerId !== drag?.id) return;
    drag = null;
    canvas.classList.remove('atlas-dragging');
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener(
    'click',
    (e) => {
      if (!handled) return;
      handled = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}
