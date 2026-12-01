import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Sex } from "./assets";
import * as M from "./materials";
import {femalePoint,surfacePart,eyeRadius,type SurfacePart} from "./atlasAppearance";
import {extendScalpHair} from "./atlasHair";
import {AtlasScanRing,hologramSurface,scanHeight} from "./AtlasHologram";

export type Mode = "skin" | "muscle" | "skeleton" | "xray" | "thermal" | "holo" | "organs" | "arteries" | "veins" | "nerves" | "all";
export const ReadyContext = createContext<(() => void) | null>(null);
export const TONES: Record<string, string> = { claro:"#e2b79c", medio:"#c68a64", trigueño:"#a96f4c", oscuro:"#6f4630" };
export interface BodyModelProps {
  sex: Sex; fat?:number; mus?:number; mode?:Mode; tone?:string; garments?:boolean;
  heightCm?:number; weightKg?:number; ageYears?:number;
  position?:[number,number,number]; rotationY?:number; highlight?:boolean;
}

const COLORS = {skeleton:"#e8dfc9",muscles:"#c94f45",organs:"#d9725f",arteries:"#ef4444",veins:"#3b82f6",nerves:"#f5c542",skin:"#eab391"} as const;
type Layer = keyof typeof COLORS;
const LAYERS = Object.keys(COLORS) as Layer[];
const VIEWS:Record<Mode,Layer[]> = {
 skin:["skin"], muscle:["muscles"], skeleton:["skeleton"], xray:["skeleton","organs","arteries","veins","skin"],
 thermal:["skin"], holo:["skeleton","organs","skin"], organs:["organs"], arteries:["arteries"], veins:["veins"], nerves:["nerves"], all:LAYERS,
};
const url=(layer:Layer)=>import.meta.env.BASE_URL+"models/zanatomy/"+layer+".glb";
const draco=import.meta.env.BASE_URL+"draco/";

// Flatten the original exported meshes in world coordinates, using one shared
// anatomical reference for every layer. Merge only for preview performance.
function geometryFor(root:THREE.Object3D, transform:THREE.Matrix4, layer:Layer, sex:Sex, part:SurfacePart="body"){
  const pieces:THREE.BufferGeometry[]=[];
  root.updateMatrixWorld(true);
  root.traverse(object=>{
    if(!(object instanceof THREE.Mesh)||!object.geometry?.getAttribute("position"))return;
    if(layer==="skin"&&surfacePart(object.name)!==part)return;
    let g=object.geometry.clone();
    if(g.index){const unindexed=g.toNonIndexed();g.dispose();g=unindexed;}
    for(const key of Object.keys(g.attributes))if(key!=="position"&&key!=="normal")g.deleteAttribute(key);
    if(!g.getAttribute("normal"))g.computeVertexNormals();
    g.clearGroups();
    g.applyMatrix4(transform.clone().multiply(object.matrixWorld));
    if(sex==="female"){
      const p=g.getAttribute("position");
      // Transform normals with the inverse transpose of the local deformation
      // Jacobian, preserving the source normals at anatomical region seams.
      const n=g.getAttribute("normal"), eps=.0001;
      const j=new THREE.Matrix3(), nm=new THREE.Matrix3(), v=new THREE.Vector3();
      const deform=(x:number,y:number,z:number)=>femalePoint(x,y,z,layer==="skin"&&part==="body");
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i),a=deform(x,y,z);
        const dx=deform(x+eps,y,z),dy=deform(x,y+eps,z),dz=deform(x,y,z+eps);
        j.set((dx[0]-a[0])/eps,(dy[0]-a[0])/eps,(dz[0]-a[0])/eps,
              (dx[1]-a[1])/eps,(dy[1]-a[1])/eps,(dz[1]-a[1])/eps,
              (dx[2]-a[2])/eps,(dy[2]-a[2])/eps,(dz[2]-a[2])/eps);
        nm.copy(j).invert().transpose();
        v.set(n.getX(i),n.getY(i),n.getZ(i)).applyMatrix3(nm).normalize();
        n.setXYZ(i,v.x,v.y,v.z);p.setXYZ(i,...a);
      }
    }
    if(part==="iris"||part==="cornea"){
      g.computeBoundingBox();const b=g.boundingBox!,center=b.getCenter(new THREE.Vector3()),size=b.getSize(new THREE.Vector3());
      const p=g.getAttribute("position"), rgba=new Float32Array(p.count*4);
      const brown=new THREE.Color("#493020"), dark=new THREE.Color("#120d0b"), pupil=new THREE.Color("#030304"), col=new THREE.Color();
      for(let i=0;i<p.count;i++){
        const r=eyeRadius(p.getX(i),p.getY(i),center.x,center.y,size.x/2,size.y/2);
        if(part==="iris"){
          const striation=.5+.5*Math.sin(Math.atan2(p.getY(i)-center.y,p.getX(i)-center.x)*37);
          col.copy(brown).lerp(dark,THREE.MathUtils.clamp(.2+.35*striation+.5*THREE.MathUtils.smoothstep(r,.78,1),0,1));
          col.lerp(pupil,1-THREE.MathUtils.smoothstep(r,.31,.43));
        }else col.copy(pupil);
        rgba.set([col.r,col.g,col.b,part==="cornea"?.045+.955*(1-THREE.MathUtils.smoothstep(r,.29,.39)):1],i*4);
      }
      g.setAttribute("color",new THREE.BufferAttribute(rgba,4));
    }
    pieces.push(g);
  });
  const merged=mergeGeometries(pieces,false);
  pieces.forEach(g=>g.dispose());
  if(!merged)throw new Error("Capa anatómica vacía: "+layer);
  if(layer==="skin"){
    const p=merged.getAttribute("position"), heat=new Float32Array(p.count);
    for(let i=0;i<p.count;i++)heat[i]=THREE.MathUtils.clamp(.23+.65*Math.exp(-((p.getY(i)-1.24)**2/.19+p.getX(i)**2/.07)),0,1);
    merged.setAttribute("aHeat",new THREE.BufferAttribute(heat,1));
  }
  return merged;
}

