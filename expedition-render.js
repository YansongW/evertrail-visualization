import * as THREE from './assets/three.module.min.js';
import {campSites,releaseCampSite} from './campsite-render.js';

export const sectionColors={camp:'#d88774',gravel:'#c7bbaa',forest:'#e1c77e',ridge:'#82b6a7'};

// Attributes refer to actual route cross-sections. Blending within 5 m of a
// transition softens the material change without moving the path or landmarks.
export function crossSection(map,x){
  const s=map.stationAt(x,map.roadZ(x)), section=map.sectionAtX(x);
  const limit=THREE.MathUtils.clamp;
  const below=s-section.startM,above=section.endM-s;
  let other=section, t=0;
  if(below>=0 && below<5){other=map.segmentAt(Math.max(0,section.startM-.5));t=(5-below)/10;}
  else if(above>=0 && above<5){other=map.segmentAt(Math.min(map.routeLengthM,section.endM+.5));t=(5-above)/10;}
  const kind=k=>Number(section.kind===k)*(1-t)+Number(other.kind===k)*t;
  const axis=map.roadZ(x),delta=(map.roadZ(x+.4)-map.roadZ(x-.4))/.8;
  return {axis,normal:1/Math.hypot(delta,1),band:[limit(map.roadWidthAt(x),.8,12)/2,kind('camp'),kind('gravel'),kind('ridge')]};
}

// Visual material labels are restricted to the scene renderer and operator atlas.
export const expeditionFragment=`
uniform sampler2D asphalt,stoneMap,treeShade;
uniform vec2 shadeOrigin;
uniform vec4 nearbyPads[4],sideRoads[4];
uniform vec2 padSize[4];
varying vec4 band;
vec3 expeditionSurface(vec2 p,float across,vec3 soilColor){
  float radius=abs(across),halfWidth=band.x;
  float mottled=canopyNoise(p*.35), grain=canopyNoise(p*17.3), cluster=canopyNoise(p*.07);
  float faded=.15+.55*mottled;
  vec3 red=texture2D(asphalt,p*.92).rgb*vec3(1.07,.94,.94);
  red=mix(red,vec3(dot(red,vec3(.30,.38,.32)))*1.1,faded);
  float green=smoothstep(.13,.26,canopyNoise(vec2(p.x*.15,5.4)));
  float stripe=smoothstep(halfWidth-.135,halfWidth-.110,radius)*(1.-smoothstep(halfWidth-.034,halfWidth-.013,radius));
  red=mix(red,vec3(.26,.51,.39),stripe*green*(.69+.23*grain));
  float arrow=abs(mod(p.x+2.1,23.)-11.5+.92*radius)-.041;
  red=mix(red,vec3(.82,.83,.76),(1.-smoothstep(-.016,.025,arrow))*(1.-smoothstep(.20,.3,radius))*(.59+.32*grain));
  vec3 stone=mix(texture2D(stoneMap,p*1.32).rgb,vec3(.40,.414,.438),.24)*(.91+.17*mottled);
  vec3 dirt=texture2D(gravel,p*.54).rgb;
  float twist=(canopyNoise(p*.21)-.5)*.22;
  float tracks=1.-smoothstep(.11,.53,abs(radius-min(halfWidth*.46,.93)+twist));
  vec3 forest=mix(dirt*vec3(.81,.79,.62),stone*.94,.18+band.w*.29);
  float bare=smoothstep(.28,.83,mottled*.43+cluster*.57);
  forest=mix(forest,forest*vec3(.63,.82,.55),(1.-tracks)*(.23+.66*bare));
  forest=mix(forest,soilColor*1.23,smoothstep(.53,.84,mottled)*(.18+.26*(1.-tracks)));
  forest+=.024*(grain-.5);
  vec3 natural=mix(forest,mix(stone,dirt,.42),band.z);
  float edge=smoothstep(halfWidth-.36,halfWidth+.33,radius+(.22+.16*band.w)*(mottled-.5));
  vec3 forestFloor=soilColor*mix(vec3(.96,.99,.95),vec3(1.17,.99,.77),band.w);
  vec3 mineral=stone*.82*vec3(1.10,1.055,.99);
  float bareRock=smoothstep(.57,.78,.72*cluster+.28*mottled)*band.w;
  forestFloor=mix(forestFloor,mineral,bareRock*.80);
  forestFloor*=mix(vec3(.88,1.10,.96),vec3(1.07,1.00,.89),band.w+band.y);
  vec3 result=mix(natural,forestFloor,edge);
  float campEdge=smoothstep(halfWidth-.018,halfWidth+.016,radius+(grain-.5)*.018);
  vec3 developed=mix(red,stone,campEdge);
  developed=mix(developed,forestFloor,smoothstep(halfWidth+1.12,halfWidth+1.41,radius+.16*(mottled-.5)));
  result=mix(result,developed,band.y);
  float spur=1.e5;
  for(int i=0;i<4;i++){
    vec2 a=sideRoads[i].xy,b=sideRoads[i].zw,delta=b-a;
    float f=clamp(dot(p-a,delta)/max(.01,dot(delta,delta)),0.,1.);
    spur=min(spur,distance(p,a+f*delta));
  }
  result=mix(result,mix(stone,dirt,.53),(1.-smoothstep(.93,1.49,spur)) * smoothstep(halfWidth,halfWidth+.3,radius));
  for(int i=0;i<4;i++){
    vec2 dp=p-nearbyPads[i].xy,dir=nearbyPads[i].zw;
    vec2 inPad=abs(vec2(dot(dp,dir),dot(dp,vec2(-dir.y,dir.x))))-padSize[i];
    float margin=max(inPad.x,inPad.y);
    result=mix(result,vec3(.70,.635,.53)*(.72+.44*red.r+.12*mottled),1.-smoothstep(-.04,.05,margin));
  }
  vec2 uv=(p-shadeOrigin)/160.+.5;
  float shadeMask=texture2D(treeShade,clamp(uv,0.,1.)).r;
  float within=1.-smoothstep(.45,.50,max(abs(uv.x-.5),abs(uv.y-.5)));
  return result*mix(1.,mix(.46+.36*canopyNoise(p*2.3),1.06,shadeMask),within);
}
`;
export function expeditionSupply(scene,world,loadTexture){
  const map=world.expedition;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,256,256);
  const shade=new THREE.CanvasTexture(canvas);shade.flipY=false;
  const shadeOrigin={value:new THREE.Vector2()};
  const asphalt=loadTexture('camp-pavement.webp',true),stoneMap=loadTexture('camp-gravel.webp',true);
  const sand=new THREE.MeshStandardMaterial({color:0xd8be9c,roughness:1,map:asphalt,polygonOffset:true,polygonOffsetFactor:-1});
  const nearbyPads=Array.from({length:4},()=>new THREE.Vector4(1e8,1e8,1,0));
  const padSize=Array.from({length:4},()=>new THREE.Vector2());
  const sideRoads=Array.from({length:4},(_,i)=>{
    const b=map.branches[i];
    return b?new THREE.Vector4(b.x,b.z,b.endX,b.endZ):new THREE.Vector4(1e8,1e8,1e8,1e8);
  });
  const loaded=new Map();
  function update(cx,cz){
    const pads=map.pads ?? [];
    const nearest=pads.slice().sort((a,b)=>Math.hypot(a.x-cx,a.z-cz)-Math.hypot(b.x-cx,b.z-cz));
    nearbyPads.forEach((vec,i)=>{
      const pad=nearest[i];if(!pad){vec.set(1e8,1e8,1,0);return;}
      vec.set(pad.x,pad.z,Math.cos(pad.yaw),Math.sin(pad.yaw));padSize[i].set(pad.lengthM/2,pad.widthM/2);
    });
    for(const [i,group] of loaded){
      if(Math.hypot(pads[i].x-cx,pads[i].z-cz)>135){
        scene.remove(group);releaseCampSite(group,sand);loaded.delete(i);
      }
    }
    pads.forEach((pad,i)=>{
      if(!loaded.has(i)&& Math.hypot(pad.x-cx,pad.z-cz)<120){
        const group=new THREE.Group();campSites(group,world,[pad],i);scene.add(group);loaded.set(i,group);
      }
    });
    shadeOrigin.value.set(cx,cz);
    ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='white';ctx.fillRect(0,0,256,256);
    ctx.setTransform(256/160,0,0,256/160,128-cx*256/160,128-cz*256/160);
    for(const tree of map.treesIn(cx,cz,120)){
      const x=tree.x+tree.h*.30,z=tree.z-tree.h*.61;
      const r=tree.h*(tree.kind==='pine'?.23:.30);
      const g=ctx.createRadialGradient(x,z,0,x,z,r);
      g.addColorStop(0,'rgba(0,0,0,.69)');g.addColorStop(.62,'rgba(0,0,0,.43)');g.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=g;ctx.fillRect(x-r,z-r,2*r,2*r);
      ctx.lineWidth=Math.max(.11,tree.r*.85);ctx.strokeStyle='rgba(0,0,0,.24)';
      ctx.beginPath();ctx.moveTo(tree.x,tree.z);ctx.lineTo(x,z);ctx.stroke();
    }
    shade.needsUpdate=true;
  }
  return {uniforms:{asphalt:{value:asphalt},stoneMap:{value:stoneMap},treeShade:{value:shade},shadeOrigin,nearbyPads:{value:nearbyPads},padSize:{value:padSize},sideRoads:{value:sideRoads}},update};
}

