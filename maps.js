import {paintExpeditionRoute} from './expedition-render.js';
import { paintSeedTerrain } from './seed-editor.js';
// Local display coordinates: east is +x, north is -z. The atlas alone reads world geometry.
function surface(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return null;
  const ratio = Math.min(2, devicePixelRatio || 1);
  const w = Math.round(width * ratio),
    h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, width, height };
}
function path(ctx, points, px, pz, color, width, dash = []) {
  if (!points?.length) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(px(p.x), pz(p.z)) : ctx.moveTo(px(p.x), pz(p.z))));
  ctx.stroke();
  ctx.setLineDash([]);
}
// A readable minimum size at regional scale, then the Ranger's footprint at
// close zoom. The chevron is vehicle heading and the line is its front edge.
function vehicle(ctx, x, z, yaw, color, pixelsPerMeter) {
  ctx.save();
  ctx.translate(x, z);
  ctx.rotate(yaw);
  const scale = Math.max(1, pixelsPerMeter * 1.304 / 17);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#1c2826';
  ctx.strokeStyle = '#c5d0c9';
  ctx.lineWidth = 0.65;
  for (const axle of [-5.8, 5.8]) {
    for (const side of [-4.5, 4.5]) {
      ctx.beginPath();
      ctx.roundRect(axle - 2.2, side - 1.35, 4.4, 2.7, 0.75);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.beginPath();
  ctx.roundRect(-8.5, -4.1, 17, 8.2, 1.6);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#23332b';
  ctx.lineWidth = 1;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#294642';
  ctx.fillRect(6.1, -2.3, 1.4, 4.6);
  ctx.beginPath();
  ctx.moveTo(10.2, -2);
  ctx.lineTo(12.7, 0);
  ctx.lineTo(10.2, 2);
  ctx.strokeStyle = '#142419';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#e2efe8';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
}
function tag(ctx, x, z, text, color = '#dae7d3') {
  ctx.font = '12px system-ui,sans-serif';
  const width = ctx.measureText(text).width + 10;
  ctx.fillStyle = '#15261ef2';
  ctx.fillRect(x, z - 15, width, 20);
  ctx.fillStyle = color;
  ctx.fillText(text, x + 5, z);
}
// Overview only. Pad furniture and the full route are visible to the operator.
function campsiteAtlas(c, world, px, pz, s) {
  const camp=world.campPath;
  c.save();
  c.beginPath();c.rect(px(-32),pz(-32),world.width*s,world.depth*s);c.clip();
  c.fillStyle='#869075';c.fillRect(px(-32),pz(-32),world.width*s,world.depth*s);
  c.fillStyle='#788469';
  const mottled=(x,z)=>Math.sin(x*11.7+z*.93)*Math.cos(z*9.57+x*.63);
  for(let j=-32;j<32;j+=1.2)for(let i=-32;i<32;i+=1.2){
    if(mottled(i,j)>.13)c.fillRect(px(i),pz(j),s*.7,s*.6);
  }
  for(const tree of world.trees){
    const r=Math.max(.78,tree.h*.17)*s;c.beginPath();c.arc(px(tree.x),pz(tree.z),r,0,2*Math.PI);
    c.fillStyle=tree.kind==='pine'?'#4f6251':'#626e52';c.fill();
    c.strokeStyle='#485b4a';c.lineWidth=.65;c.stroke();
  }
  const drawStrip=(width,color)=>{
    c.beginPath();
    for(const sign of [1,-1])for(let i=0;i<=256;i++){
      const x=sign*(i/4-32),p=camp.pointAt(x,sign*width/2);
      if(sign===1 && i===0)c.moveTo(px(p.x),pz(p.z)); else c.lineTo(px(p.x),pz(p.z));
    }
    c.closePath();c.fillStyle=color;c.fill();
  };
  drawStrip(camp.widthM+2*camp.shoulderM,'#868c90');
  drawStrip(camp.widthM,'#985f59');
  for(const [i,p] of camp.pads.entries()){
    c.save();c.translate(px(p.x),pz(p.z));c.rotate(p.yaw);c.scale(s,s);
    c.fillStyle='#bdaf8e';c.strokeStyle='#8c7a61';c.lineWidth=.10;
    c.fillRect(-p.lengthM/2,-p.widthM/2,p.lengthM,p.widthM);
    c.strokeRect(-p.lengthM/2,-p.widthM/2,p.lengthM,p.widthM);
    if(i===0||i===2||i===4){
      c.translate(-p.lengthM*.15,0);c.rotate(i===2?-.49:.62);c.fillStyle=i===2?'#897460':'#536158';
      c.beginPath();c.roundRect(-1.49,-1.05,2.98,2.1,.53);c.fill();
      c.strokeStyle='#c6c18c';c.beginPath();c.moveTo(-.87,-.88);c.lineTo(-.78,.88);c.moveTo(.77,-.9);c.lineTo(.92,.9);c.stroke();
    }else if(i===1){c.fillStyle='#766752';c.fillRect(-.86,-.34,1.72,.68);c.fillRect(-.8,-.69,1.60,.15);c.fillRect(-.8,.55,1.60,.15);}
    c.restore();
  }
  c.restore();
}
export class Atlas {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.world = world;
    this.full = null;
    this.zoom = 1;
    this.center = { x: 0, z: 0 };
    this.tiles = new Map();
  }
  geometry() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const fit = Math.min((width - 18) / this.world.width, (height - 18) / this.world.depth);
    return { width, height, s: fit * this.zoom };
  }
  move(x, z, zoom = this.zoom) {
    this.zoom = Math.max(1, Math.min(this.world.width / 16, zoom));
    const limit = (size) => (size * (1 - 1 / this.zoom)) / 2;
    this.center.x = Math.max(-limit(this.world.width), Math.min(limit(this.world.width), x));
    this.center.z = Math.max(-limit(this.world.depth), Math.min(limit(this.world.depth), z));
  }
  zoomAt(factor, anchor = this.center) {
    const next = Math.max(1, Math.min(this.world.width / 16, this.zoom * factor));
    const ratio = this.zoom / next;
    this.move(
      anchor.x + (this.center.x - anchor.x) * ratio,
      anchor.z + (this.center.z - anchor.z) * ratio,
      next,
    );
  }
  terrainTile(col, row, sample) {
    const n = 64,
      key = [col, row, sample].join('/');
    if (this.tiles.has(key)) return this.tiles.get(key);
    const w = this.world;
    const tile = document.createElement('canvas');
    tile.width = tile.height = n;
    const ctx = tile.getContext('2d'),
      data = ctx.createImageData(n, n);
    const profile = w.seedMap?.profile;
    const base =
      profile?.season === 'winter'
        ? [111, 131, 125]
        : profile?.season === 'autumn'
          ? [107, 114, 74]
          : [76, 102, 73];
    for (let j = 0; j < n; j++) {
      const z = (row * n + j + 0.5) * sample;
      let last = w.height((col * n - 0.5) * sample, z - sample);
      for (let i = 0; i < n; i++) {
        const x = (col * n + i + 0.5) * sample,
          h = w.height(x, z);
        const shade = Math.max(-28, Math.min(28, (39 * (h - last)) / sample)) + 3 * Math.sin(0.47 * h);
        const stride = (i + j * n) * 4;
        const contour = Math.floor(h / 3) !== Math.floor(last / 3) ? 12 : 0;
        for (let c = 0; c < 3; c++) data.data[stride + c] = base[c] + shade + contour;
        data.data[stride + 3] = 255;
        last = h;
      }
    }
    ctx.putImageData(data, 0, 0);
    if (this.tiles.size >= 128) this.tiles.delete(this.tiles.keys().next().value);
    this.tiles.set(key, tile);
    return tile;
  }
  drawDetail(c, s, px, pz, bounds) {
    const w = this.world,
      { x0, x1, z0, z1 } = bounds;
    if (x1 <= x0 || z1 <= z0) return;
    const sample = Math.max(0.5, 2 ** Math.ceil(Math.log2(1.8 / s)));
    const tileWidth = sample * 64;
    c.save();
    c.beginPath();
    c.rect(px(x0), pz(z0), (x1 - x0) * s, (z1 - z0) * s);
    c.clip();
    for (let iz = Math.floor(z0 / tileWidth); iz <= Math.floor(z1 / tileWidth); iz++)
      for (let ix = Math.floor(x0 / tileWidth); ix <= Math.floor(x1 / tileWidth); ix++) {
        const tile = this.terrainTile(ix, iz, sample);
        c.drawImage(tile, px(ix * tileWidth), pz(iz * tileWidth), tileWidth * s + 0.5, tileWidth * s + 0.5);
      }
    const roadWidth = w.seedMap?.profile.roadWidth ?? 7;
    const step = Math.max(0.5, 3 / s);
    c.lineJoin = 'round';
    c.lineWidth = Math.max(1, roadWidth * s);
    c.strokeStyle = '#b6a47b';
    c.beginPath();
    for (let x = x0 - step; x <= x1 + step; x += step) {
      const z = w.roadZ(x);
      c.lineTo(px(x), pz(z));
    }
    c.stroke();
    c.beginPath();
    c.lineWidth = Math.max(1, (w.seedMap ? roadWidth * 0.64 : 4.4) * s);
    if (w.seedMap) {
      for (const b of w.seedMap.branches) {
        c.moveTo(px(b.x), pz(b.z));
        c.lineTo(px(b.endX), pz(b.endZ));
      }
    } else {
      for (let z = z0 - step; z <= z1 + step; z += step) {
        const x = w.branchX(z);
        if (z <= w.roadZ(x)) c.lineTo(px(x), pz(z));
      }
    }
    c.stroke();
    // Show trunks only within the local view. The shared generator supplies
    // the same radii and coordinates used by the model's LiDAR ray tests.
    const radius = Math.hypot(x1 - x0, z1 - z0) / 2 + 3;
    if (s >= 1 && radius < 500) {
      const trees = w.seedMap ? w.seedMap.treesIn((x0 + x1) / 2, (z0 + z1) / 2, radius) : w.trees;
      c.fillStyle = '#274c35aa';
      c.beginPath();
      for (const t of trees) {
        if (t.x < x0 - 3 || t.x > x1 + 3 || t.z < z0 - 3 || t.z > z1 + 3) continue;
        const r = Math.max(1.25, (t.r * 2.25 + 0.4) * s);
        c.moveTo(px(t.x) + r, pz(t.z));
        c.arc(px(t.x), pz(t.z), r, 0, Math.PI * 2);
      }
      c.fill();
      c.fillStyle = '#302d22';
      c.beginPath();
      for (const t of trees) {
        if (t.x < x0 - 1 || t.x > x1 + 1 || t.z < z0 - 1 || t.z > z1 + 1) continue;
        const r = Math.max(0.8, t.r * s);
        c.moveTo(px(t.x) + r, pz(t.z));
        c.arc(px(t.x), pz(t.z), r, 0, Math.PI * 2);
      }
      c.fill();
    }
    c.restore();
  }
  bake() {
    const w = this.world;
    const image = document.createElement('canvas');
    if (w.seedMap) {
      image.width = image.height = 640;
      paintSeedTerrain(image, w.seedMap);
      this.full = image;
      return;
    }
    image.width = w.width;
    image.height = w.depth;
    const c = image.getContext('2d'),
      data = c.createImageData(image.width, image.height);
    for (let j = 0; j < image.height; j++)
      for (let i = 0; i < image.width; i++) {
        const x = i - w.width / 2 + 0.5,
          z = j - w.depth / 2 + 0.5,
          e = w.height(x, z);
        const grade = w.height(x + 1, z + 1) - e,
          road = Math.abs(w.roadDistance(x, z));
        const light = Math.max(-18, Math.min(18, grade * 22)) + 4 * Math.sin(e * 0.27);
        let rgb = [64 + light, 86 + light, 62 + light];
        if (Math.floor(e / 3) !== Math.floor((e + grade) / 3)) rgb = [87 + light, 109 + light, 78 + light];
        if (road < 2.3) rgb = [146, 139, 104];
        const k = (j * image.width + i) * 4;
        [data.data[k], data.data[k + 1], data.data[k + 2]] = rgb;
        data.data[k + 3] = 255;
      }
    c.putImageData(data, 0, 0);
    c.fillStyle = '#1f3e2a90';
    w.trees.forEach((t) => {
      c.beginPath();
      c.arc(t.x + w.width / 2, t.z + w.depth / 2, Math.max(0.75, t.r * 2.5), 0, Math.PI * 2);
      c.fill();
    });
    this.full = image;
  }
  draw(m) {
    const sf = surface(this.canvas);
    if (!sf) return;
    if (!this.full && !this.world.campPath) this.bake();
    const { ctx: c, width, height } = sf,
      w = this.world;
    const { s } = this.geometry();
    if (s <= 0) return;
    const px = (x) => width / 2 + (x - this.center.x) * s,
      pz = (z) => height / 2 + (z - this.center.z) * s;
    const bounds = {
      x0: Math.max(-w.width / 2, this.center.x - width / (2 * s)),
      x1: Math.min(w.width / 2, this.center.x + width / (2 * s)),
      z0: Math.max(-w.depth / 2, this.center.z - height / (2 * s)),
      z1: Math.min(w.depth / 2, this.center.z + height / (2 * s)),
    };
    c.fillStyle = '#142119';
    c.fillRect(0, 0, width, height);
    if(w.campPath)campsiteAtlas(c,w,px,pz,s);
    else if (this.zoom > 2.25) this.drawDetail(c, s, px, pz, bounds);
    else c.drawImage(this.full, px(-w.width / 2), pz(-w.depth / 2), w.width * s, w.depth * s);
    if(w.expedition)paintExpeditionRoute(c,w.expedition,px,pz,s,bounds);
    c.lineWidth = 1;
    c.strokeStyle = '#bdcdae30';
    c.beginPath();
    const overviewGrid = w.width >= 8000 ? 1000 : w.width >= 3000 ? 500 : w.width >= 1000 ? 200 : w.campPath ? 10 : 50;
    const grid =
      this.zoom === 1
        ? overviewGrid
        : ([1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((g) => g * s >= 45) ?? 1000);
    for (let x = Math.ceil(bounds.x0 / grid) * grid; x <= bounds.x1; x += grid) {
      c.moveTo(px(x), pz(bounds.z0));
      c.lineTo(px(x), pz(bounds.z1));
    }
    for (let z = Math.ceil(bounds.z0 / grid) * grid; z <= bounds.z1; z += grid) {
      c.moveTo(px(bounds.x0), pz(z));
      c.lineTo(px(bounds.x1), pz(z));
    }
    c.stroke();
    const labels = [];
    for (const l of w.landmarks) {
      const x = px(l.x),
        z = pz(l.z);
      if (x < 0 || x > width || z < 0 || z > height) continue;
      c.fillStyle = '#d9e8bd';
      c.fillRect(x - 2, z - 2, 4, 4);
      const labelX = Math.min(width - c.measureText(l.name).width - 20, x + 6);
      let labelY = Math.max(18, z - 6);
      while (labels.some((p) => Math.abs(p.x - labelX) < 75 && Math.abs(p.y - labelY) < 19)) labelY += 19;
      if (labelY > height - 5) continue;
      labels.push({ x: labelX, y: labelY });
      tag(c, labelX, labelY, l.name);
    }
    path(c, m.trail, px, pz, '#f1b668', 2.5);
    for (const [p, symbol, color] of [
      [m.a, 'A', '#d5ee9d'],
      [m.b, 'B', '#ffc078'],
    ]) {
      c.beginPath();
      c.arc(px(p.x), pz(p.z), 9, 0, 2 * Math.PI);
      c.fillStyle = color;
      c.fill();
      c.fillStyle = '#172019';
      c.font = 'bold 12px monospace';
      c.fillText(symbol, px(p.x) - 3.6, pz(p.z) + 4);
    }
    if(m.pedestrian?.visible){
      c.fillStyle='#e4ae83';c.strokeStyle='#532d24';c.lineWidth=1.4;
      c.beginPath();c.arc(px(m.pedestrian.x),pz(m.pedestrian.z),Math.max(3,.23*s),0,2*Math.PI);c.fill();c.stroke();
    }
    vehicle(c, px(m.pose.x), pz(m.pose.z), m.pose.yaw, 'white', s);
    tag(
      c,
      Math.max(6, px(-w.width / 2) + 5),
      Math.max(22, pz(-w.depth / 2) + 18),
      'N ↑   |   网格 ' + grid + ' m',
    );
  }
  point(event) {
    const { s, width, height } = this.geometry(),
      rect = this.canvas.getBoundingClientRect();
    if (s <= 0) return null;
    return {
      x: this.center.x + (event.clientX - rect.left - width / 2) / s,
      z: this.center.z + (event.clientY - rect.top - height / 2) / s,
    };
  }
}
export class ObservedMap {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.world = world;
  }
  draw(m) {
    const sf = surface(this.canvas);
    if (!sf) return;
    const { ctx: c, width, height } = sf;
    const e = m.estimate,
      span = this.world.campPath ? 20 : 64,
      s = Math.min(width, height) / span;
    const px = (x) => width / 2 + (x - e.x) * s,
      pz = (z) => height / 2 + (z - e.z) * s;
    c.fillStyle = '#101a15';
    c.fillRect(0, 0, width, height);
    const lowX = e.x - width / (2 * s),
      highX = 2 * e.x - lowX,
      lowZ = e.z - height / (2 * s),
      highZ = 2 * e.z - lowZ;
    c.strokeStyle = '#26382c';
    c.lineWidth = 0.7;
    c.beginPath();
    for (let x = Math.ceil(lowX / 10) * 10; x < highX; x += 10) {
      c.moveTo(px(x), 0);
      c.lineTo(px(x), height);
    }
    for (let z = Math.ceil(lowZ / 10) * 10; z < highZ; z += 10) {
      c.moveTo(0, pz(z));
      c.lineTo(width, pz(z));
    }
    c.stroke();
    const half = this.world.width / 2;
    const x0 = Math.max(-half, Math.floor(lowX) - 1),
      x1 = Math.min(half - 1, Math.ceil(highX));
    const z0 = Math.max(-half, Math.floor(lowZ) - 1),
      z1 = Math.min(half - 1, Math.ceil(highZ));
    for (const [cells, col] of [
      [m.free, '#365444'],
      [m.occupied, '#92a893'],
    ]) {
      c.fillStyle = col;
      if (cells.size > (x1 - x0 + 1) * (z1 - z0 + 1)) {
        // Rendering the current window stays bounded after kilometre-scale traverses.
        for (let z = z0; z <= z1; z++) {
          const row = (z + half) * this.world.width + half;
          for (let x = x0; x <= x1; x++) if (cells.has(row + x)) c.fillRect(px(x), pz(z), s + 0.25, s + 0.25);
        }
      } else {
        for (const id of cells) {
          const x = (id % this.world.width) - half,
            z = Math.floor(id / this.world.width) - half;
          if (x >= x0 && x <= x1 && z >= z0 && z <= z1) c.fillRect(px(x), pz(z), s + 0.25, s + 0.25);
        }
      }
    }
    if(this.world.campPath){
      const cellsPerMetre=5, stride=this.world.width*cellsPerMetre;
      c.fillStyle='#b77970';
      for(const key of m.pavementMap){
        const x=(key%stride)/cellsPerMetre-half, z=Math.floor(key/stride)/cellsPerMetre-half;
        if(x>=lowX-.2 && x<=highX && z>=lowZ-.2 && z<=highZ)c.fillRect(px(x),pz(z),s/cellsPerMetre+.1,s/cellsPerMetre+.1);
      }
    }else path(c, m.trail, px, pz, '#efb170', 3);
    path(c, [e, ...m.plan], px, pz, '#d5ee9d', 1.5, [4, 3]);
    path(c, m.estimateTrail, px, pz, '#8dc8fc', 1.3, [3, 3]);
    c.fillStyle = '#a2f5ca';
    for (const p of m.scan) c.fillRect(px(p.x) - 1, pz(p.z) - 1, 2, 2);
    const observation=m.roadObservation;
    if(this.world.campPath && observation?.actor){
      const pose=observation.estimate ?? e, {u,v}=observation.actor;
      const co=Math.cos(pose.yaw),si=Math.sin(pose.yaw);
      const x=px(pose.x+u*co-v*si),z=pz(pose.z+u*si+v*co);
      c.beginPath();c.arc(x,z,Math.max(3.7,.23*s),0,Math.PI*2);
      c.fillStyle='#ffd69c';c.fill();c.lineWidth=1.4;c.strokeStyle='#623928';c.stroke();
    }
    vehicle(c, px(e.x), pz(e.z), e.yaw, '#dfefa9', s);
    const scale = document.getElementById('mapscale');
    const scaleM=this.world.campPath?5:10;
    scale.style.width = s * scaleM + 'px';
    scale.textContent = scaleM+' m';
  }
}

