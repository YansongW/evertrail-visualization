import * as THREE from './assets/three.module.min.js';

const material = (color, extra={}) => new THREE.MeshStandardMaterial({color,roughness:.91,...extra});
const wood = material(0x705846);
const frame = material(0x383e37);
const paleWood = material(0x897661);
const groundShadow = new THREE.MeshBasicMaterial({color:0x312d2b,opacity:.17,transparent:true,depthWrite:false});

function block(parent, size, position, mat) {
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),mat);
  mesh.position.set(...position);parent.add(mesh);return mesh;
}
function curve(parent, points, radius, mat) {
  const path=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
  const mesh=new THREE.Mesh(new THREE.TubeGeometry(path,Math.max(3,points.length*2),radius,5,false),mat);
  parent.add(mesh);return mesh;
}
function localGroup(parent,x,y,z,yaw=0) {
  const group=new THREE.Group();group.position.set(x,y,z);group.rotation.y=-yaw;parent.add(group);return group;
}

function sunlightMask(world) {
  const size=512,canvas=document.createElement('canvas');canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,size,size);
  ctx.scale(size/world.width,size/world.width);ctx.translate(world.width/2,world.depth/2);
  for(const t of world.trees){
    const x=t.x+t.h*.30,z=t.z-t.h*.61;
    const radius=t.h*(t.kind==='pine'?.24:.32);
    const shadow=ctx.createRadialGradient(x,z,0,x,z,radius);
    shadow.addColorStop(0,'rgba(0,0,0,.69)');shadow.addColorStop(.65,'rgba(0,0,0,.45)');shadow.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=shadow;ctx.fillRect(x-radius,z-radius,2*radius,2*radius);
    for(let k=0;k<7;k++){
      const f=(k+1)/9;
      const a=t.x+(x-t.x)*f,b=t.z+(z-t.z)*f;
      ctx.beginPath();ctx.moveTo(a,b);
      ctx.quadraticCurveTo(a+(k%2?1:-1)*.62,b+.3,a+(k%2?1:-1)*radius*f,b-.74*f);
      ctx.strokeStyle='rgba(0,0,0,.24)';ctx.lineWidth=.10;ctx.stroke();
    }
    ctx.lineWidth=t.r*.9;ctx.strokeStyle='rgba(0,0,0,.22)';ctx.beginPath();ctx.moveTo(t.x,t.z);ctx.lineTo(x,z);ctx.stroke();
  }
  const tex=new THREE.CanvasTexture(canvas);tex.flipY=false;return tex;
}
function groundMesh(world,loadTexture) {
  // Per-vertex clearance is sampled from the same continuous curve as the footprint scorer.
  const geom=new THREE.PlaneGeometry(world.width,world.depth,256,256);geom.rotateX(-Math.PI/2);
  const pos=geom.attributes.position, lateral=new Float32Array(pos.count),pads=new Float32Array(pos.count);
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i);pos.setY(i,world.height(x,z));
    lateral[i]=world.campPath.distanceToPath(x,z)*Math.sign(z-world.campPath.centerZ(x));
    let margin=-100;
    for(const pad of world.campPath.pads){
      const dx=x-pad.x,dz=z-pad.z,c=Math.cos(pad.yaw),s=Math.sin(pad.yaw);
      margin=Math.max(margin,Math.min(pad.lengthM/2-Math.abs(dx*c+dz*s),pad.widthM/2-Math.abs(-dx*s+dz*c)));
    }
    pads[i]=margin;
  }
  geom.setAttribute('lateral',new THREE.BufferAttribute(lateral,1));
  geom.setAttribute('padDist',new THREE.BufferAttribute(pads,1));
  const mat=new THREE.ShaderMaterial({
    uniforms:{pave:{value:loadTexture('camp-pavement.webp',true)},gravel:{value:loadTexture('camp-gravel.webp',true)},
      leaf:{value:loadTexture('floor.webp',true)},shadow:{value:sunlightMask(world)},robot:{value:new THREE.Vector2()},
      halfRoad:{value:world.campPath.widthM/2},shoulder:{value:world.campPath.shoulderM},extent:{value:world.width}},
    vertexShader:`attribute float lateral,padDist; varying vec3 p; varying float side,pad;
      void main(){p=position;side=lateral;pad=padDist;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform sampler2D pave,gravel,leaf,shadow; uniform vec2 robot;
      uniform float halfRoad,shoulder,extent;varying vec3 p;varying float side,pad;
      float hash(vec2 v){return fract(sin(dot(v,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 v){vec2 i=floor(v),f=fract(v);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      float zone(float x,float a,float b){return smoothstep(a,a+.35,x)*(1.-smoothstep(b-.35,b,x));}
      void main(){
        vec2 uv=p.xz;float d=abs(side), wear=noise(uv*1.27),grain=noise(uv*13.3);
        vec3 earth=texture2D(leaf,uv*.41).rgb*vec3(.86,.83,.74);
        float sand=texture2D(pave,uv*.83).r;
        vec3 pitch=vec3(.71,.65,.54)*(.69+.48*sand+.10*wear);
        earth=mix(earth,pitch,smoothstep(-.06,.07,pad));
        vec3 stone=mix(texture2D(gravel,uv*1.32).rgb,vec3(.405,.417,.451),.19)*(.88+.20*wear);
        float dusty=smoothstep(.55,.93,noise(uv*.58))*.39;
        stone=mix(stone,pitch,dusty);
        vec3 road=texture2D(pave,uv*.92).rgb*vec3(1.07,.94,.94);float faded=noise(uv*.28+vec2(3.));
        road=mix(road*.88,vec3(dot(road,vec3(.33,.36,.31)))*1.14,.11+.58*faded);
        float green=(zone(p.x,-27.,-6.8)+zone(p.x,-5.1,5.4)+zone(p.x,9.2,23.7));
        float edgeMask=smoothstep(halfRoad-.13,halfRoad-.105,d)*(1.-smoothstep(halfRoad-.035,halfRoad-.018,d));
        road=mix(road,vec3(.26,.51,.39),edgeMask*green*(.60+.29*grain));
        // Broken white chevrons on two short sections of pavement.
        float markerX=mod(p.x+3.1,13.)-6.5;
        float stroke=abs(markerX+.93*abs(side))-.042;
        float paint=(1.-smoothstep(-.012,.02,stroke))*(1.-smoothstep(.20,.29,d));
        road=mix(road,vec3(.84,.83,.76),paint*(.62+.28*grain));
        vec3 col=mix(stone,earth,smoothstep(halfRoad+shoulder-.18,halfRoad+shoulder+.12,d+.13*(wear-.5)));
        col=mix(road,col,smoothstep(halfRoad-.012,halfRoad+.014,d+.018*(grain-.5)));
        float shade=texture2D(shadow,uv/extent+.5).r;
        float dapple=noise(uv*2.3+.9*noise(uv*.9));
        col*=mix(.38+.42*dapple,1.06,shade)*(.95+.05*noise(uv*.19));
        col*=mix(.56,1.,smoothstep(.28,.95,length(uv-robot)));
        gl_FragColor=vec4(col,1.);
      }`
  });
  return new THREE.Mesh(geom,mat);
}

