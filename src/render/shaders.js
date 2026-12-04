// Shared toon lighting for every material, so terrain, plants and clouds all
// read as one painted picture. Lighting is banded with soft, noisy band edges.
import * as THREE from '../../vendor/three.module.min.js';
import { COLORS } from './palette.js';

const col = (hex) => new THREE.Color(hex);

/** One uniforms object shared by reference between all materials. */
export const sharedUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.45, 0.72, -0.35).normalize() },
  uSunColor: { value: col(COLORS.sun).multiplyScalar(1.05) },
  uHemiSky: { value: col(COLORS.hemiSky) },
  uHemiGround: { value: col(COLORS.hemiGround) },
  uFogColor: { value: col(COLORS.skyHorizon) },
  uFogDensity: { value: 0.0025 },
  uCamPos: { value: new THREE.Vector3() },
};

export const GLSL_COMMON = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
               mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm3(vec2 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.03 + 17.1) * 0.3 + vnoise(p * 4.1 + 3.7) * 0.15;
  }
`;

export const GLSL_LIGHT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uCamPos;

  // Banded toon light. brush (0..1) wobbles the band edges like paint strokes.
  vec3 toonLight(vec3 albedo, vec3 n, float brush) {
    float ndl = dot(n, uSunDir);
    float wob = (brush - 0.5) * 0.16;
    float lit = smoothstep(-0.02 + wob, 0.1 + wob, ndl) * 0.62
              + smoothstep(0.42 + wob, 0.52 + wob, ndl) * 0.28
              + smoothstep(0.8 + wob, 0.86 + wob, ndl) * 0.1;
    vec3 hemi = mix(uHemiGround, uHemiSky, n.y * 0.5 + 0.5);
    // Shadow side leans cool and blue, as a painter would mix it.
    vec3 shade = albedo * hemi * 0.52;
    vec3 light = albedo * uSunColor * (0.42 + lit * 0.78);
    return mix(shade + albedo * vec3(0.03, 0.04, 0.09), light, lit * 0.85 + 0.15);
  }

  vec3 applyFog(vec3 c, vec3 worldPos) {
    float d = length(worldPos - uCamPos);
    float f = 1.0 - exp(-pow(d * uFogDensity, 1.6));
    // Low ground sits in a little more haze.
    f = clamp(f + (1.0 - smoothstep(-2.0, 30.0, worldPos.y)) * f * 0.25, 0.0, 1.0);
    return mix(c, uFogColor, f);
  }
`;
