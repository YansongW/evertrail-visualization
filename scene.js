import * as THREE from './assets/three.module.min.js';
import {makeWalker} from './campsite-render.js';
import {asset, makeEnvironment} from './environment.js';

async function loadRanger(group, lidar) {
  const [parts, bytes] = await Promise.all([
    fetch(asset('ranger.json')).then(r=>{if(!r.ok)throw Error('Ranger 网格清单读取失败');return r.json();}),
    fetch(asset('ranger.bin')).then(r=>{if(!r.ok)throw Error('Ranger 网格读取失败');return r.arrayBuffer();})
  ]);
  for(const part of parts){
    const coordinates = new Int16Array(bytes,part.offset,part.vertices*3);
    const indices = new Uint16Array(bytes,part.offset+coordinates.byteLength,part.triangles*3);
    const xyz = new Float32Array(coordinates.length), colors = new Float32Array(coordinates.length);
    const isBase=part.name==='base_link';
    const wheel=part.name.endsWith('_wheel_link')&&!part.name.includes('steering');
    const wheelX=part.name[0]==='f'?.445:-.445;
    const paint=new THREE.Color();
    for(let i=0;i<xyz.length;i+=3){
      const [x,y,z]=[coordinates[i]/1000,coordinates[i+1]/1000,coordinates[i+2]/1000];
      // ROS x forward, y left, z up -> renderer x forward, y up, z right.
      xyz[i]=x; xyz[i+1]=z+.413; xyz[i+2]=-y;
      const radial=Math.hypot(x-wheelX,z+.258);
      if(isBase)paint.setHex(z>.034?0xc8d0cb:z>-.095?0x65716c:0x313b3b);
      else if(wheel)paint.setHex(radial<.089?0x748084:0x242c2c);
      else paint.setHex(0x40494b);
      paint.toArray(colors,i);
    }
    const geom=new THREE.BufferGeometry();
    geom.setAttribute('position',new THREE.BufferAttribute(xyz,3));
    geom.setAttribute('color',new THREE.BufferAttribute(colors,3));
    geom.setIndex(new THREE.BufferAttribute(indices,1)); geom.computeVertexNormals();
    const mesh=new THREE.Mesh(geom,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.66,metalness:.16}));
    mesh.name=part.name;
    group.add(mesh);
  }
  // A flat marker at the browser ray origin. The WLR-750H housing and mounting
  // transform have not been measured. The nine chassis meshes are the AgileX assembly.
  const face=new THREE.Mesh(new THREE.BoxGeometry(.018,.058,.155),
    new THREE.MeshStandardMaterial({color:0x293b3d,metalness:.12,roughness:.58}));
  face.name='illustrative_front_lidar_marker';
  face.position.set(lidar.forwardM-.009,lidar.heightM,lidar.rightM);
  const aperture=new THREE.Mesh(new THREE.PlaneGeometry(.117,.012),
    new THREE.MeshBasicMaterial({color:0x9cd4c5}));
  aperture.rotation.y=Math.PI/2;
  aperture.position.x=.0092;
  face.add(aperture);
  group.add(face);
}

function marker(letter,color) {
  const group=new THREE.Group();
  const ring=new THREE.Mesh(new THREE.RingGeometry(.77,.81,64),new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide}));
  ring.rotation.x=-Math.PI/2;ring.position.y=.045;group.add(ring);
  if(letter==='B'){
    const pole=new THREE.Mesh(new THREE.CylinderGeometry(.025,.025,1.8,8),new THREE.MeshBasicMaterial({color}));
    pole.position.y=.9; group.add(pole);
    const canvas=document.createElement('canvas');canvas.width=96;canvas.height=96;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#e5ac73';ctx.beginPath();ctx.arc(48,48,40,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#182521';ctx.font='bold 48px sans-serif';ctx.textAlign='center';ctx.fillText(letter,48,66);
    const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
    const label=new THREE.Sprite(new THREE.SpriteMaterial({map:tex}));label.position.y=1.92;label.scale.setScalar(.78);group.add(label);
  }
  return group;
}