// Tunnel-dome flysheet with textile panels, arched external poles, zipped vestibule and guy lines.
function tent(parent, color, olive, yaw) {
  const group=localGroup(parent,0,0,0,yaw);
  const accent=material(olive?0xadbf55:0xb29e79);
  const cloth=material(color,{side:THREE.DoubleSide});
  const seam=material(0x4b514d);
  const endPanel=material(olive?0x424b49:0x726250,{side:THREE.DoubleSide});
  const zips=material(0xb8b7a1);
  const half=1.49,width=1.24,height=1.55;
  const surface=(u,a,extra=0)=>{
    const shrink=1-.28*Math.abs(u)**2.4;
    return [u*half, .055+(height+extra)*shrink*Math.sin(a), (width+extra)*shrink*Math.cos(a)];
  };
  const vertices=[],indices=[],colors=[];
  const M=18,N=30, tint=new THREE.Color();
  for(let j=0;j<=M;j++)for(let i=0;i<=N;i++){
    const u=2*j/M-1,a=Math.PI*i/N;
    vertices.push(...surface(u,a));const pleat=.97+.035*Math.cos(8*a+u*.45)+.018*Math.cos(17*u);
    tint.setRGB(pleat,pleat,pleat);colors.push(tint.r,tint.g,tint.b);
    if(i&&j){const k=j*(N+1)+i;indices.push(k-N-2,k-1,k,k-N-2,k,k-N-1);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(indices);g.computeVertexNormals();
  cloth.vertexColors=true;group.add(new THREE.Mesh(g,cloth));
  for(const shoulder of [.77,Math.PI-.77]){
    const stitches=[];
    for(let j=0;j<=M;j++)stitches.push(surface(2*j/M-1,shoulder,.009));
    curve(group,stitches,.006,seam);
  }
  for(const end of [-1,1]){
    const pos=[],inds=[];pos.push(end*half, .056, 0);
    for(let i=0;i<=N;i++){pos.push(...surface(end,Math.PI*i/N));if(i>0)inds.push(0,i,i+1);}
    const panel=new THREE.BufferGeometry();panel.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));panel.setIndex(inds);panel.computeVertexNormals();group.add(new THREE.Mesh(panel,endPanel));
    const hem=[];for(let i=0;i<=N;i++)hem.push(surface(end,Math.PI*i/N,.009));curve(group,hem,.012,seam);
    for(const sign of [-1,1]){
      const line=[];for(let j=0;j<=10;j++){const t=j/10;line.push([end*(half+.009),.068+(height*.57)*Math.sin(t*Math.PI*.50),sign*.68*(1-t**1.5)]);}
      curve(group,line,.009,zips);
    }
  }
  for(const side of [-1,1]){
    const rib=[];for(let i=0;i<=N;i++){const a=Math.PI*i/N;rib.push(surface(side*(.83-.20*Math.sin(a)),a,.015));}
    curve(group,rib,.018,accent);
    for(const sign of [-1,1]){
      const anchor=surface(side*.72,sign>0?.68:Math.PI-.68);
      curve(group,[anchor,[side*1.86,.024,sign*1.64]],.006,zips);
    }
  }
  const skirt=block(group,[2.88,.09,1.9],[0,.046,0],seam);skirt.name='fabric_hem';
}
function table(parent) {
  const group=localGroup(parent,0,0,0);
  for(let i=-2;i<=2;i++)block(group,[1.58,.045,.12],[0,.76,i*.132],wood);
  for(const sign of [-1,1]){
    block(group,[1.6,.065,.22],[0,.44,sign*.59],wood);
    for(const x of [-.54,.54]){
      const leg=block(group,[.075,.81,.075],[x,.385,sign*.27],frame);leg.rotation.x=sign*.28;
      block(group,[.06,.35,.06],[x,.21,sign*.59],frame);
    }
  }
}
function post(parent) {
  for(const dx of [-.045,.045])for(const dz of [-.045,.045])
    block(parent,[.084,.72,.084],[dx,.36,dz],wood);
  block(parent,[.108,.127,.013],[0,.53,.099],paleWood);
}
function shadow(parent,x,z,len,w){
  const s=new THREE.Mesh(new THREE.CircleGeometry(1,28),groundShadow);
  s.rotation.x=-Math.PI/2;s.position.set(x,.021,z);s.scale.set(len,w,1);parent.add(s);
}
export function campSites(scene,world,pads=world.campPath.pads,firstIndex=0,sand=null){
  pads.forEach((pad,index)=>{
    const i=(index+firstIndex)%5;
    const g=localGroup(scene,pad.x,world.height(pad.x,pad.z),pad.z,pad.yaw);
    // Align furniture with the local pad rather than floating over the slight grade.
    const dx=world.height(pad.x+1,pad.z)-world.height(pad.x,pad.z);
    const dz=world.height(pad.x,pad.z+1)-world.height(pad.x,pad.z);
    g.rotation.order='YXZ';g.rotation.z=Math.atan(dx*Math.cos(pad.yaw)+dz*Math.sin(pad.yaw));
    g.rotation.x=-Math.atan(-dx*Math.sin(pad.yaw)+dz*Math.cos(pad.yaw));
    const w=pad.widthM,l=pad.lengthM;
    if(sand){
      const slab=new THREE.Mesh(new THREE.PlaneGeometry(l,w),sand);
      slab.rotation.x=-Math.PI/2;slab.position.y=.024;g.add(slab);
    }
    for(const side of [-1,1]){
      block(g,[l,.053,.075],[0,.015,side*w/2],paleWood);
      block(g,[.075,.053,w],[side*l/2,.015,0],paleWood);
    }
    if(i===0 || i===2 || i===4){
      const sub=localGroup(g,-l*.15,.025,0);
      tent(sub,i===0?0x646964:i===2?0xa18b72:0x737b68,i===0,i===2?-.49:.62);
      shadow(sub,-.12,-.12,1.89,1.28);
      if(i===0){const bench=localGroup(g,2.06,.02,-.50,-.1);table(bench);}
    }else if(i===1){table(g);shadow(g,-.05,0,1.1,.72);}
    const side=pad.z<world.roadZ(pad.x)?1:-1;
    const sign=localGroup(g,l*.42,.015,side*(w*.5-.21));
    post(sign);
  });
}

