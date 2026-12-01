import * as THREE from "three";
import { useRef } from "react";
import { useFrame } from "@react-three/fiber";

// Atlas-local coordinates keep the scan aligned with the scaled anatomy.
export function scanHeight(seconds:number){
  return 1.75*((seconds/4.8)%1);
}

export function hologramSurface(kind:"shell"|"bone"|"organ"){
  const tint=kind==="organ"?"#ff82c1":kind==="bone"?"#8deaff":"#29dfff";
  return new THREE.ShaderMaterial({
    uniforms:{uScan:{value:0},uTint:{value:new THREE.Color(tint)},uKind:{value:kind==="shell"?0:kind==="bone"?1:2}},
    transparent:true,depthWrite:false,depthTest:true,
    side:THREE.FrontSide,blending:THREE.NormalBlending,toneMapped:false,
    vertexShader:`
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vP;
      void main(){
        vP=position;
        vN=normalize(normalMatrix*normal);
        vec4 mv=modelViewMatrix*vec4(position,1.0);
        vV=-mv.xyz;
        gl_Position=projectionMatrix*mv;
      }
    `,
    fragmentShader:`
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vP;
      uniform float uScan;
      uniform vec3 uTint;
      uniform float uKind;
      void main(){
        float facing=clamp(dot(normalize(vN),normalize(vV)),0.0,1.0);
        float rim=pow(1.0-facing,2.3);
        float sweep=exp(-pow((vP.y-uScan)*34.0,2.0));
        float stripe=smoothstep(.84,.99,sin(vP.y*290.0)*.5+.5);
        vec3 tint=uTint;
        float alpha=.22+.24*rim;
        float light=.70+.45*facing+.50*rim;
        if(uKind<.5){
          alpha=.055+.36*rim+.055*stripe+.16*sweep;
          light=.8+1.45*rim+.75*sweep;
        }else if(uKind>1.5){
          alpha=.25+.24*rim;
          light=.7+.35*facing+.45*rim;
        }
        gl_FragColor=vec4(tint*light+vec3(.35,.65,.8)*sweep*.45,clamp(alpha,0.0,.72));
      }
    `
  });
}

// Thin ring plus a softer outer ring, both following the same scan phase.
export function AtlasScanRing(){
  const ring=useRef<THREE.Group>(null);
  useFrame(({clock})=>{
    if(!ring.current)return;
    const t=scanHeight(clock.elapsedTime);
    ring.current.position.y=t;
    const width=.18+.17*Math.exp(-Math.pow((t-1.35)/.28,2))+.11*Math.exp(-Math.pow((t-.89)/.27,2));
    ring.current.scale.set(width,1,width*.85);
  });
  return <group ref={ring}>
    <mesh rotation-x={Math.PI/2} renderOrder={12}>
      <torusGeometry args={[1,.012,8,96]}/>
      <meshBasicMaterial color={new THREE.Color(1.1,2.5,3.2)} toneMapped={false} transparent opacity={.88} depthWrite={false}/>
    </mesh>
    <mesh rotation-x={Math.PI/2} renderOrder={12}>
      <torusGeometry args={[1.055,.019,8,96]}/>
      <meshBasicMaterial color="#36ddff" toneMapped={false} transparent opacity={.22} depthWrite={false}/>
    </mesh>
  </group>;
}
