import * as THREE from "three";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";

// Long, gathered athletic ponytail attached to the original scalp.
export function extendScalpHair(scalp:THREE.BufferGeometry,body:THREE.BufferGeometry){
 scalp.computeBoundingBox();
 const box=scalp.boundingBox!,mid=box.getCenter(new THREE.Vector3());
 const width=box.getSize(new THREE.Vector3()).x,top=box.max.y-.092,length=.39,rows=44;
 const bp=body.getAttribute("position"),back=new Float32Array(rows+1).fill(Infinity);
 for(let i=0;i<bp.count;i++){
   if(Math.abs(bp.getX(i)-mid.x)>width*.37)continue;
   const row=Math.round((top-bp.getY(i))/length*rows);
   if(row>=0&&row<=rows)back[row]=Math.min(back[row],bp.getZ(i));
 }
 const samples=Array.from(back,(v,i)=>{
   if(Number.isFinite(v))return v;
   for(let d=1;d<=rows;d++){
     if(i-d>=0&&Number.isFinite(back[i-d]))return back[i-d];
     if(i+d<=rows&&Number.isFinite(back[i+d]))return back[i+d];
   }
   return box.min.z;
 });
 const posterior=samples.map((_,i)=>{
   let v=0,n=0;
   for(let j=Math.max(0,i-4);j<=Math.min(rows,i+4);j++){v+=samples[j];n++;}
   return v/n;
 });
 const smooth=(a:number,b:number,t:number)=>THREE.MathUtils.smoothstep(t,a,b);
 const rootZ=box.min.z+.012;
 const radius=(t:number)=>width*(.108+.14*smooth(0,.24,t))*(1-.97*smooth(.53,1,t));
 const center=(t:number)=>{
   const f=t*rows,i=Math.min(rows-1,Math.floor(f)),r=radius(t);
   const zBack=THREE.MathUtils.lerp(posterior[i],posterior[i+1],f-i);
   const free=rootZ-.052*Math.sin(Math.min(1,t/.32)*Math.PI*.5);
   const fit=Math.min(free,zBack-r*.75-.015);
   return new THREE.Vector3(mid.x+.011*Math.sin(t*5)*Math.sin(Math.PI*t),top-length*t,
      THREE.MathUtils.lerp(rootZ,fit,smooth(0,.25,t)));
 };
 const pieces:THREE.BufferGeometry[]=[scalp];
 function lock(phase:number,main:boolean){
   const vertices:number[]=[],indices:number[]=[],sides=main?40:12;
   const end=main?1:.86+.13*(.5+.5*Math.sin(phase*3.7));
   for(let row=0;row<=rows;row++){
     const t=row/rows*end,c=center(t),r=radius(t);
     const tangent=center(Math.min(1,t+.002)).sub(center(Math.max(0,t-.002))).normalize();
     const across=new THREE.Vector3(1,0,0).addScaledVector(tangent,-tangent.x).normalize();
     const depth=new THREE.Vector3().crossVectors(across,tangent).negate().normalize();
     const offset=main?0:.78*r*smooth(0,.18,t),a0=phase+.21*Math.sin(t*7+phase);
     c.addScaledVector(across,offset*Math.cos(a0));c.addScaledVector(depth,offset*.66*Math.sin(a0));
     const size=main?r:Math.max(.0003,r*.25*(1-.97*smooth(.72,1,row/rows)));
     for(let col=0;col<sides;col++){
       const a=2*Math.PI*col/sides,ridge=main?1+.045*Math.cos(a*14+t*3):1;
       const p=c.clone().addScaledVector(across,Math.cos(a)*size*ridge)
         .addScaledVector(depth,Math.sin(a)*size*.67*ridge);
       vertices.push(p.x,p.y,p.z);
     }
   }
   for(let row=0;row<rows;row++)for(let col=0;col<sides;col++){
     const a=row*sides+col,b=row*sides+(col+1)%sides,c=a+sides,d=b+sides;
     indices.push(a,b,c,b,d,c);
   }
   for(const row of [0,rows]){
     const base=row*sides,idx=vertices.length/3;let x=0,y=0,z=0;
     for(let col=0;col<sides;col++){const i=(base+col)*3;x+=vertices[i];y+=vertices[i+1];z+=vertices[i+2];}
     vertices.push(x/sides,y/sides,z/sides);
     for(let col=0;col<sides;col++){
       const a=base+col,b=base+(col+1)%sides;
       if(row===0)indices.push(idx,b,a);else indices.push(idx,a,b);
     }
   }
   const indexed=new THREE.BufferGeometry();
   indexed.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
   indexed.setIndex(indices);indexed.computeVertexNormals();
   const geometry=indexed.toNonIndexed();indexed.dispose();
   geometry.setAttribute("aHeat",new THREE.BufferAttribute(new Float32Array(geometry.getAttribute("position").count).fill(.23),1));
   pieces.push(geometry);
 }
 lock(0,true);
 for(let i=0;i<12;i++)lock(i*Math.PI*2/12,false);
 const result=mergeGeometries(pieces,false);
 pieces.slice(1).forEach(p=>p.dispose());
 if(!result)throw Error("No se pudo unir el cabello del atlas");
 result.computeBoundingBox();result.computeBoundingSphere();scalp.dispose();
 return result;
}
