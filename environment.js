import * as THREE from './assets/three.module.min.js';
import {seededEnvironment} from './seeded-render.js';
import {campsiteEnvironment,backgroundHeight} from './campsite-render.js';
import {addRegionalTerrain} from './regional-terrain.js';

export const asset = name => new URL('./assets/' + name, import.meta.url).href;

function loadTexture(name, repeat = false) {
  const map = new THREE.TextureLoader().load(asset(name));
  if (repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

const noise = `
float hash(vec2 p) { return fract(sin(dot(mod(p,311.0),vec2(127.1,311.7)))*43758.5453); }
float noise2(vec2 p) {
  vec2 i=floor(p), u=fract(p); u=u*u*(3.-2.*u);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
}
`;

function sky(scene, radius, climate) {
  const material = new THREE.ShaderMaterial({
    side:THREE.BackSide, depthWrite:false, uniforms:{
      haze:{value:climate?.haze??new THREE.Vector3(.87,.89,.82)}, overcast:{value:climate?.overcast??0},
      dayLight:{value:climate?.light??1}, daylightDir:{value:climate?.sun??new THREE.Vector3(-.66,.51,.4).normalize()}},

    vertexShader:`varying vec3 dir;
    void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.);}`,
    fragmentShader:`varying vec3 dir; uniform vec3 haze,daylightDir;uniform float overcast,dayLight; ${noise}
    void main(){
      vec3 n=normalize(dir); float h=max(0.,n.y);
      vec3 col=mix(vec3(.87,.89,.82),vec3(.44,.66,.77),pow(h,.54));
      vec2 uv=n.xz/(h+.12)*2.;
      float cloud=.53*noise2(uv)+.27*noise2(uv*2.)+.14*noise2(uv*4.)+.06*noise2(uv*8.);
      col=mix(col,vec3(.98,.96,.88),smoothstep(.43,.77,cloud)*.79*smoothstep(0.,.2,h));
      float sun=max(dot(n,normalize(daylightDir)),0.);
      col+=vec3(.17,.13,.055)*pow(sun,18.); col=mix(col*dayLight,haze*(.82+cloud*.29),overcast);gl_FragColor=vec4(col,1.);
    }`
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius,48,24),material);
  dome.renderOrder=-100; dome.frustumCulled=false; scene.add(dome);return dome;
}

// Horizon ranges are scenery beyond the navigable terrain.
function mountainRanges(scene) {
  const segments=384;
  for(let band=0;band<3;band++) {
    const p=[],col=[],idx=[];
    for(let i=0;i<=segments;i++){
      const a=i*2*Math.PI/segments;
      const ridge=.5+.22*Math.sin(3*a+band)+.19*Math.sin(7*a-.7*band)
        +.085*Math.sin(16*a+band*2)+.04*Math.sin(39*a-band)+.018*Math.cos(79*a+band);
      const radius=1300-band*295, top=100+ridge*(380-band*88);
      const shade=(band===0?[.62,.70,.70]:band===1?[.52,.63,.60]:[.45,.56,.51]);
      for(const [h,r] of [[-60,radius*.60],[top*.41,radius*.78],[top,radius]]){
        const fold=1+.025*Math.sin(a*31+band)+.018*Math.cos(a*83-h*.015);
        p.push(Math.cos(a)*r,h,Math.sin(a)*r);
        col.push(...shade.map(v=>THREE.ColorManagement.toWorkingColorSpace(new THREE.Color(v*fold,v*fold,v*fold),THREE.SRGBColorSpace).r));
      }
      if(i){const k=i*3;idx.push(k-3,k,k-2,k-2,k,k+1,k-2,k+1,k-1,k-1,k+1,k+2);}
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));g.setIndex(idx);
    scene.add(new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,fog:false})));
  }
}

