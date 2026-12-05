// Disasters: earthquakes, volcanoes, floods, tsunamis, plague, blight, falling stars,
// wildfires and great storms. Each is cast by a god power or comes of itself, as
// often as the world's disaster setting allows. An event runs a day at a time in
// world.events (saved with the world), changes the land and the people through the
// other sim modules, tells the view what to draw through sim.emit('disaster'), and
// goes into the chronicle with what it cost.
import { Surface } from './world.js';
import { Biome } from './biomes.js';
import { sculpt, reclassify } from './terraform.js';
import { killWhere } from './life.js';
import { ignite, strike, addRain, fuelOf } from './nature.js';
import { hash2 } from './rng.js';
import { DAYS_PER_YEAR } from './simulation.js';

/** Natural disasters a year, on average, at each setting. */
export const RATES = { off: 0, rare: 0.15, normal: 0.4, often: 1.2 };
export const RATE_NAMES = { off: 'Off', rare: 'Rare', normal: 'Normal', often: 'Often' };

/** What each kind is called, in the chronicle and the panel. */
export const DISASTER_NAMES = {
  quake: 'Earthquake', volcano: 'Eruption', flood: 'Flood', tsunami: 'Tsunami', plague: 'Plague',
  blight: 'Blight', meteor: 'Falling star', wildfire: 'Wildfire', tempest: 'Great storm',
};

const NEAR = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
const WALLISH = new Set(['palisade', 'walls', 'campfire']);
const d2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;

