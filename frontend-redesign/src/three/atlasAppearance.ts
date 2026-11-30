// Illustrative morphology of the shared atlas, not a patient-specific reconstruction.
export type SurfacePart = "body" | "hair" | "sclera" | "iris" | "cornea" | "lashes";
export function surfacePart(name:string):SurfacePart {
 const n=name.toLowerCase().replace(/[\s_.-]/g,"");
 if(/^hairsofhead\d*$/.test(n))return "hair";
 if(/^sclera[rl]?\d*$/.test(n))return "sclera";
 if(/^iris[rl]?\d*$/.test(n))return "iris";
 if(/^cornea[rl]?\d*$/.test(n))return "cornea";
 if(/^(hairsofeyebrow|eyelashes)[rl]?\d*$/.test(n))return "lashes";
 return "body";
}
const g=(v:number,c:number,s:number)=>Math.exp(-(((v-c)/s)**2));
const smooth=(a:number,b:number,v:number)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t);};
// Coordinates use the atlas's normalized 1.75 m reference, +Z anterior.
export function femalePoint(x:number,y:number,z:number,surface:boolean):[number,number,number] {
 const a=Math.abs(x);
 const shoulders=g(y,1.39,.14);
 const waist=g(y,1.10,.12)*(1-smooth(.19,.27,a));
 const hips=g(y,.88,.16)*(1-smooth(.19,.30,a));
 const thigh=g(y,.68,.16)*(1-smooth(.19,.29,a));
 const sx=1-.115*shoulders-.10*waist+.12*hips+.045*thigh;
 const sz=1-.065*waist+.055*hips;
 // Soft-tissue contour is applied only to the external skin, not internal organs.
 const bust=surface ? .043*g(y,1.30,.077)*g(a,.086,.061)*smooth(.015,.075,z):0;
 const glute=surface ? .023*g(y,.87,.105)*g(a,.095,.095)*smooth(.03,.10,-z):0;
 return [x*sx,y,z*sz+bust-glute];
}
export function eyeRadius(x:number,y:number,cx:number,cy:number,rx:number,ry:number){
 return Math.hypot((x-cx)/Math.max(rx,1e-6),(y-cy)/Math.max(ry,1e-6));
}
