import assert from "node:assert/strict";
import * as THREE from "three";
import {buildHaloProfile,haloAt} from "../src/three/atlasHaloProfile.ts";
const g=new THREE.BufferGeometry();
const vertices=[-.16,0,-.05,.24,1.75,.28,.12,0,.12, -.31,.8,-.25,.43,1.1,.17,.3,1.4,-.04];
g.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
const profile=buildHaloProfile([g.getAttribute("position")]);
for(let i=0;i<vertices.length;i+=9){
 for(let u=0;u<=20;u++)for(let v=0;v<=20-u;v++){
   const a=u/20,b=v/20,c=1-a-b;
   const x=a*vertices[i]+b*vertices[i+3]+c*vertices[i+6];
   const y=a*vertices[i+1]+b*vertices[i+4]+c*vertices[i+7];
   const z=a*vertices[i+2]+b*vertices[i+5]+c*vertices[i+8];
   const ring=haloAt(profile,y);
   assert.ok(Math.hypot(x-ring.x,z-ring.z)<=ring.radius-.035,"ring must enclose actual cross section");
 }
}
assert.ok(haloAt(profile,1).x>0,"asymmetric anatomy shifts center");
assert.ok(Number.isFinite(haloAt(profile,1.75).radius));
g.dispose();
console.log("Atlas halo containment checks passed");
