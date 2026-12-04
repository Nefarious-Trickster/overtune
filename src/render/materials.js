// Physically based materials built on three.js's MeshStandardMaterial, so they
// get real sun shadows, sky reflections, fog and instancing for free. Each
// patch can add wind sway, a little colour variation across the land, and
// per-material shader changes (see the extra option).
import * as THREE from 'three';
import { sharedUniforms } from './shaders.js';

/** Brush noise helpers injected into fragment shaders. */
const NOISE = /* glsl */ `
  float gHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float gNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x),
               mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float gFbm(vec2 p) {
    return gNoise(p) * 0.55 + gNoise(p * 2.03 + 17.1) * 0.3 + gNoise(p * 4.1 + 3.7) * 0.15;
  }
`;

const WIND = /* glsl */ `
  #ifdef USE_INSTANCING
    vec3 gOrigin = vec3(instanceMatrix[3]);
  #else
    vec3 gOrigin = vec3(modelMatrix[3]);
  #endif
  float gSway = sin(uTime * 1.35 + gOrigin.x * 0.37 + gOrigin.z * 0.23)
              + 0.35 * sin(uTime * 3.1 + gOrigin.z * 0.9 + position.y * 0.6);
  float gBend = max(0.0, position.y - uWindBase) * uWind;
  transformed.x += gSway * gBend;
  transformed.z += gSway * gBend * 0.55;
`;

function patch(material, opts = {}) {
  const { wind = 0, windBase = 0.3, brushScale = 0.6, grain = 0, extra = null } = opts;
  material.userData.patch = opts;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uWind = { value: wind };
    shader.uniforms.uWindBase = { value: windBase };
    material.userData.shader = shader;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform float uWindBase;
        varying vec3 vGWorld;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${wind > 0 ? WIND : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        {
          vec4 gw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            gw = instanceMatrix * gw;
          #endif
          vGWorld = (modelMatrix * gw).xyz;
        }`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        varying vec3 vGWorld;
        ${NOISE}`)
      .replace('#include <color_fragment>', grain <= 0 ? '#include <color_fragment>' : `#include <color_fragment>
        float gBrush = gFbm(vGWorld.xz * ${brushScale.toFixed(3)} + vGWorld.y * 0.15);
        float gGrain = gNoise(vGWorld.xz * 2.1 + vGWorld.y * 1.3) - 0.5;
        diffuseColor.rgb *= 1.0 + gGrain * ${grain.toFixed(3)} + (gBrush - 0.5) * ${(grain * 1.4).toFixed(3)};`);

    if (extra) extra(shader);
  };
  material.customProgramCacheKey = () => `genesis:${wind}:${brushScale}:${grain}:${opts.key ?? ''}`;
  return material;
}

/** A lit, physically based material: rough and non-metallic unless told otherwise. */
export function litMaterial(params = {}, opts = {}) {
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...params }), opts);
}

/**
 * Depth material for shadows that matches a patched material's wind and
 * alpha-tested cut-outs, so swaying leaves cast leaf-shaped shadows.
 */
export function depthMaterialFor(material) {
  const opts = material.userData.patch ?? {};
  const depth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: material.map ?? null,
    alphaTest: material.alphaTest || 0,
    side: material.side,
  });
  if (opts.wind) {
    depth.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = sharedUniforms.uTime;
      shader.uniforms.uWind = { value: opts.wind };
      shader.uniforms.uWindBase = { value: opts.windBase ?? 0.3 };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime; uniform float uWind; uniform float uWindBase;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${WIND}`);
    };
    depth.customProgramCacheKey = () => `genesis-depth:${opts.wind}`;
  }
  return depth;
}

/** Apply a uniform update to a patched material once its shader exists. */
export function setPatchedUniform(material, name, value) {
  const s = material.userData.shader;
  if (s?.uniforms[name]) s.uniforms[name].value = value;
}
