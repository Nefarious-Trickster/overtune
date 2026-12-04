// Debug and inspect overlays painted over the terrain as a map-sized texture.
// Later phases add population, wealth, religion, food and war here.
import * as THREE from '../../vendor/three.module.min.js';
import { BIOMES, METRES_PER_UNIT, tempToCelsius } from '../sim/biomes.js';
import { BIOME_OVERLAY, hexToRgb } from './palette.js';

const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function ramp(stops, t) {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      return lerp3(c0, c1, (t - t0) / (t1 - t0));
    }
  }
  return stops[stops.length - 1][1];
}

const rgb = (hex) => hexToRgb(hex);

const TEMP = [[0, rgb('#3b4cc0')], [0.3, rgb('#8db0fe')], [0.5, rgb('#f2f0e6')], [0.72, rgb('#f4a582')], [1, rgb('#b40426')]];
const MOIST = [[0, rgb('#a6611a')], [0.35, rgb('#dfc27d')], [0.55, rgb('#f5f5f5')], [0.75, rgb('#80cdc1')], [1, rgb('#018571')]];
const ELEV = [[0, rgb('#1f6f5c')], [0.18, rgb('#7fb069')], [0.38, rgb('#e6d690')], [0.6, rgb('#c48a4a')], [0.82, rgb('#8a6e5a')], [1, rgb('#ffffff')]];
const DEPTH = [[0, rgb('#8fd3e8')], [1, rgb('#163a63')]];

export const OVERLAYS = [
  {
    key: 'biome', name: 'Biomes', hotkey: 'B',
    legend: () => BIOMES.map((b) => ({ color: BIOME_OVERLAY[b.id], label: b.name })),
  },
  {
    key: 'elevation', name: 'Elevation', hotkey: 'L',
    legend: () => [
      { color: '#163a63', label: 'Deep sea' },
      { color: '#7fb069', label: 'Lowland' },
      { color: '#c48a4a', label: 'Highland' },
      { color: '#ffffff', label: `Peaks (${60 * METRES_PER_UNIT} m+)` },
    ],
  },
  {
    key: 'temperature', name: 'Temperature', hotkey: 'T',
    legend: () => [
      { color: '#3b4cc0', label: `${tempToCelsius(0)}°C` },
      { color: '#f2f0e6', label: `${tempToCelsius(0.5)}°C` },
      { color: '#b40426', label: `${tempToCelsius(1)}°C` },
    ],
  },
  {
    key: 'moisture', name: 'Moisture', hotkey: 'M',
    legend: () => [
      { color: '#a6611a', label: 'Arid' },
      { color: '#f5f5f5', label: 'Moderate' },
      { color: '#018571', label: 'Wet' },
    ],
  },
];

/** Build an RGBA texture for an overlay kind. */
export function buildOverlayTexture(world, kind) {
  const W = world.width;
  const D = world.depth;
  const data = new Uint8Array(W * D * 4);
  const biomeRgb = {};
  for (const b of BIOMES) biomeRgb[b.id] = rgb(BIOME_OVERLAY[b.id]);
  for (let i = 0; i < W * D; i++) {
    const h = world.height[i];
    let c;
    let a = 1;
    switch (kind) {
      case 'biome':
        c = biomeRgb[world.biome[i]];
        break;
      case 'elevation': {
        if (h <= 0) c = ramp(DEPTH, -h / 30);
        else {
          c = ramp(ELEV, h / 60);
          // Contour lines every 5 units.
          const f = (h / 5) % 1;
          if (f < 0.12) c = c.map((v) => v * 0.6);
        }
        break;
      }
      case 'temperature':
        c = ramp(TEMP, world.temperature[i] / 255);
        if (h <= 0) a = 0.45;
        break;
      case 'moisture':
        c = ramp(MOIST, world.moisture[i] / 255);
        if (h <= 0) a = 0.45;
        break;
      default:
        c = [0, 0, 0];
        a = 0;
    }
    data[i * 4] = c[0] * 255;
    data[i * 4 + 1] = c[1] * 255;
    data[i * 4 + 2] = c[2] * 255;
    data[i * 4 + 3] = a * 255;
  }
  const tex = new THREE.DataTexture(data, W, D, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
