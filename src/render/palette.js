// Painted colour palette. Colours are sRGB hex; shaders light them in linear space.
import { Biome } from '../sim/biomes.js';

/** Base and variant colour per biome; terrain mottles between the two. */
export const BIOME_COLORS = {
  [Biome.WATER]: ['#c7b78a', '#b9a87d'],
  [Biome.BEACH]: ['#e6d49d', '#d8c189'],
  [Biome.GRASSLAND]: ['#93b04f', '#aebb5c'],
  [Biome.FOREST]: ['#4c7834', '#3c6431'],
  [Biome.HILLS]: ['#8d9a58', '#7c844d'],
  [Biome.MOUNTAIN]: ['#80776b', '#6d665e'],
  [Biome.DESERT]: ['#e3c47b', '#d6ae66'],
  [Biome.BADLANDS]: ['#c2703f', '#9f5236'],
  [Biome.TUNDRA]: ['#9da586', '#8a9278'],
  [Biome.SNOW]: ['#eef3f7', '#d9e4ee'],
  [Biome.SWAMP]: ['#5e6b3a', '#4a5634'],
  [Biome.VOLCANO]: ['#4b413c', '#38312e'],
};

/** Flat colours for the biome overlay and legend: clearer than the painted ones. */
export const BIOME_OVERLAY = {
  [Biome.WATER]: '#2f5f8a',
  [Biome.BEACH]: '#f0dc9a',
  [Biome.GRASSLAND]: '#9ccc4f',
  [Biome.FOREST]: '#2f7d32',
  [Biome.HILLS]: '#a3a35a',
  [Biome.MOUNTAIN]: '#8a7f73',
  [Biome.DESERT]: '#f2c65a',
  [Biome.BADLANDS]: '#d0703a',
  [Biome.TUNDRA]: '#a9b7a0',
  [Biome.SNOW]: '#ffffff',
  [Biome.SWAMP]: '#6a7a2e',
  [Biome.VOLCANO]: '#c0392b',
};

export const COLORS = {
  rock: '#7b7369',
  rockDark: '#5f5953',
  snow: '#f3f6f9',
  lava: '#ff6a1c',
  lavaHot: '#ffd36a',
  seabedDeep: '#2c4650',
  waterShallow: '#58c3c0',
  waterMid: '#2b7f9e',
  waterDeep: '#173f66',
  foam: '#f4fbff',
  skyZenith: '#3d6fb0',
  skyHorizon: '#d9e3df',
  skyGround: '#8c9a86',
  sun: '#fff1d6',
  hemiSky: '#bcd3ea',
  hemiGround: '#6b6a52',
};

/** Parse '#rrggbb' to [r, g, b] in 0..1 sRGB. */
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