// Cartographic place labels are overlays, outside the sensor and collision geometry.
function placeLabel(place,world) {
  const canvas=document.createElement('canvas');canvas.width=320;canvas.height=96;
  const ctx=canvas.getContext('2d');
  const camp=place.id==='camp', supply=place.id==='supply';
  const pigment=camp?'#cce39d':supply?'#ffbc87':'#c8dedc';
  ctx.font='600 36px system-ui,sans-serif';
  const width=Math.ceil(ctx.measureText(place.name).width)+78;
  const left=(320-width)/2;
  ctx.fillStyle='rgba(25,39,34,.92)';ctx.beginPath();ctx.roundRect(left,10,width,66,9);ctx.fill();
  ctx.fillStyle=pigment;
  if(camp){
    ctx.beginPath();ctx.moveTo(left+13,54);ctx.lineTo(left+28,29);ctx.lineTo(left+44,54);ctx.closePath();ctx.fill();
    ctx.fillStyle='#26372d';ctx.beginPath();ctx.moveTo(left+22,54);ctx.lineTo(left+28,43);ctx.lineTo(left+34,54);ctx.fill();
  }else{
    ctx.fillRect(left+18,32,22,22);ctx.fillStyle='#26372d';
    ctx.fillRect(left+26,37,5,12);ctx.fillRect(left+22,41,13,4);
  }
  ctx.fillStyle='#faf8ec';ctx.textBaseline='middle';ctx.fillText(place.name,left+52,44);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  const label=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false,depthWrite:false,fog:false}));
  // Offset the camp placard to the side of the road to preserve the chassis silhouette.
  label.position.set(place.x+(camp?1.2:0),world.height(place.x,place.z)+(camp?1.38:1.8),place.z+(camp?2.2:0));
  return label;
}

