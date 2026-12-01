import * as THREE from "three";
import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {haloAt,type HaloProfile} from "./atlasHaloProfile";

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
        vec3 tint=uTint;
        float alpha=.22+.24*rim;
        float light=.70+.45*facing+.50*rim;
        if(uKind<.5){
          alpha=.065+.34*rim+.12*sweep;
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

// A complete circular ring, in the same coordinate system as the atlas.
// The far side is dimmer so it visually passes behind the translucent body.
export function AtlasScanRing({profile}:{profile:HaloProfile}){
  const ring=useRef<THREE.Group>(null);
  useFrame(({clock})=>{
    if(!ring.current)return;
    const y=scanHeight(clock.elapsedTime);
    const {x,z,radius}=haloAt(profile,y);
    ring.current.position.set(x,y,z);
    ring.current.scale.setScalar(radius);
  });
  return <group ref={ring} position={[0,0,0]} scale={.25}>
    <mesh rotation-x={Math.PI/2} renderOrder={12}>
      <torusGeometry args={[1,.012,12,128]}/>
      <shaderMaterial transparent depthWrite={false} toneMapped={false}
        vertexShader={`
          varying float vNear;
          void main(){
            vec3 center=(modelMatrix*vec4(0.,0.,0.,1.)).xyz;
            vec3 point=(modelMatrix*vec4(position,1.)).xyz;
            vec3 radial=point-center;
            vec3 view=cameraPosition-center;
            vNear=dot(normalize(vec3(radial.x,0.,radial.z)),normalize(vec3(view.x,0.,view.z)+vec3(0.,0.,.00001)));
            gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
          }
        `}
        fragmentShader={`
          varying float vNear;
          void main(){
            float front=smoothstep(-.45,.35,vNear);
            gl_FragColor=vec4(vec3(.38,1.5,1.9)*mix(.56,1.,front),mix(.26,.86,front));
          }
        `} />
    </mesh>
  </group>;
}
