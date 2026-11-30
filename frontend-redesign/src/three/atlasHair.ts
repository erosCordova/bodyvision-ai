import * as THREE from "three";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";

// A volumetric fall of long hair attached to the existing scalp mesh.
// Dimensions are in the atlas's normalized 1.75 m coordinate system.
export function extendScalpHair(scalp:THREE.BufferGeometry,body:THREE.BufferGeometry){
 scalp.computeBoundingBox();
 const box=scalp.boundingBox!;
 const mid=box.getCenter(new THREE.Vector3());
 const width=box.getSize(new THREE.Vector3()).x;
 const top=box.max.y-.035;
 const rows=48, sides=72, length=.49;
 const positions:number[]=[], indices:number[]=[];
 const bp=body.getAttribute("position");
 // Fit the fall behind the actual neck and back, including female morphology.
 const back=new Float32Array(rows+1).fill(Infinity);
 for(let i=0;i<bp.count;i++){
   const x=bp.getX(i)-mid.x,y=bp.getY(i),z=bp.getZ(i);
   if(Math.abs(x)>width*.76)continue;
   const row=Math.round((top-y)/length*rows);
   if(row>=0&&row<=rows)back[row]=Math.min(back[row],z);
 }
 const smooth=(a:number,b:number,t:number)=>THREE.MathUtils.smoothstep(t,a,b);
 const profile=(t:number)=>{
   // Broader at the shoulders, tapering into a softly irregular long hem.
   const spread=.58+.76*smooth(0,.38,t)-.38*smooth(.66,1,t);
   const radius=width*.5*spread;
   const depth=.024+.013*Math.sin(Math.PI*t)-.015*smooth(.75,1,t);
   return {radius,depth};
 };
 for(let row=0;row<=rows;row++){
   const t=row/rows,{radius,depth}=profile(t);
   let posterior=Infinity;
   for(let j=Math.max(0,row-2);j<=Math.min(rows,row+2);j++)posterior=Math.min(posterior,back[j]);
   const target=Number.isFinite(posterior)?posterior-.009-depth:box.min.z-.018-depth;
   const anchor=box.min.z+.034;
   const blend=smooth(.025,.33,t);
   const centerZ=THREE.MathUtils.lerp(anchor,target,blend);
   for(let col=0;col<sides;col++){
     const a=2*Math.PI*col/sides;
     const side=Math.cos(a),face=Math.sin(a);
     const waves=.0035*Math.sin(t*12+a*3)*Math.sin(Math.PI*t);
     // Narrow ridges run from root to tip rather than across the hair.
     const ridges=.0022*Math.cos(a*18+t*1.7)*Math.sin(Math.PI*Math.min(.99,t+.09));
     const hem=.025*smooth(.73,1,t)*(.5+.5*Math.cos(a*5+.6));
     positions.push(mid.x+side*radius+waves,top-length*t+hem,
       centerZ+face*(depth+ridges)+.006*side*side*Math.sin(Math.PI*t));
   }
 }
 for(let row=0;row<rows;row++)for(let col=0;col<sides;col++){
   const a=row*sides+col,b=row*sides+(col+1)%sides,c=a+sides,d=b+sides;
   indices.push(a,b,c,b,d,c);
 }
 // Close both ends to avoid open surfaces during rotation and wireframe views.
 for(const row of [0,rows]){
   const base=row*sides,center=positions.length/3;
   let x=0,y=0,z=0;
   for(let col=0;col<sides;col++){const i=(base+col)*3;x+=positions[i];y+=positions[i+1];z+=positions[i+2];}
   positions.push(x/sides,y/sides,z/sides);
   for(let col=0;col<sides;col++){
     const a=base+col,b=base+(col+1)%sides;
     if(row===0)indices.push(center,b,a);else indices.push(center,a,b);
   }
 }
 const indexed=new THREE.BufferGeometry();
 indexed.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
 indexed.setIndex(indices);
 indexed.computeVertexNormals();
 const fall=indexed.toNonIndexed();indexed.dispose();
 fall.setAttribute("aHeat",new THREE.BufferAttribute(new Float32Array(fall.getAttribute("position").count).fill(.23),1));
 const result=mergeGeometries([scalp,fall],false);
 fall.dispose();
 if(!result)throw Error("No se pudo unir el cabello del atlas");
 result.computeBoundingSphere();
 scalp.dispose();
 return result;
}