export class ForestScene {
  constructor(canvas,world,{onPick=()=>{}}={}) {
    this.world=world; this.canvas=canvas; this.onPick=onPick;
    this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
    this.renderer.setPixelRatio(Math.min(1.5,devicePixelRatio || 1));
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color(0xd2dfd6);
    this.scene.fog=new THREE.FogExp2(0xc1cfbf,.0031);
    this.camera=new THREE.PerspectiveCamera(56,1,.055,world.seedMap ? world.width*3.2 : world.terrain.id==='woraksan'?7600:3300);
    this.environment=makeEnvironment(this.scene,world);
    this.labelProjection=new THREE.Vector3();
    const cl=this.environment.climate;
    this.scene.add(new THREE.HemisphereLight(0xe8f4ff,0xb7aa86,1.75*(cl?.light??1)));
    const sun=new THREE.DirectionalLight(0xffefd0,2.3);sun.position.set(-.55,.9,.4);
    if(cl){sun.position.copy(cl.sun);sun.intensity*=cl.light*(1-.5*cl.overcast);}
    this.scene.add(sun);
    this.ranger=new THREE.Group();this.ranger.rotation.order='YXZ';this.scene.add(this.ranger);
    this.ready=loadRanger(this.ranger,world.lidar);
    this.ready.catch(err=>{canvas.setAttribute('aria-label','三维森林 · '+err.message);console.error(err);});
    if(world.campPath || world.expedition){
      this.walker=makeWalker();this.walker.group.visible=false;this.scene.add(this.walker.group);
    }
    this.places=world.landmarks.map(p=>placeLabel(p,world));
    this.scene.add(...this.places);
    this.markA=marker('A',0xe1ef9a);this.markB=marker('B',0xf6b47d);this.scene.add(this.markA,this.markB);
    if(world.campPath||world.expedition)this.markA.visible=false;
    this.trail=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xf1db75}));
    this.trail.frustumCulled=false;this.scene.add(this.trail);
    this.cloud=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({
      size:.085,vertexColors:true,sizeAttenuation:true,depthWrite:false
    }));this.cloud.frustumCulled=false;this.cloud.visible=false;this.scene.add(this.cloud);
    this.ray=new THREE.Raycaster(); this.pointer=new THREE.Vector2();this.target=new THREE.Vector3();
    this.eye=new THREE.Vector3();this.look=new THREE.Vector3();this.setView('orbit');
    this.bindControls();
  }

  bindControls() {
    const canvas=this.canvas;
    canvas.style.touchAction='none'; let gesture=null;
    canvas.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      gesture={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false};
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove',e=>{
      if(!gesture || e.pointerId!==gesture.id)return;
      if(Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>4)gesture.moved=true;
      if(gesture.moved){
        this.azimuth-=(e.clientX-gesture.lastX)*.007;
        this.elevation=THREE.MathUtils.clamp(this.elevation+(e.clientY-gesture.lastY)*.006,-.04,1.44);
      }
      gesture.lastX=e.clientX;gesture.lastY=e.clientY;
    });
    canvas.addEventListener('pointerup',e=>{
      if(!gesture || e.pointerId!==gesture.id)return;
      if(!gesture.moved){
        const r=canvas.getBoundingClientRect();this.pointer.set(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height);
        this.ray.setFromCamera(this.pointer,this.camera);
        const hit=this.ray.intersectObject(this.environment.ground,false)[0] ??
          (this.environment.farGround && this.ray.intersectObject(this.environment.farGround,false)[0]);
        if(hit)this.onPick(hit.point.x,hit.point.z);
      }
      gesture=null;
    });
    canvas.addEventListener('pointercancel',()=>{gesture=null;});
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();const factor=Math.exp(THREE.MathUtils.clamp(e.deltaY*.0015,-.55,.55));
      if(this.view==='vehicle') this.camera.fov=THREE.MathUtils.clamp(this.camera.fov*factor,32,87);
      else this.distance=THREE.MathUtils.clamp(this.distance*factor,1.2,this.world.seedMap?this.world.width*1.6:680);
      this.camera.updateProjectionMatrix();
    },{passive:false});
  }

  setView(view) {
    this.view=view;this.camera.fov=view==='vehicle'?72:54;
    const presets={orbit:this.world.expedition?[2.57,.34,4.8]:this.world.campPath?[2.53,.36,4.7]:[.79,.25,3.5], follow:[Math.PI,.35,6.2], vehicle:[0,0,2.5], overview:[this.world.expedition?Math.PI/2:2.2,this.world.expedition?1.18:.96,this.world.seedMap?this.world.width*(this.world.expedition?1.07:1.42):this.world.campPath?36:465]};
    [this.azimuth,this.elevation,this.distance]=presets[view]||presets.orbit;
    this.camera.updateProjectionMatrix();
  }
  setPointCloud(show){this.cloud.visible=!!show;}
  updateCamera(pose) {
    const {x,z,yaw}=pose;const ground=this.world.height(x,z);
    if(this.world.expedition){
      if(this.orbitYaw===undefined || Math.hypot(x-this.viewX,z-this.viewZ)>30)this.orbitYaw=yaw;
      this.viewX=x;this.viewZ=z;
    }
    const absolute=this.azimuth+(this.view==='follow'||this.view==='vehicle'?yaw:this.view==='orbit'?(this.orbitYaw??0):0);
    if(this.view==='vehicle'){
      this.eye.set(x+.34*Math.cos(yaw),ground+.87,z+.34*Math.sin(yaw));
      const dx=Math.cos(absolute), dz=Math.sin(absolute);
      const tilt = (this.world.seedMap || this.world.terrain.id==='woraksan') ? this.world.height(x+dx,z+dz)-ground : 0;
      this.look.set(this.eye.x+dx,this.eye.y+Math.sin(this.elevation)+tilt,this.eye.z+dz);
    }else{
      this.target.set(x,ground+.53,z);
      if(this.view==='overview') this.target.set(0,this.world.height(0,0),0);
      this.eye.set(this.target.x+Math.cos(absolute)*Math.cos(this.elevation)*this.distance,
        this.target.y+Math.sin(this.elevation)*this.distance,
        this.target.z+Math.sin(absolute)*Math.cos(this.elevation)*this.distance);
      this.eye.y=Math.max(this.eye.y,this.world.height(this.eye.x,this.eye.z)+.28);
      this.look.copy(this.target);
      if(this.view!=='overview'){
        const forward=Math.min(this.distance*.19,1.3);
        this.look.x-=Math.cos(absolute)*forward;this.look.z-=Math.sin(absolute)*forward;
        this.look.y+=(this.world.campPath||this.world.expedition) ? .16 : .34;
      }
    }
    this.camera.position.copy(this.eye);this.camera.lookAt(this.look);
    const overview=this.view==='overview' && this.world.seedMap;
    const occupiedLabels=[];
    if(overview)this.camera.updateMatrixWorld();
    for(const label of this.places){
      const distance=this.eye.distanceTo(label.position);
      label.visible=this.view==='overview' || (!this.world.campPath && distance<115 && (!this.world.expedition || distance>12));
      const w=overview?distance*.15:Math.min(42,Math.max(1.16,distance*.17));
      label.scale.set(w,w*.3,1);
      if(overview){
        const ndc=this.labelProjection.copy(label.position).project(this.camera);
        const x=(ndc.x+1)*this.width/2,y=(1-ndc.y)*this.height/2;
        label.visible=ndc.z<1 && !occupiedLabels.some(p=>Math.abs(p.x-x)<77 && Math.abs(p.y-y)<17);
        if(label.visible)occupiedLabels.push({x,y});
        label.renderOrder=5;
      }else label.renderOrder=0;
    }
  }
  updateMission(mission) {
    const {pose,a,b,scan,trail}=mission, {height}=this.world;
    this.ranger.position.set(pose.x,height(pose.x,pose.z),pose.z);
    const c=Math.cos(pose.yaw),s=Math.sin(pose.yaw);
    const gx=height(pose.x+.5,pose.z)-height(pose.x-.5,pose.z);
    const gz=height(pose.x,pose.z+.5)-height(pose.x,pose.z-.5);
    this.ranger.rotation.set(-Math.atan(-gx*s+gz*c),-pose.yaw,Math.atan(gx*c+gz*s),'YXZ');
    this.ranger.visible=this.view!=='vehicle';
    this.markA.position.set(a.x,height(a.x,a.z),a.z);this.markB.position.set(b.x,height(b.x,b.z),b.z);
    this.environment.ground.material.uniforms.robot.value.set(pose.x,pose.z);
    if(this.priorTrail!==trail || this.trailSize!==trail.length) {
      const g=this.trail.geometry;
      g.dispose();
      g.setAttribute('position',new THREE.Float32BufferAttribute(trail.flatMap(p=>[p.x,p.y+.07,p.z]),3));
      this.priorTrail=trail;this.trailSize=trail.length;
    }
    if(this.cloud.visible && this.priorScan!==scan){
      const pos=[],col=[];
      for(const p of scan){pos.push(p.x,p.y+.052,p.z);col.push(...(p.kind==='trunk'?[1,.56,.18]:[.18,1,.86]));}
      const g=this.cloud.geometry;g.dispose();
      g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
      this.priorScan=scan;
    }
  }
  render(mission,timeSeconds) {
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;if(w<2||h<2)return;
    if(this.width!==w||this.height!==h){
      this.width=w;this.height=h;this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
    }
    this.environment.wind.value=timeSeconds%10000;
    this.walker?.update(mission.pedestrian,mission.elapsed,this.world);
    this.updateMission(mission);this.updateCamera(mission.pose);this.environment.update?.(mission.pose,this.camera,this.view);this.renderer.render(this.scene,this.camera);
  }
}
