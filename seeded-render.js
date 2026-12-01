import * as THREE from './assets/three.module.min.js';
import {crossSection,expeditionFragment,expeditionSupply,sectionColors} from './expedition-render.js';

const clamp = THREE.MathUtils.clamp;
const TILE = 40,
  TILE_RADIUS = 3,
  patchHalf = 144;
function mixHash(x, z, seed) {
  let s = (Math.imul(x, 2246822519) ^ Math.imul(z, 3266489917) ^ seed) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 2246822519);
  return (s ^ (s >>> 13)) >>> 0;
}
function climate(p) {
  const hours = p.lightHour ?? 12,
    altitude = Math.sin(((hours - 6) * Math.PI) / 12);
  const evening = 1 - clamp(altitude, 0, 1),
    dark = altitude < 0;
  const overcast = ['overcast', 'fog', 'rain', 'snow'].includes(p.weather);
  const color = dark
    ? [0.18, 0.23, 0.29]
    : overcast
      ? [0.65, 0.7, 0.72]
      : [0.78 + 0.15 * evening, 0.83 - 0.07 * evening, 0.82 - 0.16 * evening];
  const fog = { clear: 0.0013, overcast: 0.0028, fog: 0.016, rain: 0.006, snow: 0.007 }[p.weather] ?? 0.002;
  const tint = {
    spring: [1.01, 1.1, 0.88],
    summer: [0.92, 1.04, 0.94],
    autumn: [1.36, 0.88, 0.51],
    winter: [0.76, 0.85, 0.85],
  }[p.season] ?? [1, 1, 1];
  return {
    haze: new THREE.Vector3(...color),
    fog,
    tint: new THREE.Vector3(...tint),
    snow: p.weather === 'snow' ? 1 : p.season === 'winter' ? 0.24 : 0,
    light: dark ? 0.41 : overcast ? 0.78 : 1.1 - 0.21 * evening,
    overcast: overcast ? 0.92 : dark ? 0.34 : 0.1,
    sun: new THREE.Vector3(
      Math.cos((hours * Math.PI) / 12),
      Math.max(0.1, altitude),
      Math.sin((hours * Math.PI) / 12) - 0.23,
    ).normalize(),
  };
}