export function releaseCampSite(group,sand){
  const shared=new Set([wood,frame,paleWood,groundShadow,sand]);
  group.traverse(node=>{
    node.geometry?.dispose();
    if(node.material && !shared.has(node.material))node.material.dispose();
  });
}
export function backgroundHeight(x,z,width){
  const offMap=Math.max(0,Math.max(Math.abs(x),Math.abs(z))-width/2);
  return .015*x+.09*Math.sin(z/6)+offMap*(.15+.10*Math.sin(.062*x+.034*z));
}

export function campsiteEnvironment(scene,world,{sky,mountainRanges,addPlantBatches,loadTexture}){
  sky(scene,2900);mountainRanges(scene);
  const ground=groundMesh(world,loadTexture);scene.add(ground);
  // Render-only forest outside the 64 m mission boundary provides the wooded skyline.
  const extent=world.width*3;
  const geo=new THREE.PlaneGeometry(extent,extent,96,96);geo.rotateX(-Math.PI/2);
  const vert=geo.attributes.position;
  for(let i=0;i<vert.count;i++){
    const x=vert.getX(i),z=vert.getZ(i);
    vert.setY(i,backgroundHeight(x,z,world.width)-.1);
  }
  const indices=geo.getIndex(),trimmed=[];
  for(let i=0;i<indices.count;i+=3){
    const a=indices.getX(i),b=indices.getX(i+1),c=indices.getX(i+2);
    const x=(vert.getX(a)+vert.getX(b)+vert.getX(c))/3,z=(vert.getZ(a)+vert.getZ(b)+vert.getZ(c))/3;
    if(Math.max(Math.abs(x),Math.abs(z))>=world.width/2)trimmed.push(a,b,c);
  }
  geo.setIndex(trimmed);
  const backdrop=new THREE.Mesh(geo,new THREE.ShaderMaterial({
    uniforms:{leaf:{value:loadTexture('floor.webp',true)}},
    vertexShader:'varying vec3 p; void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform sampler2D leaf;varying vec3 p; void main(){vec3 color=texture2D(leaf,p.xz*.41).rgb*vec3(.82,.80,.71);gl_FragColor=vec4(mix(color,vec3(.52,.55,.49),smoothstep(32.,92.,length(p.xz))*.62),1.);}'
  }));
  scene.add(backdrop);
  campSites(scene,world);
  // Scattered retaining stones sit behind the campsites, outside the paved route.
  const stones=[0x696a62,0x747367,0x656963,0x7b786a].map(color=>material(color));
  const rock=new THREE.IcosahedronGeometry(1,1),verts=rock.attributes.position;
  const rockColors=[];
  for(let i=0;i<verts.count;i++){
    const x=verts.getX(i),y=verts.getY(i),z=verts.getZ(i);
    const rough=.98+.09*Math.sin(7*x+5*y+2*z)+.048*Math.cos(8*z-3*x+6*y);
    verts.setXYZ(i,rough*x,rough*y,rough*z);
    const patch=.86+.12*Math.cos(4*x+6*z)+.06*Math.sin(7*y+5*x);
    rockColors.push(patch,patch+.012,patch-.021);
  }
  rock.setAttribute('color',new THREE.Float32BufferAttribute(rockColors,3));
  for(const m of stones)m.vertexColors=true;
  for(let i=0;i<37;i++){
    const x=-20+i*.91, anchor=world.campPath.pointAt(x,-9.25-.28*Math.sin(i*.79));
    if(i%15===0||i%15===1||i%12===7)continue;
    const b=new THREE.Mesh(rock,stones[i%stones.length]);
    b.position.set(anchor.x,world.height(anchor.x,anchor.z)+.13,anchor.z);
    b.scale.set(.50+.19*Math.sin(i*4.83)**2,.39+.28*Math.sin(i*7.19)**2,.39+.23*Math.sin(i*3.11)**2);
    b.rotation.set(.23*Math.sin(i*3.12),i*4.87,.19*Math.cos(i*6.18));scene.add(b);
  }
  return {ground,wind:addPlantBatches(scene,world)};
}

