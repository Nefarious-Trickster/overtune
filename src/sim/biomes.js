// Biome table and the rules that pick a biome from height, temperature and moisture.
// The rules live in the simulation (not the renderer) so that terrain tools in later
// phases can reclassify land the same way world generation does.

export const Biome = Object.freeze({
  WATER: 0,
  BEACH: 1,
  GRASSLAND: 2,
  FOREST: 3,
  HILLS: 4,
  MOUNTAIN: 5,
  DESERT: 6,
  BADLANDS: 7,
  TUNDRA: 8,
  SNOW: 9,
  SWAMP: 10,
  VOLCANO: 11,
});

/**
 * family groups biomes into the six land families from the design doc:
 * grassland & forest, mountains & hills, desert & badlands, snow/tundra/ice, swamp, volcano.
 */
export const BIOMES = [
  { id: Biome.WATER, key: 'water', name: 'Water', family: 'water' },
  { id: Biome.BEACH, key: 'beach', name: 'Shore', family: 'shore' },
  { id: Biome.GRASSLAND, key: 'grassland', name: 'Grassland', family: 'green' },
  { id: Biome.FOREST, key: 'forest', name: 'Forest', family: 'green' },
  { id: Biome.HILLS, key: 'hills', name: 'Hills', family: 'highland' },
  { id: Biome.MOUNTAIN, key: 'mountain', name: 'Mountains', family: 'highland' },
  { id: Biome.DESERT, key: 'desert', name: 'Desert', family: 'arid' },
  { id: Biome.BADLANDS, key: 'badlands', name: 'Badlands', family: 'arid' },
  { id: Biome.TUNDRA, key: 'tundra', name: 'Tundra', family: 'frost' },
  { id: Biome.SNOW, key: 'snow', name: 'Snow and Ice', family: 'frost' },
  { id: Biome.SWAMP, key: 'swamp', name: 'Swamp', family: 'swamp' },
  { id: Biome.VOLCANO, key: 'volcano', name: 'Volcanic Waste', family: 'volcano' },
];

/** World units per elevation step shown to the player. */
export const METRES_PER_UNIT = 40;

/** Heights (world units) that separate lowland, hills and mountains. */
export const HILL_HEIGHT = 15;
export const MOUNTAIN_HEIGHT = 26;
export const SNOWLINE_HEIGHT = 36;

/**
 * Pick a biome. h is height in world units (sea level 0), t and m are 0..1
 * temperature and moisture. Volcanoes are placed by world generation, not by
 * this rule, so it never returns VOLCANO.
 */
export function classifyBiome(h, t, m) {
  if (h <= 0) return Biome.WATER;
  if (h >= MOUNTAIN_HEIGHT) return Biome.MOUNTAIN;
  if (t < 0.17) return Biome.SNOW;
  if (h < 0.9 && t > 0.3 && m < 0.72) return Biome.BEACH;
  if (t < 0.3) return h >= HILL_HEIGHT ? Biome.HILLS : Biome.TUNDRA;
  if (h >= HILL_HEIGHT) {
    if (t > 0.7 && m < 0.45) return Biome.BADLANDS;
    return Biome.HILLS;
  }
  if (t > 0.68) {
    if (m < 0.36) return h > 7 ? Biome.BADLANDS : Biome.DESERT;
    if (m > 0.66 && h < 5) return Biome.SWAMP;
    if (m < 0.5) return Biome.GRASSLAND;
    return Biome.FOREST;
  }
  if (m > 0.7 && h < 4) return Biome.SWAMP;
  if (m > 0.52) return Biome.FOREST;
  return Biome.GRASSLAND;
}

/** How thickly plants grow in a biome, 0..1, before local variation. */
export const FLORA_BASE = {
  [Biome.WATER]: 0,
  [Biome.BEACH]: 0.01,
  [Biome.GRASSLAND]: 0.06,
  [Biome.FOREST]: 0.8,
  [Biome.HILLS]: 0.18,
  [Biome.MOUNTAIN]: 0.05,
  [Biome.DESERT]: 0.015,
  [Biome.BADLANDS]: 0.02,
  [Biome.TUNDRA]: 0.05,
  [Biome.SNOW]: 0.015,
  [Biome.SWAMP]: 0.35,
  [Biome.VOLCANO]: 0.01,
};

/** Temperature 0..1 to degrees Celsius for display. */
export function tempToCelsius(t) {
  return Math.round(-18 + t * 60);
}