export function BodyModel({sex,fat=0,mus=0,mode="holo",tone="medio",garments=true,heightCm=175,weightKg,ageYears=30,position=[0,0,0],rotationY=0}:BodyModelProps){
  const holographic=mode==="holo";
  const wanted=VIEWS[mode];
  const keys=useMemo(()=>Array.from(new Set<Layer>(["skin","skeleton",...VIEWS[mode]])),[mode]);
  const gltfs=useGLTF(keys.map(url),draco);
  const ready=useContext(ReadyContext);
  const group=useRef<THREE.Group>(null);
  const parts=useMemo(()=>{
    const roots=new Map(keys.map((key,i)=>[key,gltfs[i].scene]));
    const skin=roots.get("skin")!;
    const box=new THREE.Box3().setFromObject(skin);
    const height=box.getSize(new THREE.Vector3()).y;
    if(!(height>0))throw Error("Atlas sin dimensiones válidas");
    const center=box.getCenter(new THREE.Vector3());
    const s=1.75/height;
    const transform=new THREE.Matrix4().makeScale(s,s,s).multiply(new THREE.Matrix4().makeTranslation(-center.x,-box.min.y,-center.z));
    const layers=keys.map(layer=>({layer,geometry:geometryFor(roots.get(layer)!,transform,layer,sex)}));
    const details=(["hair","sclera","iris","cornea","lashes"] as const).map(part=>{
      const geometry=geometryFor(skin,transform,"skin",sex,part);
      return {part,geometry:part==="hair"&&sex==="female"?extendScalpHair(geometry,layers.find(p=>p.layer==="skin")!.geometry):geometry};
    });
    return {layers,details};
  },[gltfs,keys,sex]);
  const scanMaterials=useMemo(()=>holographic?{shell:hologramSurface("shell"),bone:hologramSurface("bone"),organ:hologramSurface("organ"),wire:new THREE.MeshBasicMaterial({color:"#48dfff",wireframe:true,transparent:true,opacity:.075,depthWrite:false,side:THREE.FrontSide,toneMapped:false})}:null,[holographic]);
  useEffect(()=>()=>{if(scanMaterials)Object.values(scanMaterials).forEach(m=>m.dispose());},[scanMaterials]);
  const materials=useMemo(()=>{
    const standard=Object.fromEntries(LAYERS.map(layer=>[layer,new THREE.MeshStandardMaterial({color:layer==="skin"?(TONES[tone]||tone):COLORS[layer],roughness:layer==="skin"?.78:layer==="skeleton"?.8:.5,metalness:.02,emissive:new THREE.Color(COLORS[layer]).multiplyScalar(.06),emissiveIntensity:.35})])) as Record<Layer,THREE.MeshStandardMaterial>;
    standard.skin.dispose();
    standard.skin = M.silhouetteLight(M.ageSkinMaterial(TONES[tone] || tone, ageYears));
    return {standard,details:{hair:M.silhouetteLight(sex==="female"?M.atlasPonytailMaterial():new THREE.MeshStandardMaterial({color:"#101010",roughness:.65,metalness:0})),sclera:new THREE.MeshStandardMaterial({color:"#f0e8e3",roughness:.32,metalness:0}),iris:new THREE.MeshStandardMaterial({color:"#ffffff",vertexColors:true,roughness:.48,metalness:0}),cornea:new THREE.MeshPhysicalMaterial({color:"#ffffff",vertexColors:true,transparent:true,depthWrite:false,roughness:.12,clearcoat:1,clearcoatRoughness:.1,metalness:0}),lashes:new THREE.MeshStandardMaterial({color:"#171412",roughness:.8,metalness:0})},thermal:M.thermalMaterial(),holo:new THREE.MeshBasicMaterial({color:"#63e4ff",wireframe:true,transparent:true,opacity:.72,depthWrite:false,side:THREE.DoubleSide}),xray:new THREE.MeshBasicMaterial({color:"#63e4ff",wireframe:true,transparent:true,opacity:.23,depthWrite:false,side:THREE.DoubleSide}),bottom:M.silhouetteLight(M.garmentMaterial(sex==="male"?"shorts":"bikini",1,"#12161d")),bra:M.silhouetteLight(M.sportsTopMaterial())};
  },[tone,sex,ageYears]);
  useEffect(()=>{ready?.();},[ready,parts]);
  useEffect(()=>()=>{parts.layers.forEach(p=>p.geometry.dispose());parts.details.forEach(p=>p.geometry.dispose());},[parts]);
  useEffect(()=>()=>{Object.values(materials.standard).forEach(m=>m.dispose());Object.values(materials.details).forEach(m=>m.dispose());materials.thermal.dispose();materials.holo.dispose();materials.xray.dispose();materials.bottom.dispose();materials.bra.dispose();},[materials]);
  useFrame((state,dt)=>{
    materials.thermal.uniforms.uTime.value=state.clock.elapsedTime;
    if(scanMaterials){const y=scanHeight(state.clock.elapsedTime);scanMaterials.shell.uniforms.uScan.value=y;scanMaterials.bone.uniforms.uScan.value=y;scanMaterials.organ.uniforms.uScan.value=y;}
    if(group.current){
      const height = THREE.MathUtils.clamp(heightCm,100,230);
      const stature = height / 175;
      const bmi = weightKg !== undefined && weightKg > 0 ? weightKg / (height/100)**2 : 23;
      const radial = THREE.MathUtils.clamp(Math.sqrt(bmi/23) * (1+fat*.004+mus*.002), .65, 1.65);
      const k = 1-Math.exp(-dt*4.5);
      group.current.scale.x = THREE.MathUtils.lerp(group.current.scale.x, stature*radial, k);
      group.current.scale.y = THREE.MathUtils.lerp(group.current.scale.y, stature, k);
      group.current.scale.z = THREE.MathUtils.lerp(group.current.scale.z, stature*radial, k);
    }
  });
  return <group position={position} rotation={[0,rotationY,0]}>
    <group ref={group}>
      {parts.layers.filter(p=>wanted.includes(p.layer)).map(({layer,geometry})=>{
        if(scanMaterials){
          const shell=layer==="skin",material=shell?scanMaterials.shell:layer==="organs"?scanMaterials.organ:scanMaterials.bone;
          return <group key={layer}>
            <mesh geometry={geometry} material={material} renderOrder={shell?5:layer==="organs"?2:1}/>
            {shell&&<><mesh geometry={geometry} material={scanMaterials.wire} renderOrder={6}/>{parts.details.filter(p=>p.part==="hair").map(({part,geometry})=><mesh key={part} geometry={geometry} material={scanMaterials.shell} renderOrder={5}/>)}</>}
          </group>;
        }
        const wire=layer==="skin"&&(mode==="holo"||mode==="xray"||mode==="all");
        const material=layer==="skin"?(mode==="holo"?materials.holo:wire?materials.xray:mode==="thermal"?materials.thermal:materials.standard.skin):materials.standard[layer];
        return <group key={layer}>
          <mesh geometry={geometry} material={material} castShadow={!wire} receiveShadow={!wire} renderOrder={wire?8:0}/>
          {layer==="skin"&&parts.details.map(({part,geometry})=><mesh key={part} geometry={geometry} material={wire?material:materials.details[part]} castShadow={!wire&&part!=="cornea"} receiveShadow={!wire} renderOrder={wire?8:part==="cornea"?2:0}/>)}
          {layer==="skin"&&mode==="skin"&&garments&&<><mesh geometry={geometry} material={materials.bottom} castShadow receiveShadow/>{sex==="female"&&<mesh geometry={geometry} material={materials.bra} receiveShadow/>}</>}
        </group>;
      })}
      {(holographic||mode==="thermal")&&<AtlasScanRing/>}
    </group>
  </group>;
}