export function makeWalker() {
  const group=new THREE.Group(),body=localGroup(group,0,0,0);
  const coat=material(0x995b43),trousers=material(0x3c454c),boots=material(0x434238),skin=material(0xb58e72);
  const ball=(parent,pos,scale,mat)=>{const m=new THREE.Mesh(new THREE.SphereGeometry(1,12,9),mat);m.position.set(...pos);m.scale.set(...scale);parent.add(m);return m;};
  ball(body,[0,1.18,0],[.17,.29,.235],coat);ball(body,[0,1.60,0],[.116,.143,.104],skin);
  ball(body,[-.016,1.7,0],[.121,.077,.107],trousers);
  const pack=block(body,[.13,.34,.25],[-.147,1.24,0],material(0x555e48));pack.rotation.z=.05;
  const legs=[],arms=[];
  for(const side of [-1,1]){
    const leg=localGroup(group,0,.89,side*.109);legs.push(leg);
    const lower=block(leg,[.145,.75,.14],[0,-.377,0],trousers);lower.rotation.z=-.03;
    block(leg,[.235,.11,.145],[.043,-.786,0],boots);
    const arm=localGroup(body,0,1.36,side*.214);arms.push(arm);
    ball(arm,[.005,-.19,0],[.069,.215,.07],coat);
    ball(arm,[.043,-.425,0],[.049,.079,.05],skin);
  }
  return {group,update(p,time,world){
    group.visible=Boolean(p?.visible);if(!group.visible)return;
    group.position.set(p.x,world.height(p.x,p.z),p.z);group.rotation.y=-p.yaw;
    const phase=p.walking?Math.sin(time*7)*.48:0;
    for(let i=0;i<2;i++){legs[i].rotation.z=(i?1:-1)*phase;arms[i].rotation.z=(i?-1:1)*phase*.8;}
  }};
}