function groundMaterial(loadTexture, cl, p, near, center, range, expedition) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...expedition?.uniforms,
      soil: { value: loadTexture('floor.webp', true) },
      gravel: { value: loadTexture('trail.webp', true) },
      center,
      robot: { value: new THREE.Vector2() },
      halfRoad: { value: p.roadWidth / 2 },
      shade: { value: cl.light },
      haze: { value: cl.haze },
      fog: { value: cl.fog },
      season: { value: cl.tint },
      snow: { value: cl.snow },
      sun: { value: cl.sun },
      nearPatch: { value: near ? 1 : 0 },
      overview: { value: 0 },
      heightBand: { value: new THREE.Vector2(...range) },
      stands: { value: new THREE.Vector4(p.roadPhase, p.canopyVariation, p.treeSpacing, p.pineRatio) },
    },
    vertexShader: `${expedition?"attribute vec4 routeBand; varying vec4 band;":""}
    attribute float road;varying float d;varying vec3 w,n;void main(){
    ${expedition?"band=routeBand;":""}
    w=position;n=normal;d=road;gl_Position=projectionMatrix*modelViewMatrix*vec4(w,1.);
  }`,
    fragmentShader: `varying float d;varying vec3 w,n;uniform sampler2D soil,gravel;uniform vec2 center,robot;
    uniform float halfRoad,shade,fog,snow,nearPatch,overview;uniform vec3 haze,season,sun;
    uniform vec2 heightBand;uniform vec4 stands;
    float canopyHash(vec2 q){return fract(sin(dot(q,vec2(127.1,311.7))+stands.x)*43758.5453);}
    float canopyNoise(vec2 q){vec2 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);
      return mix(mix(canopyHash(i),canopyHash(i+vec2(1,0)),f.x),
                 mix(canopyHash(i+vec2(0,1)),canopyHash(i+vec2(1)),f.x),f.y);}
    ${expedition?expeditionFragment:""}
    void main(){
      if(nearPatch<.5 && max(abs(w.x-center.x),abs(w.z-center.y))<${patchHalf.toFixed(1)})discard;
      vec2 p=w.xz;
      if(overview>.5){
        // Generalized stand cover uses the same thinning field as tree placement.
        float stemDensity=(.85-stands.y*(1.+sin(p.x/83.+stands.x)*sin(p.y/89.))*.5)*50./(stands.z*stands.z);
        float elevation=clamp((w.y-heightBand.x)/max(1.,heightBand.y-heightBand.x),0.,1.);
        float grouped=.57*canopyNoise(p/540.)+.3*canopyNoise(p/174.)+.13*canopyNoise(p/58.);
        float coverWeight=clamp(.20*stemDensity+.9*grouped,0.,1.);
        vec3 forest=mix(vec3(.32,.43,.27),vec3(.15,.29,.23),coverWeight)*season;
        vec3 cover=mix(forest,vec3(.48,.49,.35),smoothstep(.47,.97,elevation)*(.6+.3*(1.-stands.w)));
        cover=mix(cover,vec3(.79,.83,.82),snow*(.52+.27*elevation));
        vec3 normal=normalize(vec3(n.x*1.8,n.y,n.z*1.8));
        float hillshade=.65+.53*max(0.,dot(normal,normalize(vec3(-.62,.62,-.48))));
        float interval=max(10.,(heightBand.y-heightBand.x)/18.);
        float c=abs(fract(w.y/interval+.5)-.5)*interval;
        float line=(1.-smoothstep(0.,max(.15,fwidth(w.y)*.85),c))*.10;
        gl_FragColor=vec4(mix(cover*hillshade*(1.-line),haze,.045),1.);
        return;
      }
      float mottling=.88+.08*sin(p.x*.85+p.y*.13)*cos(p.y*.42)+.04*cos(p.x*.25);
      float edge=smoothstep(halfRoad-.55,halfRoad+.6,d+(mottling-.85)*2.);
      float rut=smoothstep(.16,.50,abs(d-halfRoad*.42));vec3 trail=texture2D(gravel,p*.61).rgb*(.78+.21*rut);
      vec3 floorColor=texture2D(soil,p*.31).rgb*vec3(.63,.78,.55)*season*mottling;
      vec3 base=mix(trail,floorColor,edge);
      ${expedition?"base=expeditionSurface(p,d,floorColor);edge=smoothstep(band.x,band.x+1.5,abs(d));":""}
      base=mix(base,vec3(.83,.86,.87),snow*(.53+.34*edge)*smoothstep(.5,.92,normalize(n).y));
      base*=shade*(.79+.28*max(0.,dot(sun,normalize(n))));
      base*=mix(.60,1.,smoothstep(.3,1.,distance(p,robot)));
      gl_FragColor=vec4(mix(base,haze,1.-exp(-distance(w,cameraPosition)*fog)),1.);
    }`,
  });
}

function terrainGrid(scene, world, size, divs, material, coarse=null) {
  const g = new THREE.PlaneGeometry(size, size, divs, divs);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, material),
    vert = g.attributes.position;
  const road = new THREE.BufferAttribute(new Float32Array(vert.count), 1);
  g.setAttribute('road', road);
  const bands=world.expedition?new THREE.BufferAttribute(new Float32Array(vert.count*4),4):null;
  if(bands)g.setAttribute('routeBand',bands);
  scene.add(mesh);
  const corners = vert.array.slice();
  function align(cx, cz) {
    const cross=new Map();
    for (let i = 0; i < vert.count; i++) {
      const x = clamp(cx + corners[i * 3], -world.width / 2, world.width / 2);
      const z = clamp(cz + corners[i * 3 + 2], -world.depth / 2, world.depth / 2);
      let h=world.height(x,z);
      if(coarse){
        const fade=THREE.MathUtils.smoothstep(Math.max(Math.abs(x-cx),Math.abs(z-cz)),patchHalf-36,patchHalf-4);
        if(fade>0)h=THREE.MathUtils.lerp(h,coarse.heightAt(x,z),fade);
      }
      vert.setXYZ(i,x,h,z);
      if(bands){
        let section=cross.get(x);if(!section){section=crossSection(world.expedition,x);cross.set(x,section);}
        road.setX(i,(z-section.axis)*section.normal);bands.setXYZW(i,...section.band);
      }else road.setX(i, world.roadDistance(x, z));
    }
    if(bands)bands.needsUpdate=true;
    vert.needsUpdate = true;
    road.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
  function heightAt(x,z){
    const u=clamp((x/size+.5)*divs,0,divs),v=clamp((z/size+.5)*divs,0,divs);
    const i=Math.min(divs-1,Math.floor(u)),j=Math.min(divs-1,Math.floor(v));
    const f=u-i,t=v-j,k=j*(divs+1)+i;
    const nw=vert.getY(k),ne=vert.getY(k+1),sw=vert.getY(k+divs+1),se=vert.getY(k+divs+2);
    return f+t<=1 ? nw+(ne-nw)*f+(sw-nw)*t : se+(sw-se)*(1-f)+(ne-se)*(1-t);
  }
  return { mesh, align, heightAt };
}

