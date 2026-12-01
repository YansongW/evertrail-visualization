import * as THREE from './assets/three.module.min.js';

// Include the local patch edges in the regional lattice, so its hole fits the
// 480 m forest exactly. The surroundings are geographic context for the driver.
function coordinates(samples, centre, spacing, half) {
  const axis = Array.from({length: samples}, (_,i) => (i-centre)*spacing);
  return [...new Set([...axis, -half, half])].sort((a,b)=>a-b);
}

export function addRegionalTerrain(scene, world) {
  const dem=world.terrain, half=world.width/2;
  const x=coordinates(dem.count,dem.centerColumn,dem.sourceStep,half);
  const z=coordinates(dem.count,dem.centerRow,dem.sourceStep,half);
  const positions=[], indices=[];
  for(let j=0;j<z.length;j++){
    for(let i=0;i<x.length;i++){
      positions.push(x[i],dem.height(x[i],z[j]),z[j]);
      if(i===x.length-1 || j===z.length-1) continue;
      if(x[i]>=-half && x[i+1]<=half && z[j]>=-half && z[j+1]<=half) continue;
      const a=j*x.length+i,b=a+x.length;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material=new THREE.ShaderMaterial({
    vertexShader:`varying vec3 n,p;void main(){
      n=normal;p=position;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`varying vec3 n,p;void main(){
      vec3 N=normalize(n), sun=normalize(vec3(-.50,.72,.45));
      float slope=1.-clamp(N.y,0.,1.);
      vec3 green=mix(vec3(.26,.35,.24),vec3(.37,.43,.30),smoothstep(180.,1010.,p.y));
      vec3 albedo=mix(green,vec3(.57,.56,.49),smoothstep(.13,.42,slope));
      vec3 rgb=albedo*(.67+.43*max(0.,dot(N,sun)));
      float haze=1.-exp(-length(cameraPosition-p)*.00053);
      gl_FragColor=vec4(mix(rgb,vec3(.74,.80,.77),haze),1.);
    }`
  });
  scene.add(new THREE.Mesh(geometry,material));
}
