import * as THREE from 'three';

const tones = {
  'right-atrium': '#85484a',
  'left-atrium': '#93544f',
  'ventricular-wall': '#953d41',
  'right-ventricle': '#785067',
  'left-ventricle': '#a95056',
  'ascending-aorta': '#a45950',
  'aortic-arch': '#a45950',
  'pulmonary-trunk': '#86646e',
  'superior-vena-cava': '#59516c',
  'left-coronary': '#c18066',
  'right-coronary': '#b97661',
};

export function tissueMaterial(part) {
  const isValve = part.mode === 'valves';
  const material = new THREE.MeshPhysicalMaterial({
    color: tones[part.id] ?? '#b88a79',
    roughness: isValve ? .56 : .67,
    clearcoat: isValve ? .1 : .19,
    clearcoatRoughness: .53,
    side: THREE.DoubleSide,
  });
  material.name = 'Anatomical tissue';
  return material;
}

export function addTissueDetail(material) {
  material.customProgramCacheKey = () => 'tissue-v2';
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 tissuePosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntissuePosition = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 tissuePosition;
vec4 tissueHash(vec4 p) {
  p = fract(p * .1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
float tissueNoise(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  f = f*f*(3.0-2.0*f);
  float n = dot(cell,vec3(1.0,57.0,113.0));
  vec4 a = tissueHash(n+vec4(0.0,1.0,57.0,58.0));
  vec4 b = tissueHash(n+vec4(113.0,114.0,170.0,171.0));
  return mix(mix(mix(a.x,a.y,f.x),mix(a.z,a.w,f.x),f.y),
             mix(mix(b.x,b.y,f.x),mix(b.z,b.w,f.x),f.y),f.z);
}
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 tp = tissuePosition;
float broad = tissueNoise(tp*9.0);
float mottling = tissueNoise(tp*29.0);
float grain = tissueNoise(tp*102.0);
float fibers = tissueNoise(vec3(tp.x*93.0,tp.y*19.0,tp.z*71.0)+broad*2.0);
float detailFade = 1.0-smoothstep(.004,.019,length(fwidth(tp)));
diffuseColor.rgb *= .79 + broad*.27 + mottling*.17 + (fibers-.5)*.13*detailFade;
diffuseColor.rgb += vec3(.024,.012,.008)*smoothstep(.54,.84,broad)*smoothstep(.27,.75,mottling);
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (broad-.5)*.22 + (grain-.5)*.12*detailFade,.32,.89);
`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
float tissueHeight = (mottling*.0007 + grain*.00033 + fibers*.0008)*detailFade;
vec3 surfaceX = dFdx(-vViewPosition);
vec3 surfaceY = dFdy(-vViewPosition);
vec3 slopeX = cross(surfaceY, normal);
vec3 slopeY = cross(normal, surfaceX);
float determinant = dot(surfaceX,slopeX);
vec3 surfaceGradient = sign(determinant)*(dFdx(tissueHeight)*slopeX+dFdy(tissueHeight)*slopeY);
normal = normalize(max(abs(determinant),.00000001)*normal-surfaceGradient);
`);
  };
}