function plantBatch(scene, cl, p, plant, id, loadTexture, clock) {
  const capacity = id < 4 ? 1800 : 3600;
  const g = new THREE.InstancedBufferGeometry();
  g.instanceCount = 0;
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3),
  );
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const offsets = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  const scales = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  offsets.setUsage(THREE.DynamicDrawUsage);
  scales.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('offset', offsets);
  g.setAttribute('sizeSeed', scales);
  const bearing = ((p.windDirection ?? 0) * Math.PI) / 180;
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      map: { value: loadTexture(plant[0]) },
      clock,
      wind: {
        value: new THREE.Vector2(Math.cos(bearing), Math.sin(bearing)).multiplyScalar(
          clamp((p.wind ?? 1) * 0.4, 0, 4.5),
        ),
      },
      shade: { value: cl.light },
      haze: { value: cl.haze },
      fog: { value: cl.fog },
      snow: { value: cl.snow },
      tint: { value: id < 2 ? new THREE.Vector3(1, 1, 1).lerp(cl.tint, 0.19) : cl.tint },
    },
    vertexShader: `attribute vec3 offset,sizeSeed;uniform float clock;uniform vec2 wind;varying vec2 t;varying float d,v;
      void main(){t=vec2(sizeSeed.z>.5?1.-uv.x:uv.x,uv.y);v=sizeSeed.z;
      vec3 eye=cameraPosition-offset;d=length(eye);vec2 face=normalize(eye.xz+.00001);
      vec3 pos=offset+vec3(face.y,0.,-face.x)*position.x*sizeSeed.x;
      pos.y+=position.y*sizeSeed.y;
      pos.xz+=wind*position.y*position.y*sizeSeed.y*.017*(sin(clock*1.22+offset.x*.23)+.35*cos(clock*2.1+offset.z*.42));
      pos.xz-=face*position.y*sizeSeed.y*.28*max(normalize(eye).y,0.);
      gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);}`,
    fragmentShader: `uniform sampler2D map;varying vec2 t;varying float d,v;uniform float shade,snow,fog;uniform vec3 haze,tint;
      void main(){vec4 col=texture2D(map,t);if(col.a<.32)discard;
      vec3 rgb=col.rgb*tint*(.82+.24*v);rgb=mix(rgb,vec3(.79,.83,.81),snow*smoothstep(.38,.73,col.g)*.70);
      gl_FragColor=vec4(mix(rgb*shade,haze,1.-exp(-d*fog)),1.);}`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    begin() {
      g.instanceCount = 0;
    },
    append(x, y, z, h, r) {
      const i = g.instanceCount;
      if (i >= capacity) return;
      offsets.setXYZ(i, x, y, z);
      scales.setXYZ(i, h * plant[1] * (0.91 + r * 0.18), h, r);
      g.instanceCount++;
    },
    finish() {
      offsets.needsUpdate = scales.needsUpdate = true;
    },
  };
}