/** The settlement nearest a point, within a distance. */
function nearestPlace(world, x, z, within = Infinity) {
  let best = null;
  let bd = within * within;
  for (const s of world.settlements) {
    if (!s.settled || s.tier === 'ruin') continue;
    const d = d2(s, x, z);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

const placeWord = (world, x, z) => {
  const s = nearestPlace(world, x, z, 60);
  return s ? `near ${s.name}` : `in ${world.name ?? 'the wilds'}`;
};

export class DisasterSystem {
  constructor(rand = Math.random) {
    this.rand = rand;
  }

  /** The settlement system, for taking buildings down properly. */
  towns(sim) {
    return sim?.systems.find((s) => s.removeBuilding);
  }

  /** Start a disaster. Returns the event, or null with a reason if it cannot happen there. */
  start(world, sim, kind, x, z, opts = {}) {
    const why = this.cannot(world, kind, x, z);
    if (why) return { refused: why };
    const e = { id: world.nextId++, kind, x, z, r: opts.r ?? 20, day: 0, dead: 0, lost: 0, natural: !!opts.natural };
    (world.events ??= []).push(e);
    this.begin(world, sim, e);
    sim?.emit('disaster', { ...e, phase: 'start' });
    return e;
  }

  /** Why a disaster cannot start at a point, or null. */
  cannot(world, kind, x, z) {
    const cx = Math.round(x);
    const cz = Math.round(z);
    if (!world.inBounds(cx, cz)) return 'Nowhere to do that.';
    const h = world.height[cz * world.width + cx];
    if (kind === 'volcano' && h <= 0.3) return 'A volcano must rise from land.';
    if (kind === 'tsunami' && !this.coastNear(world, x, z, 30)) return 'A tsunami needs a sea shore nearby.';
    if (kind === 'plague' && !nearestPlace(world, x, z, 40)) return 'Plague needs a settlement to strike.';
    if (kind === 'blight' && !nearestPlace(world, x, z, 60)) return 'Blight needs farms to strike.';
    if (kind === 'flood' && h > 14) return 'Too high up for a flood.';
    return null;
  }

  /** The nearest open sea, as [x, z], within a distance. */
  coastNear(world, x, z, r) {
    const W = world.width;
    let best = null;
    let bd = Infinity;
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      for (let d = 2; d <= r; d += 2) {
        const px = Math.round(x + Math.cos(a) * d);
        const pz = Math.round(z + Math.sin(a) * d);
        if (!world.inBounds(px, pz)) break;
        const i = pz * W + px;
        if (world.height[i] <= -0.5 && !(world.surface[i] & Surface.LAKE)) {
          if (d < bd) {
            bd = d;
            best = [px, pz];
          }
          break;
        }
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- daily

  tick(world, sim) {
    const events = (world.events ??= []);
    for (const e of [...events]) {
      e.day++;
      const done = this.run(world, sim, e);
      if (done) {
        events.splice(events.indexOf(e), 1);
        this.finish(world, sim, e);
      }
    }
    // Nature's own: as often as the setting allows.
    const rate = RATES[world.disasterRate ?? 'normal'] ?? 0;
    if (rate && this.rand() < rate / DAYS_PER_YEAR && world.settlements.some((s) => s.settled)) this.natural(world, sim);
    // Blighted fields recover.
    if (world.day % 30 === 0) for (const s of world.settlements) if (s.blight > 0) s.blight = Math.max(0, s.blight - 30);
  }

  /** Something nature sends, somewhere it makes sense. */
  natural(world, sim) {
    const rand = this.rand;
    const places = world.settlements.filter((s) => s.settled && s.tier !== 'ruin');
    if (!places.length) return;
    // Mostly where people live: that is what the chronicle remembers.
    const total = places.reduce((n, s) => n + Math.sqrt(s.pop + 1), 0);
    let pick = rand() * total;
    let s = places[0];
    for (const p of places) {
      pick -= Math.sqrt(p.pop + 1);
      if (pick <= 0) {
        s = p;
        break;
      }
    }
    const season = Math.floor((world.day % DAYS_PER_YEAR) / (DAYS_PER_YEAR / 4));
    const coast = this.coastNear(world, s.x, s.z, 26);
    const vent = (world.volcanoes ?? []).find((v) => d2(v, s.x, s.z) < 90 * 90);
    const options = [
      ['quake', 3],
      ['tempest', season === 2 || season === 3 ? 3 : 1.5],
      ['flood', season === 0 ? 3 : 1],
      ['plague', s.pop > 60 ? 2.5 : 0.6],
      ['blight', s.fields?.length ? 1.8 : 0],
      ['wildfire', season === 1 ? 2.5 : 0.4],
      ['tsunami', coast ? 0.8 : 0],
      ['volcano', vent ? 1.2 : 0.08],
      ['meteor', 0.25],
    ];
    const sum = options.reduce((n, [, w]) => n + w, 0);
    let r = rand() * sum;
    let kind = 'quake';
    for (const [k, w] of options) {
      r -= w;
      if (r <= 0) {
        kind = k;
        break;
      }
    }
    // Where, exactly: on the place, or a little way off.
    const off = (d) => {
      const a = rand() * Math.PI * 2;
      return [s.x + Math.cos(a) * d, s.z + Math.sin(a) * d];
    };
    let at = off(rand() * 14);
    if (kind === 'volcano') at = vent ? [vent.x, vent.z] : off(45 + rand() * 30);
    if (kind === 'meteor') at = off(10 + rand() * 50);
    if (kind === 'wildfire') at = off(15 + rand() * 25);
    const r0 = { quake: 26 + rand() * 18, tempest: 30 + rand() * 20, flood: 16 + rand() * 14, tsunami: 30, plague: 10, blight: 30 + rand() * 20, wildfire: 6, volcano: 10, meteor: 4 + rand() * 4 }[kind];
    this.start(world, sim, kind, at[0], at[1], { r: r0, natural: true });
  }

  // ---------------------------------------------------------------- each kind

  begin(world, sim, e) {
    const rand = this.rand;
    switch (e.kind) {
      case 'quake':
        e.days = 4;
        this.shake(world, sim, e, 1);
        break;
      case 'volcano':
        e.days = 45;
        this.raiseVolcano(world, sim, e);
        break;
      case 'flood':
      case 'tsunami': {
        // The water rises from the lowest ground about (a river, a lake, the sea).
        const W = world.width;
        let low = Infinity;
        for (let k = 0; k < 80; k++) {
          const a = rand() * Math.PI * 2;
          const d = Math.sqrt(rand()) * e.r;
          const px = Math.round(e.x + Math.cos(a) * d);
          const pz = Math.round(e.z + Math.sin(a) * d);
          if (world.inBounds(px, pz)) low = Math.min(low, Math.max(0, world.height[pz * W + px]));
        }
        e.base = low === Infinity ? 0 : low;
        e.rise = e.kind === 'tsunami' ? 3.2 + rand() * 1.5 : 1.3 + rand() * 1.2;
        e.level = e.base;
        e.days = e.kind === 'tsunami' ? 6 : 16;
        if (e.kind === 'tsunami') {
          // The wave comes in from the sea.
          const c = this.coastNear(world, e.x, e.z, 30);
          if (c) [e.sx, e.sz] = c;
        }
        break;
      }
      case 'plague': {
        const s = nearestPlace(world, e.x, e.z, 40);
        e.place = s.id;
        e.x = s.x;
        e.z = s.z;
        e.places = [s.id];
        const folk = world.creatures.filter((c) => c.home === s.id && !c.immune);
        for (let k = 0; k < Math.min(folk.length, 3 + Math.floor(rand() * 3)); k++) folk[Math.floor(rand() * folk.length)].sick = 1;
        e.days = 400;
        world.record('disaster', `Plague broke out in ${s.name}.`);
        sim?.emit('chronicle');
        break;
      }
      case 'blight': {
        e.days = 1;
        let hit = 0;
        for (const s of world.settlements) {
          if (!s.settled || s.tier === 'ruin' || d2(s, e.x, e.z) > (e.r + 10) ** 2) continue;
          s.blight = DAYS_PER_YEAR;
          s.food *= 0.55;
          hit++;
          e.places = [...(e.places ?? []), s.id];
        }
        // The crops in the fields wither.
        const W = world.width;
        for (let z = Math.floor(e.z - e.r); z <= e.z + e.r; z++) {
          for (let x = Math.floor(e.x - e.r); x <= e.x + e.r; x++) {
            if (!world.inBounds(x, z) || (x - e.x) ** 2 + (z - e.z) ** 2 > e.r * e.r) continue;
            const i = z * W + x;
            if (world.surface[i] & Surface.FIELD) world.scorch[i] = Math.max(world.scorch[i], 110);
            else if (world.flora[i]) world.flora[i] = Math.round(world.flora[i] * 0.75);
          }
        }
        sim?.changed(Math.floor(e.x - e.r), Math.floor(e.z - e.r), Math.ceil(e.x + e.r), Math.ceil(e.z + e.r));
        e.hit = hit;
        break;
      }
      case 'meteor':
        // Seen falling today; it lands tomorrow.
        e.days = 1;
        e.r = Math.max(3, Math.min(14, e.r));
        sim?.emit('disaster', { kind: 'incoming', x: e.x, z: e.z, r: e.r });
        break;
      case 'wildfire': {
        e.days = 1;
        const W = world.width;
        let lit = 0;
        for (let k = 0; k < 40 + e.r * 8; k++) {
          const a = rand() * Math.PI * 2;
          const d = Math.sqrt(rand()) * e.r;
          const px = Math.round(e.x + Math.cos(a) * d);
          const pz = Math.round(e.z + Math.sin(a) * d);
          if (world.inBounds(px, pz) && ignite(world, pz * W + px, 0.7)) lit++;
        }
        e.lit = lit;
        sim?.changed(Math.floor(e.x - e.r), Math.floor(e.z - e.r), Math.ceil(e.x + e.r), Math.ceil(e.z + e.r));
        break;
      }
      case 'tempest':
        e.days = 7;
        addRain(world, e.x, e.z, e.r, 12, e.natural);
        break;
    }
  }

  /** One day of an event. True when it is over. */
  run(world, sim, e) {
    const rand = this.rand;
    switch (e.kind) {
      case 'quake':
        // Aftershocks, weaker each day.
        if (e.day < e.days && rand() < 0.7) this.shake(world, sim, e, 0.25 + rand() * 0.2);
        break;
      case 'volcano':
        this.erupt(world, sim, e);
        break;
      case 'flood':
      case 'tsunami':
        this.flood(world, sim, e);
        break;
      case 'plague':
        return this.spread(world, sim, e);
      case 'meteor':
        this.impact(world, sim, e);
        break;
      case 'tempest': {
        // Lightning walks the storm, and the gale tears down flimsy roofs.
        const n = 2 + Math.floor(rand() * 4);
        for (let k = 0; k < n; k++) {
          const a = rand() * Math.PI * 2;
          const d = Math.sqrt(rand()) * e.r;
          const x = e.x + Math.cos(a) * d;
          const z = e.z + Math.sin(a) * d;
          const { dead } = strike(world, sim, x, z);
          e.dead += dead.filter((c) => c.species === 'human').length;
          sim?.emit('disaster', { kind: 'strike', x, z });
        }
        if (world.wind) world.wind.s = Math.max(world.wind.s, 0.95);
        const towns = this.towns(sim);
        for (const s of world.settlements) {
          if (!s.settled || d2(s, e.x, e.z) > e.r * e.r) continue;
          for (const b of [...s.buildings]) {
            if (!['tent', 'rack', 'roundhouse', 'stable', 'lumbercamp', 'fishery'].includes(b.type) || rand() > 0.04) continue;
            towns?.removeBuilding(world, sim, s, b);
            e.lost++;
          }
        }
        if (e.day % 2 === 0) addRain(world, e.x + (rand() - 0.5) * e.r, e.z + (rand() - 0.5) * e.r, e.r * 0.6, 8, e.natural);
        break;
      }
    }
    return e.day >= e.days;
  }

  // ---- earthquake

  shake(world, sim, e, strength) {
    const rand = this.rand;
    const W = world.width;
    const r = e.r;
    const x0 = Math.max(1, Math.floor(e.x - r));
    const z0 = Math.max(1, Math.floor(e.z - r));
    const x1 = Math.min(W - 2, Math.ceil(e.x + r));
    const z1 = Math.min(world.depth - 2, Math.ceil(e.z + r));
    // A fault opens across the land on the main shock; the ground heaves around it.
    if (strength >= 1) e.fault = rand() * Math.PI;
    const fx = Math.cos(e.fault ?? 0);
    const fz = Math.sin(e.fault ?? 0);
    const seed = Math.floor(rand() * 1e5);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - e.x, z - e.z) / r;
        if (d >= 1) continue;
        const i = z * W + x;
        const h = world.height[i];
        if (h <= 0.2) continue;
        const fall = (1 - d) ** 1.5;
        let dh = (hash2(x >> 1, z >> 1, seed) - 0.5) * 0.7 * strength * fall;
        // The fault: a step down along a line, deepest at the centre.
        const across = Math.abs((x - e.x) * -fz + (z - e.z) * fx);
        if (strength >= 1 && across < 1.2) dh -= 0.9 * fall;
        world.height[i] = Math.max(0.1, h + dh);
        reclassify(world, i);
      }
    }
    sim?.changed(x0, z0, x1 + 1, z1 + 1, 'height');
    // Buildings fall: the weak ones first, the near ones most.
    const towns = this.towns(sim);
    const ruins = [];
    for (const s of world.settlements) {
      if (!s.settled || d2(s, e.x, e.z) > (r + 20) ** 2) continue;
      for (const b of [...s.buildings]) {
        if (WALLISH.has(b.type) || b.line) continue;
        const d = Math.hypot(b.x - e.x, b.z - e.z) / r;
        if (d >= 1) continue;
        const weak = ['castle', 'keep', 'temple'].includes(b.type) ? 0.35 : 1;
        if (rand() < 0.5 * strength * (1 - d) * weak) {
          towns?.removeBuilding(world, sim, s, b);
          ruins.push([b.x, b.z]);
          e.lost++;
        }
      }
    }
    const dead = killWhere(world, sim, (c) => {
      const d = Math.hypot(c.x - e.x, c.z - e.z) / r;
      return d < 1 && rand() < 0.05 * strength * (1 - d) * (c.inside ? 3 : 1);
    }, 'quake');
    e.dead += dead.filter((c) => c.species === 'human').length;
    sim?.emit('disaster', { kind: 'shake', x: e.x, z: e.z, r, strength, ruins });
  }

  // ---- volcano

  raiseVolcano(world, sim, e) {
    const W = world.width;
    const vent = (world.volcanoes ?? []).find((v) => d2(v, e.x, e.z) < 12 * 12);
    if (vent) {
      e.x = vent.x;
      e.z = vent.z;
    } else {
      // A new mountain of fire: the cone, then the crater.
      const peak = 9 + this.rand() * 6;
      const R = 14;
      for (let z = Math.floor(e.z - R); z <= e.z + R; z++) {
        for (let x = Math.floor(e.x - R); x <= e.x + R; x++) {
          if (!world.inBounds(x, z)) continue;
          const d = Math.hypot(x - e.x, z - e.z) / R;
          if (d >= 1) continue;
          const i = z * W + x;
          const cone = peak * (1 - d) ** 1.6;
          const crater = d < 0.2 ? -3 * (1 - (d / 0.2) ** 2) : 0;
          world.height[i] = Math.max(world.height[i], world.height[i] * 0.4 + cone + crater + 0.3);
          if (d < 0.7) world.biome[i] = Biome.VOLCANO;
          world.flora[i] = d < 0.7 ? 0 : world.flora[i];
          reclassify(world, i);
        }
      }
      (world.volcanoes ??= []).push({ x: e.x, z: e.z, r: R });
      sim?.changed(Math.floor(e.x - R), Math.floor(e.z - R), Math.ceil(e.x + R) + 1, Math.ceil(e.z + R) + 1, 'height');
    }
    // The crater fills with lava; flows begin from the rim.
    e.cells = [];
    for (let z = Math.floor(e.z - 3); z <= e.z + 3; z++) {
      for (let x = Math.floor(e.x - 3); x <= e.x + 3; x++) {
        if (!world.inBounds(x, z) || Math.hypot(x - e.x, z - e.z) > 2.6) continue;
        world.surface[z * W + x] |= Surface.LAVA;
      }
    }
    e.fronts = [];
    for (let k = 0; k < 2 + Math.floor(this.rand() * 2); k++) this.newFront(world, e);
    sim?.changed(Math.floor(e.x - 4), Math.floor(e.z - 4), Math.ceil(e.x + 4), Math.ceil(e.z + 4));
  }

  newFront(world, e) {
    const a = this.rand() * Math.PI * 2;
    e.fronts.push([Math.round(e.x + Math.cos(a) * 3), Math.round(e.z + Math.sin(a) * 3), 0]);
  }

  erupt(world, sim, e) {
    const rand = this.rand;
    const W = world.width;
    if (e.day < e.days * 0.7 && rand() < 0.15 && e.fronts.length < 6) this.newFront(world, e);
    const flowing = e.day < e.days;
    let bx0 = Infinity;
    let bz0 = Infinity;
    let bx1 = -Infinity;
    let bz1 = -Infinity;
    for (const f of e.fronts) {
      if (!flowing || f[2] > 70) continue;
      // Each front creeps a cell or two downhill a day, spreading where the ground is flat.
      for (let step = 0; step < 2; step++) {
        const [x, z] = f;
        if (!world.inBounds(x, z)) break;
        const i = z * W + x;
        if (world.height[i] <= 0.2) {
          f[2] = 999;
          break;
        }
        if (!(world.surface[i] & Surface.LAVA)) {
          world.surface[i] |= Surface.LAVA;
          e.cells.push(i);
        }
        world.flora[i] = 0;
        world.scorch[i] = 255;
        for (const [dx, dz] of NEAR) {
          if (world.inBounds(x + dx, z + dz) && rand() < 0.3) ignite(world, (z + dz) * W + x + dx, 0.6);
        }
        bx0 = Math.min(bx0, x);
        bz0 = Math.min(bz0, z);
        bx1 = Math.max(bx1, x);
        bz1 = Math.max(bz1, z);
        let best = null;
        let bh = Infinity;
        for (const [dx, dz] of NEAR) {
          const nx = x + dx;
          const nz = z + dz;
          if (!world.inBounds(nx, nz)) continue;
          const j = nz * W + nx;
          const away = Math.hypot(nx - e.x, nz - e.z) - Math.hypot(x - e.x, z - e.z);
          const hh = world.height[j] - away * 0.4 + (rand() - 0.5) * 0.6 + (world.surface[j] & Surface.LAVA ? 0.5 : 0);
          if (hh < bh) {
            bh = hh;
            best = [nx, nz];
          }
        }
        if (!best) break;
        f[0] = best[0];
        f[1] = best[1];
        f[2]++;
      }
    }
    if (bx1 >= bx0) sim?.changed(bx0 - 1, bz0 - 1, bx1 + 2, bz1 + 2);
    // Ash and smoke for the view; a little ash on the land about.
    sim?.emit('disaster', { kind: 'erupting', x: e.x, z: e.z, day: e.day });
    // Long after, the flows cool to black rock (the crater stays alight).
    if (e.day === e.days) {
      for (const i of e.cells) world.surface[i] &= ~Surface.LAVA;
      const R = 40;
      sim?.changed(Math.floor(e.x - R), Math.floor(e.z - R), Math.ceil(e.x + R), Math.ceil(e.z + R));
    }
  }

  // ---- flood and tsunami

  flood(world, sim, e) {
    const rand = this.rand;
    const W = world.width;
    const t = e.day / e.days;
    // Up fast, hold, and drain away.
    const up = e.kind === 'tsunami' ? Math.min(1, t * 6) : Math.min(1, t * 4);
    const down = e.kind === 'tsunami' ? Math.min(1, Math.max(0, (1 - t) * 2.2)) : Math.min(1, Math.max(0, (1 - t) * 3));
    e.level = e.base + e.rise * Math.min(up, down);
    const level = e.level;
    // Who and what is under the water.
    const r = e.r;
    const under = (x, z) => {
      const d = Math.hypot(x - e.x, z - e.z) / r;
      if (d >= 1) return false;
      const cx = Math.round(x);
      const cz = Math.round(z);
      if (!world.inBounds(cx, cz)) return false;
      // The flood's edge is lower: the water thins out toward it.
      return world.height[cz * W + cx] < level - d * d * e.rise * 0.6;
    };
    const fierce = e.kind === 'tsunami' ? (t < 0.3 ? 0.35 : 0.08) : 0.03;
    const dead = killWhere(world, sim, (c) => c.species !== 'wolf' && under(c.x, c.z) && rand() < (c.inside ? fierce * 0.5 : fierce), 'drowned');
    e.dead += dead.filter((c) => c.species === 'human').length;
    const towns = this.towns(sim);
    for (const s of world.settlements) {
      if (!s.settled || d2(s, e.x, e.z) > (r + 25) ** 2) continue;
      let wet = false;
      for (const b of [...s.buildings]) {
        if (!under(b.x, b.z)) continue;
        wet = true;
        if (b.line || b.type === 'campfire') continue;
        if (rand() < (e.kind === 'tsunami' ? 0.3 : 0.05)) {
          towns?.removeBuilding(world, sim, s, b);
          e.lost++;
        }
      }
      // Stores spoil and fields are washed out.
      if (wet) s.food *= e.kind === 'tsunami' ? 0.9 : 0.97;
    }
    sim?.emit('disaster', { kind: 'water', id: e.id, x: e.x, z: e.z, r, level });
  }

  // ---- plague

  spread(world, sim, e) {
    const rand = this.rand;
    const sick = world.creatures.filter((c) => c.sick);
    if (!sick.length) return true;
    const byHome = new Map();
    for (const c of world.creatures) {
      if (c.species !== 'human' || c.sick || c.immune) continue;
      if (!byHome.has(c.home)) byHome.set(c.home, []);
      byHome.get(c.home).push(c);
    }
    const dying = new Set();
    for (const c of sick) {
      c.sick++;
      // Most who fall ill live; the old and the young less often.
      const frail = c.age > 55 * DAYS_PER_YEAR || c.age < 5 * DAYS_PER_YEAR ? 1.8 : 1;
      if (c.sick > 2 && rand() < 0.03 * frail) dying.add(c.id);
      else if (c.sick > 16) {
        c.sick = undefined;
        c.immune = true;
        continue;
      }
      // It passes to those they live among, and on the roads to the next town.
      const near = byHome.get(c.home);
      if (near?.length && rand() < 0.3) {
        const k = Math.floor(rand() * near.length);
        near[k].sick = 1;
        near.splice(k, 1);
      }
      if (rand() < 0.012) {
        const s = world.settlements.find((o) => o.id === c.home);
        const to = (s?.linked ?? []).map((id) => world.settlements.find((o) => o.id === id)).filter((o) => o?.settled && o.tier !== 'ruin');
        const next = to[Math.floor(rand() * to.length)];
        const there = next && byHome.get(next.id);
        if (there?.length) {
          there.pop().sick = 1;
          if (!e.places.includes(next.id)) {
            e.places.push(next.id);
            world.record('disaster', `The plague reached ${next.name}.`);
            sim?.emit('chronicle');
          }
        }
      }
    }
    if (dying.size) {
      const dead = killWhere(world, sim, (c) => dying.has(c.id), 'plague');
      e.dead += dead.length;
    }
    return e.day >= e.days;
  }

  // ---- falling star

  impact(world, sim, e) {
    const rand = this.rand;
    const W = world.width;
    const r = e.r;
    // The crater and its raised rim.
    sculpt(world, e.x, e.z, r * 1.7, 1.2);
    sculpt(world, e.x, e.z, r, -Math.min(6, r * 0.7));
    const R = r * 2.4;
    for (let z = Math.floor(e.z - R); z <= e.z + R; z++) {
      for (let x = Math.floor(e.x - R); x <= e.x + R; x++) {
        if (!world.inBounds(x, z)) continue;
        const d = Math.hypot(x - e.x, z - e.z);
        if (d > R) continue;
        const i = z * W + x;
        if (d < r * 1.4) {
          world.flora[i] = 0;
          world.scorch[i] = 255;
          world.surface[i] &= ~(Surface.FIELD | Surface.ROAD);
        } else if (fuelOf(world, i) && rand() < 0.35) ignite(world, i, 0.8);
      }
    }
    const towns = this.towns(sim);
    for (const s of world.settlements) {
      if (!s.settled || d2(s, e.x, e.z) > (R + 25) ** 2) continue;
      for (const b of [...s.buildings]) {
        const d = Math.hypot(b.x - e.x, b.z - e.z);
        if (d > r * 1.6 || b.line) continue;
        towns?.removeBuilding(world, sim, s, b);
        e.lost++;
      }
    }
    const dead = killWhere(world, sim, (c) => Math.hypot(c.x - e.x, c.z - e.z) < r * 1.5, 'meteor');
    e.dead += dead.filter((c) => c.species === 'human').length;
    sim?.changed(Math.floor(e.x - R), Math.floor(e.z - R), Math.ceil(e.x + R) + 1, Math.ceil(e.z + R) + 1, 'height');
    sim?.emit('disaster', { kind: 'impact', x: e.x, z: e.z, r });
  }

  // ---------------------------------------------------------------- the chronicle

  finish(world, sim, e) {
    const where = placeWord(world, e.x, e.z);
    const cost = () => {
      const parts = [];
      if (e.lost) parts.push(`${e.lost} ${e.lost === 1 ? 'building' : 'buildings'} fell`);
      if (e.dead) parts.push(`${e.dead} ${e.dead === 1 ? 'soul' : 'souls'} perished`);
      return parts.length ? `: ${parts.join(' and ')}` : '';
    };
    let line = null;
    switch (e.kind) {
      case 'quake': line = `The earth shook ${where}${cost()}.`; break;
      case 'volcano': line = `A volcano erupted ${where}, pouring rivers of fire down its sides${cost()}.`; break;
      case 'flood': line = `The waters rose ${where}${cost()}.`; break;
      case 'tsunami': line = `A great wave came out of the sea ${where}${cost()}.`; break;
      case 'plague': line = `The plague that began at ${world.settlements.find((s) => s.id === e.place)?.name ?? 'a town'} passed, having killed ${e.dead} in ${e.places.length} ${e.places.length === 1 ? 'place' : 'places'}.`; break;
      case 'blight': line = e.hit ? `A blight fell on the fields ${where}; the harvest failed in ${e.hit} ${e.hit === 1 ? 'place' : 'places'}.` : `A blight withered the wilds ${where}.`; break;
      case 'meteor': line = `A star fell from the sky ${where}, leaving a great crater${cost()}.`; break;
      case 'wildfire': line = e.lit ? `A wildfire broke out ${where}.` : null; break;
      case 'tempest': line = `A great storm raged ${where}${cost()}.`; break;
    }
    if (line) {
      world.record('disaster', line);
      sim?.emit('chronicle');
    }
    sim?.emit('disaster', { kind: e.kind, id: e.id, x: e.x, z: e.z, phase: 'end' });
  }
}