function terrain(scene,world) {
  const g=new THREE.PlaneGeometry(world.width,world.depth,240,240); g.rotateX(-Math.PI/2);
  const pos=g.attributes.position;
  for(let i=0;i<pos.count;i++)pos.setY(i,world.height(pos.getX(i),pos.getZ(i)));
  g.computeVertexNormals();
  // Raster stores distance to the trail and a canopy shadow approximation.
  const size=768, field=new Uint8Array(size*size*4), step=world.width/size;
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const k=4*(j*size+i);
    field[k]=Math.min(255,Math.round(24*world.roadDistance((i+.5)*step-world.width/2,(j+.5)*step-world.depth/2)));
    field[k+1]=255; field[k+3]=255;
  }
  for(const t of world.trees) {
    const xx=(t.x+world.width/2+t.h*.45)/step, zz=(t.z+world.depth/2-t.h*.24)/step;
    const r=t.h*(t.kind==='pine'?.21:.34)/step;
    for(let j=Math.max(0,Math.floor(zz-r));j<Math.min(size,zz+r);j++)for(let i=Math.max(0,Math.floor(xx-r));i<Math.min(size,xx+r);i++){
      const d=((i-xx)**2+(j-zz)**2)/(r*r);
      if(d<1) field[(j*size+i)*4+1]*=.56+.44*d;
    }
  }
  const mask=new THREE.DataTexture(field,size,size);mask.minFilter=mask.magFilter=THREE.LinearFilter;mask.needsUpdate=true;
  const material=new THREE.ShaderMaterial({
    uniforms:{trailMap:{value:loadTexture('trail.webp',true)},forestMap:{value:loadTexture('floor.webp',true)},
      field:{value:mask},worldSize:{value:world.width},robot:{value:new THREE.Vector2()}},
    vertexShader:`varying vec3 vWorld; varying vec3 norm;
      void main(){vWorld=position;norm=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform sampler2D trailMap, forestMap, field; uniform float worldSize; uniform vec2 robot;
      varying vec3 vWorld; varying vec3 norm; ${noise}
      void main(){
        vec2 p=vWorld.xz; vec4 info=texture2D(field,p/worldSize+.5); float d=info.r*255./24.;
        float grass=noise2(p*.85)*.45+noise2(p*3.2)*.24+noise2(.12*p)*.31;
        float edge=smoothstep(2.85,4.2,d+(grass-.5)*1.6);
        vec3 leaves=texture2D(forestMap,p*.28).rgb;
        vec3 floorColor=mix(leaves*.78,leaves*vec3(.60,.82,.49),smoothstep(.32,.68,grass));
        vec3 gravel=texture2D(trailMap,p*.63).rgb;
        float rut=1.-smoothstep(.18,.51,abs(d-1.25+.08*sin(.7*p.x)));
        vec3 tread=gravel*mix(vec3(.94,.93,.85),vec3(.82,.84,.77),rut);
        tread=mix(tread,tread*vec3(.76,.89,.60),smoothstep(.48,.70,grass)*(1.-rut)*.72);
        vec3 color=mix(tread,floorColor,edge);
        float shade=clamp(info.g+.075*(grass-.5),.38,1.);
        float light=clamp(dot(normalize(norm),normalize(vec3(-.4,1.,.35))),.35,1.);
        color*=mix(.70,1.15,shade)*(.9+.15*light)*(.87+.20*noise2(p*.055));
        vec2 delta=p-robot;color*=mix(.57,1.,smoothstep(.32,.96,length(delta)));
        color=mix(color,vec3(.65,.72,.66),1.-exp(-length(cameraPosition-vWorld)*.0025));gl_FragColor=vec4(color,1.);
      }`
  });
  const mesh=new THREE.Mesh(g,material);scene.add(mesh);return mesh;
}

const plants = [
  ['fir_tree_01-0.webp',.494],['fir_tree_01-1.webp',.470],
  ['tree_small_02-0.webp',.792],['tree_small_02-1.webp',.840],
  ['fern_02-0.webp',2.789],['shrub_02-0.webp',.898],['grass_medium_01-0.webp',1.777]
];

