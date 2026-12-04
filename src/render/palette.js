// Natural colour palette. Colours are sRGB hex; shaders light them in linear space.
import { Biome } from '../sim/biomes.js';

/** Base and variant colour per biome; terrain mottles between the two. */
export const BIOME_COLORS = {
  [Biome.WATER]: ['#9c8c66', '#8d7f5d'],
  [Biome.BEACH]: ['#cbb68a', '#bca679'],
  [Biome.GRASSLAND]: ['#5b6d34', '#6b783f'],
  [Biome.FOREST]: ['#4a5c2c', '#3f4f27'],
  [Biome.HILLS]: ['#6b7442', '#5f673c'],
  [Biome.MOUNTAIN]: ['#78726a', '#666159'],
  [Biome.DESERT]: ['#cfae74', '#c19c62'],
  [Biome.BADLANDS]: ['#a8673f', '#8c5136'],
  [Biome.TUNDRA]: ['#87896e', '#787c63'],
  [Biome.SNOW]: ['#eef2f6', '#dde5ed'],
  [Biome.SWAMP]: ['#4f5730', '#434a2b'],
  [Biome.VOLCANO]: ['#3e3734', '#2f2a28'],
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
  rock: '#7d776f',
  rockDark: '#57534e',
  snow: '#f3f6f9',
  lava: '#ff6a1c',
  lavaHot: '#ffd36a',
  seabedDeep: '#1d2f36',
  waterShallow: '#3f8f86',
  waterMid: '#1d5f6e',
  waterDeep: '#0d2c3f',
  foam: '#e8eff2',
  skyZenith: '#4f7fb8',
  skyHorizon: '#c4d1dc',
  skyGround: '#7d8676',
  sun: '#fff4e2',
  hemiSky: '#b9cde2',
  hemiGround: '#5d5a48',
};

/** Parse '#rrggbb' to [r, g, b] in 0..1 sRGB. */
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
