// Conservative horizontal bounds of the actual transformed atlas triangles.
// The two adjacent bins both cover the interpolated height, so interpolating
// their bounds cannot shrink the halo through a triangle.
type Positions={count:number;getX(i:number):number;getY(i:number):number;getZ(i:number):number};
type Bounds={minX:number;maxX:number;minZ:number;maxZ:number};
export type HaloProfile={height:number;steps:number;bounds:Bounds[]};
const empty=():Bounds=>({minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity});
export function buildHaloProfile(surfaces:Positions[],height=1.75,steps=96):HaloProfile{
  const bounds=Array.from({length:steps+1},empty);
  const full=empty();
  const expand=(b:Bounds,x0:number,x1:number,z0:number,z1:number)=>{
    b.minX=Math.min(b.minX,x0);b.maxX=Math.max(b.maxX,x1);
    b.minZ=Math.min(b.minZ,z0);b.maxZ=Math.max(b.maxZ,z1);
  };
  for(const p of surfaces){
    for(let i=0;i+2<p.count;i+=3){
      const x0=Math.min(p.getX(i),p.getX(i+1),p.getX(i+2));
      const x1=Math.max(p.getX(i),p.getX(i+1),p.getX(i+2));
      const z0=Math.min(p.getZ(i),p.getZ(i+1),p.getZ(i+2));
      const z1=Math.max(p.getZ(i),p.getZ(i+1),p.getZ(i+2));
      const y0=Math.min(p.getY(i),p.getY(i+1),p.getY(i+2));
      const y1=Math.max(p.getY(i),p.getY(i+1),p.getY(i+2));
      if(![x0,x1,z0,z1,y0,y1].every(Number.isFinite))continue;
      expand(full,x0,x1,z0,z1);
      const from=Math.max(0,Math.floor(y0/height*steps)-1);
      const to=Math.min(steps,Math.ceil(y1/height*steps)+1);
      for(let j=from;j<=to;j++)expand(bounds[j],x0,x1,z0,z1);
    }
  }
  if(!Number.isFinite(full.minX))throw Error("Atlas sin superficie para el halo");
  return {height,steps,bounds:bounds.map(b=>Number.isFinite(b.minX)?b:{...full})};
}
export function haloAt(profile:HaloProfile,y:number,clearance=.045){
  const t=Math.min(profile.steps,Math.max(0,y/profile.height*profile.steps));
  const i=Math.floor(t),a=profile.bounds[i],b=profile.bounds[Math.min(i+1,profile.steps)],w=t-i;
  const mix=(x:number,z:number)=>x+(z-x)*w;
  const minX=mix(a.minX,b.minX),maxX=mix(a.maxX,b.maxX);
  const minZ=mix(a.minZ,b.minZ),maxZ=mix(a.maxZ,b.maxZ);
  return {x:(minX+maxX)/2,z:(minZ+maxZ)/2,radius:Math.max(.11,Math.hypot(maxX-minX,maxZ-minZ)/2+clearance)};
}