// Cylindrical billboards use baked botanical meshes with per-instance sizes and wind phases.
function addPlantBatches(scene,world) {
  const batches=plants.map(()=>[]);
  for(const t of world.trees){
    const id=(t.kind==='pine'?0:2)+(t.seed<.5?0:1);
    batches[id].push([t.x,world.height(t.x,t.z)-.03,t.z,t.h,t.seed]);
  }
  const camp=world.campPath;
  let seed=10642;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  if(camp){
    // Background trees are outside the simulation map. Near-field trees always come from world.trees.
    for(let i=0;i<760;i++){
      const x=(random()-.5)*145,z=(random()-.5)*145;
      if(Math.max(Math.abs(x),Math.abs(z))<world.width/2+1)continue;
      const id=random()<.82?2+(random()>.5?1:0):(random()>.5?1:0);
      batches[id].push([x,backgroundHeight(x,z,world.width)-.13,z,7+random()*13,random()]);
    }
  }
  const skipPad=(x,z)=>camp && camp.pads.some(p=>{
    const dx=x-p.x,dz=z-p.z,c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    return Math.abs(dx*c+dz*s)<p.lengthM/2+.1 && Math.abs(-dx*s+dz*c)<p.widthM/2+.12;
  });
  for(let i=0;i<(camp?380:23000);i++){
    const x=(random()-.5)*world.width,z=(random()-.5)*world.depth;
    const rd=world.roadDistance(x,z);if(skipPad(x,z)||rd<3.4 || (rd>8 && random()>.7))continue;
    const shrub=random()<.22, h=shrub?.62+1.25*random():.19+.49*random();
    batches[shrub?5:4].push([x,world.height(x,z)-.025,z,h,random()]);
  }
  // Meadow and roadside tufts occupy the road verge and sparse forest floor.
  for(let i=0;i<(camp?550:38000);i++){
    const x=(random()-.5)*world.width;
    const side=random()>.5 ? 1 : -1;
    const z=i<(camp?200:20000) ? world.roadZ(x)+side*(3.3+10*random()) : (random()-.5)*world.depth;
    const rd=world.roadDistance(x,z);
    if(skipPad(x,z)||rd<3.28 || (rd>5.5 && random()>.6))continue;
    const height=.12+.34*random();
    batches[6].push([x,world.height(x,z)-.018,z,height,random()]);
  }
  const time={value:0};
  batches.forEach((instances,id)=>{
    const g=new THREE.InstancedBufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute([-.5,0,0,.5,0,0,-.5,1,0,.5,1,0],3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1,1,1],2));g.setIndex([0,1,2,2,1,3]);
    const offsets=[],sizes=[];
    for(const [x,y,z,h,seed] of instances){offsets.push(x,y,z);sizes.push(h*(.90+.20*seed)*plants[id][1],h,seed);}
    g.setAttribute('offset',new THREE.InstancedBufferAttribute(new Float32Array(offsets),3));
    g.setAttribute('sizeSeed',new THREE.InstancedBufferAttribute(new Float32Array(sizes),3));
    const mat=new THREE.ShaderMaterial({
      uniforms:{autumn:{value:camp && id>=2 && id<=3 ? 1 : 0},treeMap:{value:loadTexture(plants[id][0])},time, small:{value:id>=4?1:0}},
      side:THREE.DoubleSide,
      vertexShader:`attribute vec3 offset,sizeSeed;uniform float time,small;
      varying vec2 tex; varying float tint,dist; void main(){
        tex=vec2(sizeSeed.z>.5?1.-uv.x:uv.x,uv.y);tint=sizeSeed.z;
        vec3 eye=cameraPosition-offset; dist=length(eye); vec2 facing=normalize(eye.xz+vec2(.0001,0.));
        vec3 right=vec3(facing.y,0.,-facing.x);
        vec3 pos=offset+right*position.x*sizeSeed.x+vec3(0.,position.y*sizeSeed.y,0.);
        float crown=position.y*position.y;
        pos.x+=crown*sizeSeed.y*(.009*sin(time*1.3+offset.x*.26)+.004*cos(time*2.5+offset.z*.51));
        // A little parallax keeps the crown visible in the high overview camera.
        pos.xz-=facing*position.y*sizeSeed.y*.28*max(normalize(eye).y,0.);
        vec4 clip=projectionMatrix*viewMatrix*vec4(pos,1.);
        if(small>.5 && dist>90.)clip=vec4(2.,2.,2.,1.);
        gl_Position=clip;
      }`,
      fragmentShader:`uniform sampler2D treeMap; uniform float autumn; varying vec2 tex; varying float tint,dist;
      void main(){
        vec4 c=texture2D(treeMap,tex); if(c.a<.33)discard;
        c.rgb*=mix(vec3(.72,.80,.71),vec3(1.08,1.035,.93),tint);
        float lit=smoothstep(.1,.34,c.g*1.4-c.r*.41-c.b*.28);
        c.rgb=mix(c.rgb,c.rgb*mix(vec3(.95,1.01,.88),vec3(1.43,.92,.57),smoothstep(.42,.93,tint)),autumn*lit);
        c.rgb=mix(c.rgb,vec3(.67,.74,.69),1.-exp(-dist*.0033));gl_FragColor=vec4(c.rgb,1.);
      }`
    }); const mesh=new THREE.Mesh(g,mat);mesh.frustumCulled=false;scene.add(mesh);
  });
  return time;
}

export function makeEnvironment(scene,world){
  if(world.campPath)return campsiteEnvironment(scene,world,{sky,mountainRanges,addPlantBatches,loadTexture});
  if(world.seedMap)return seededEnvironment(scene,world,{sky,plants,loadTexture});
  const geographic = world.terrain.id === 'woraksan';
  sky(scene, geographic ? 7100 : 2900);
  if (geographic) addRegionalTerrain(scene,world);
  else mountainRanges(scene);
  const ground=terrain(scene,world);
  const wind=addPlantBatches(scene,world);
  return {ground,wind};
}