// ROS samples retain their incoming ROS frame. Only draw odometry and returns
// together when their frame labels match. This panel never reads the browser world.
export class RosTelemetryMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.reset();
  }
  reset() {
    this.frame = null;
    this.lastStamp = null;
    this.truthTrail = [];
    this.truthStamp = null;
    this.gridKey = null;
    this.image = null;
    this.trail = [];
  }
  update(telemetry) {
    const cloud = telemetry.cloud,
      odom = telemetry.odom;
    const grid = telemetry.costmap;
    const frame = grid?.frame || cloud?.frame || odom?.frame;
    if (!frame) {
      this.reset();
      this.canvas.hidden = true;
      return;
    }
    this.canvas.hidden = false;
    if (this.frame !== frame) {
      this.reset();
      this.frame = frame;
    }
    const position = odom?.frame === frame ? odom : null;
    if (position && position.stamp_s !== this.lastStamp) {
      if (this.lastStamp !== null && position.stamp_s < this.lastStamp) this.trail = [];
      this.trail.push({ x: position.x, z: -position.y });
      this.trail = this.trail.slice(-1500);
      this.lastStamp = position.stamp_s;
    }
    const truth = telemetry.truth?.frame === frame ? telemetry.truth : null;
    if (truth && truth.stamp_s !== this.truthStamp) {
      if (this.truthStamp !== null && truth.stamp_s < this.truthStamp) this.truthTrail = [];
      this.truthTrail.push({ x: truth.x, z: -truth.y });
      this.truthTrail = this.truthTrail.slice(-1500);
      this.truthStamp = truth.stamp_s;
    }
    const plan = (telemetry.plan?.frame === frame ? telemetry.plan.xy : []).map(([x, y]) => ({ x, z: -y }));
    const outline = [];
    if (grid) {
      if (grid.png !== this.gridKey) {
        this.gridKey = grid.png;
        this.image = new Image();
        this.image.src = 'data:image/png;base64,' + grid.png;
      }
      const [gx, gy, angle] = grid.origin;
      for (const x of [0, grid.width * grid.resolution])
        for (const y of [0, grid.height * grid.resolution]) {
          outline.push({
            x: gx + x * Math.cos(angle) - y * Math.sin(angle),
            z: -(gy + x * Math.sin(angle) + y * Math.cos(angle)),
          });
        }
    }
    const points = (cloud?.frame === frame ? cloud.xyz : []).map(([x, y]) => ({ x, z: -y }));
    const shown = this.trail.concat(points, plan, outline, this.truthTrail);
    const sf = surface(this.canvas);
    if (!sf || !shown.length) return;
    const { ctx: c, width, height } = sf;
    const xs = shown.map((p) => p.x),
      zs = shown.map((p) => p.z);
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      z0 = Math.min(...zs),
      z1 = Math.max(...zs);
    const scale = Math.min((width - 26) / Math.max(4, x1 - x0), (height - 28) / Math.max(4, z1 - z0));
    const px = (x) => width / 2 + (x - (x0 + x1) / 2) * scale,
      pz = (z) => height / 2 + (z - (z0 + z1) / 2) * scale;
    c.fillStyle = '#101a15';
    c.fillRect(0, 0, width, height);
    if (grid && this.image?.naturalWidth) {
      c.save();
      c.translate(px(grid.origin[0]), pz(-grid.origin[1]));
      c.rotate(-grid.origin[2]);
      c.scale(scale * grid.resolution, -scale * grid.resolution);
      c.imageSmoothingEnabled = false;
      c.drawImage(this.image, 0, 0);
      c.restore();
    }
    path(c, plan, px, pz, '#d5ee9d', 1.5, [4, 3]);
    path(c, this.truthTrail, px, pz, '#edb777', 3);
    c.fillStyle = '#9deac7';
    for (const p of points) c.fillRect(px(p.x) - 1, pz(p.z) - 1, 2, 2);
    path(c, this.trail, px, pz, '#91c9ff', 2);
    if (position) vehicle(c, px(position.x), pz(-position.y), -position.yaw, '#dfefa9', scale);
    tag(c, 5, 15, frame + '  ·  ROS XY 投影');
  }
}