function precipitation(scene, p, clock) {
  if (!['rain', 'snow'].includes(p.weather)) return;
  const snow = p.weather === 'snow',
    v = [];
  for (let i = 0; i < 850; i++) {
    const n = mixHash(i, 141, p.seedHash),
      m = mixHash(i, 597, p.seedHash);
    v.push(((n & 65535) / 65535 - 0.5) * 24, ((n >>> 16) / 65535) * 14, ((m & 65535) / 65535 - 0.5) * 24);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { clock, isSnow: { value: snow ? 1 : 0 } },
    vertexShader: `uniform float clock,isSnow;varying float alpha;void main(){
      vec3 offset=position;offset.y=mod(position.y-clock*mix(12.,1.8,isSnow),14.)-7.;
      offset.x+=sin(position.y+clock)*isSnow*.4;
      vec4 clip=projectionMatrix*viewMatrix*vec4(cameraPosition+offset,1.);gl_Position=clip;
      gl_PointSize=clamp(mix(7.,10.,isSnow)/max(1.,clip.w),1.4,5.);alpha=.38;}`,
    fragmentShader: `varying float alpha;uniform float isSnow;void main(){
      vec2 q=gl_PointCoord-.5;q.x*=mix(3.,1.,isSnow);if(dot(q,q)>.25)discard;
      gl_FragColor=vec4(.87,.93,.98,alpha);}`,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  scene.add(points);
}

export function seededEnvironment(scene, world, { sky, plants, loadTexture }) {
  const map = world.seedMap,
    p = map.profile,
    cl = climate(p),
    wind = { value: 0 };
  const center = { value: new THREE.Vector2(1e8, 1e8) };
  const dome=sky(scene, world.width * 3, cl);
  const expedition=world.expedition?expeditionSupply(scene,world,loadTexture):null;
  const far = terrainGrid(
    scene,
    world,
    world.width,
    144,
    groundMaterial(loadTexture, cl, p, false, center, world.terrain.elevationRange, expedition),
  );
  far.align(0, 0);
  const near = terrainGrid(
    scene,
    world,
    patchHalf * 2,
    144,
    groundMaterial(loadTexture, cl, p, true, center, world.terrain.elevationRange, expedition),
    expedition?far:null,
  );
  const batches = plants.map((plant, id) => plantBatch(scene, cl, p, plant, id, loadTexture, wind));
  // Cartographic strokes keep the actual road alignments legible above kilometre-scale terrain.
  const roads = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xf1d2a0,
    transparent: true,
    opacity: 0.85,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  function roadStroke(samples, coordinates, color) {
    const xyz = [];
    for (let i = 0; i <= samples; i++) {
      const [x, z] = coordinates(i / samples);
      xyz.push(x, world.height(x, z) + 0.5, z);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    const paint=color?lineMat.clone():lineMat;if(color)paint.color.set(color);
    const line = new THREE.Line(geometry, paint);
    line.renderOrder = 3;
    roads.add(line);
  }
  if(world.expedition){
    for(const seg of map.segments)roadStroke(Math.max(6,Math.ceil((seg.endM-seg.startM)/7)),t=>{
      const pt=map.pointAt(seg.startM+t*(seg.endM-seg.startM));return [pt.x,pt.z];
    },sectionColors[seg.kind]);
    for(const b of map.branches)roadStroke(8,t=>[b.x+t*(b.endX-b.x),b.z+t*(b.endZ-b.z)],'#96a390');
    if(map.woodland)roadStroke(64,t=>[map.woodland.x+map.woodland.radiusM*Math.cos(t*2*Math.PI),
      map.woodland.z+map.woodland.radiusM*Math.sin(t*2*Math.PI)],'#a6c995');
  }else{
    roadStroke(512,t=>{const x=(t-.5)*world.width;return [x,map.roadZ(x)];});
    for(const b of map.branches)roadStroke(64,t=>[b.x+t*(b.endX-b.x),b.z+t*(b.endZ-b.z)]);
  }
  roads.visible = false;
  scene.add(roads);
  precipitation(scene, p, wind);
  let key = '',
    tiles = new Map();
  function tile(ix, iz) {
    const result = [],
      x0 = ix * TILE,
      z0 = iz * TILE,
      cx = x0 + TILE / 2,
      cz = z0 + TILE / 2;
    const trees = map.treesIn(cx, cz, TILE * 0.72);
    for (const t of trees) {
      if (t.x < x0 || t.x >= x0 + TILE || t.z < z0 || t.z >= z0 + TILE) continue;
      const r = t.seed ?? mixHash(Math.round(t.x * 16), Math.round(t.z * 16), p.seedHash) / 2 ** 32;
      const id = (t.kind === 'pine' ? 0 : 2) + (r < 0.5 ? 0 : 1);
      result.push([id, t.x, world.height(t.x, t.z) - 0.04, t.z, t.h, r]);
    }
    let state = mixHash(ix, iz, p.seedHash);
    const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const section=world.expedition?.sectionAtX(cx);
    const growth=section?({camp:.32,gravel:.8,forest:1.45,ridge:.73}[section.kind]??1):1;
    const pads=world.expedition?.pads.filter(pad=>Math.abs(pad.x-cx)<32 && Math.abs(pad.z-cz)<32)??[];
    const count = Math.round(145 * growth * clamp(p.understory ?? 1, 0.15, 2));
    for (let i = 0; i < count; i++) {
      const x = x0 + random() * TILE,
        z = z0 + random() * TILE;
      if (
        Math.abs(x) > world.width / 2 ||
        Math.abs(z) > world.depth / 2 ||
        world.roadDistance(x, z) < (world.expedition ? map.roadWidthAt(x)/2+(section.kind==='camp'?1.5:.48) : p.roadWidth/2) ||
        pads.some(pad=>{
          const dx=x-pad.x,dz=z-pad.z,co=Math.cos(pad.yaw),si=Math.sin(pad.yaw);
          return Math.abs(dx*co+dz*si)<pad.lengthM/2+.24 && Math.abs(dz*co-dx*si)<pad.widthM/2+.24;
        })
      )
        continue;
      const r = random(),
        id = r < 0.47 ? 6 : r < 0.84 ? 4 : 5;
      result.push([
        id,
        x,
        world.height(x, z) - 0.025,
        z,
        (id === 5 ? 0.58 : id === 4 ? 0.32 : 0.18) * (0.68 + random() * 1.28),
        random(),
      ]);
    }
    return result;
  }
  function update(pose, camera, view) {
    roads.visible = view === 'overview';
    if(expedition){dome.visible=!roads.visible;scene.background.setHex(roads.visible ? 0x25342e : 0xd2dfd6);}
    near.mesh.material.uniforms.overview.value = far.mesh.material.uniforms.overview.value = roads.visible
      ? 1
      : 0;
    const density = view === 'overview' ? Math.min(cl.fog, 0.16 / world.width) : cl.fog;
    near.mesh.material.uniforms.fog.value = far.mesh.material.uniforms.fog.value = density;
    const fraction = view === 'overview' ? 0 : 0.3;
    const nearX = pose.x + clamp((camera.position.x - pose.x) * fraction, -60, 60);
    const nearZ = pose.z + clamp((camera.position.z - pose.z) * fraction, -60, 60);
    const ix = Math.floor(nearX / TILE),
      iz = Math.floor(nearZ / TILE);
    const id = ix + ',' + iz;
    if (id === key) return;
    key = id;
    const cx = clamp((ix + 0.5) * TILE, -world.width / 2 + patchHalf, world.width / 2 - patchHalf);
    const cz = clamp((iz + 0.5) * TILE, -world.depth / 2 + patchHalf, world.depth / 2 - patchHalf);
    center.value.set(cx, cz);
    near.align(cx, cz);
    expedition?.update(cx,cz);
    const next = new Map(),
      ordered = [];
    for (let j = -TILE_RADIUS; j <= TILE_RADIUS; j++)
      for (let i = -TILE_RADIUS; i <= TILE_RADIUS; i++) ordered.push([i, j]);
    ordered.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    batches.forEach((b) => b.begin());
    for (const [di, dj] of ordered) {
      const a = ix + di,
        b = iz + dj,
        s = a + ':' + b,
        items = tiles.get(s) ?? tile(a, b);
      next.set(s, items);
      for (const [type, x, y, z, h, r] of items) batches[type].append(x, y, z, h, r);
    }
    // Sparse groups of actual distant trees break up the skyline beyond the detailed patch.
    if(expedition){
      const hx=Math.floor(cx/80),hz=Math.floor(cz/80);
      for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
        const x=(hx+dx+.5)*80,z=(hz+dz+.5)*80;
        if(Math.max(Math.abs(x-cx),Math.abs(z-cz))<140 || Math.abs(x)>world.width/2 || Math.abs(z)>world.depth/2)continue;
        const key='far:'+String(dx+hx)+':'+String(dz+hz);
        let items=tiles.get(key);
        if(!items){
          items=[];
          for(const t of map.treesIn(x,z,58)){
            if(Math.abs(t.x-x)>=40||Math.abs(t.z-z)>=40||mixHash(Math.round(t.x*13),Math.round(t.z*13),p.seedHash)%5)continue;
            const id=(t.kind==='pine'?0:2)+(t.seed<.5?0:1);
            items.push([id,t.x,world.height(t.x,t.z)-.04,t.z,t.h,t.seed]);
          }
        }
        next.set(key,items);
        for(const [type,x,y,z,h,r] of items){
          if(Math.max(Math.abs(x-(ix+.5)*TILE),Math.abs(z-(iz+.5)*TILE))>(TILE_RADIUS+.5)*TILE)batches[type].append(x,y,z,h,r);
        }
      }
    }
    batches.forEach((b) => b.finish());
    tiles = next;
  }
  return { ground: near.mesh, farGround: far.mesh, wind, update, climate: cl };
}