export function paintExpeditionRoute(c,map,px,pz,s,bounds){
  c.save();c.lineJoin=c.lineCap='round';
  for(const section of map.segments){
    const a=map.pointAt(section.startM),b=map.pointAt(section.endM);
    if(bounds && (Math.max(a.x,b.x)<bounds.x0-8 || Math.min(a.x,b.x)>bounds.x1+8))continue;
    let start=section.startM,end=section.endM;
    if(bounds){
      const from=map.stationAt(bounds.x0,map.roadZ(bounds.x0)),to=map.stationAt(bounds.x1,map.roadZ(bounds.x1));
      start=Math.max(start,Math.min(from,to)-10);end=Math.min(end,Math.max(from,to)+10);
    }
    if(end<=start)continue;
    const count=Math.min(1600,Math.max(2,Math.ceil((end-start)/Math.max(1,4/s))));
    c.beginPath();
    for(let i=0;i<=count;i++){
      const pt=map.pointAt(start+(end-start)*i/count);
      if(!i)c.moveTo(px(pt.x),pz(pt.z));else c.lineTo(px(pt.x),pz(pt.z));
    }
    c.lineWidth=Math.max(2,section.widthM*s);c.strokeStyle=sectionColors[section.kind]||sectionColors.forest;c.stroke();
  }
  if(map.woodland){
    const {x,z,radiusM}=map.woodland;
    c.strokeStyle='#a6c995';c.lineWidth=1.2;c.setLineDash([5,4]);
    c.beginPath();c.arc(px(x),pz(z),Math.max(4,radiusM*s),0,Math.PI*2);c.stroke();
    if(radiusM*s>24){c.setLineDash([]);c.font='11px system-ui';c.fillStyle='#d8ebbd';c.fillText('授权林间区',px(x)+4,pz(z)+5);}
  }
  c.restore();
}
