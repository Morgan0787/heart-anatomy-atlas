import * as THREE from 'three';

const tones = {
  'right-atrium': '#864546',
  'left-atrium': '#96504e',
  'ventricular-wall': '#8f3c42',
  'right-ventricle': '#785067',
  'left-ventricle': '#a95056',
  'ascending-aorta': '#a0524a',
  'aortic-arch': '#a0524a',
  'pulmonary-trunk': '#87636b',
  'superior-vena-cava': '#655266',
  'left-coronary': '#b66c56',
  'right-coronary': '#ac624f',
};

export function tissueMaterial(part) {
  const isValve = part.mode === 'valves';
  const material = new THREE.MeshPhysicalMaterial({
    color: tones[part.id] ?? '#b88a79',
    roughness: isValve ? .60 : .62,
    clearcoat: isValve ? .10 : .25,
    clearcoatRoughness: .46,
    side: THREE.DoubleSide,
  });
  material.name = 'Anatomical tissue';
  return material;
}

export function addTissueDetail(material, hasProximity) {
  material.customProgramCacheKey = () => hasProximity ? 'tissue-coronary-v3' : 'tissue-v3';
  const vertexInputs = hasProximity ? 'attribute float coronaryProximity; varying float coronaryWeight;' : '';
  const vertexAssignment = hasProximity ? 'coronaryWeight = coronaryProximity;' : '';
  const fragmentInput = hasProximity ? 'varying float coronaryWeight;' : '';
  const fatWeight = hasProximity ? 'smoothstep(.32,.83,coronaryWeight + (mottling-.5)*.22) * (.34 + broad*.36)' : '0.0';
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 tissuePosition;' + vertexInputs)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntissuePosition = position;' + vertexAssignment);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 tissuePosition;
${fragmentInput}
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
float strand = tp.x + .25*tp.y + .12*tp.y*tp.y;
float fibers = tissueNoise(vec3(strand*93.0,tp.y*16.0,tp.z*77.0)+broad*2.0);
float detailFade = 1.0-smoothstep(.004,.019,length(fwidth(tp)));
float fat = ${fatWeight};
diffuseColor.rgb *= .74 + broad*.32 + mottling*.22 + (fibers-.5)*.15*detailFade;
vec3 warmTissue = mix(vec3(.27,.116,.053), vec3(.49,.29,.13), mottling);
diffuseColor.rgb = mix(diffuseColor.rgb, warmTissue, fat);
diffuseColor.rgb += vec3(.024,.012,.008)*smoothstep(.54,.84,broad)*smoothstep(.27,.75,mottling);
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (broad-.5)*.19 + (grain-.5)*.10*detailFade + fat*.07,.34,.89);
`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
float tissueHeight = (mottling*.00068 + grain*.00025 + fibers*.00088 + mottling*fat*.001)*detailFade;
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


