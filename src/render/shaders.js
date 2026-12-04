// Uniforms and GLSL shared by the custom shaders (water, clouds): the sun, sky
// and haze, kept in step with the lights and fog of the lit materials.
import * as THREE from 'three';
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

  // Matches three's FogExp2, which the lit materials use.
  vec3 applyFog(vec3 c, vec3 worldPos) {
    float d = length(worldPos - uCamPos) * uFogDensity;
    float f = 1.0 - exp(-d * d);
    return mix(c, uFogColor, clamp(f, 0.0, 1.0));
  }
`;
