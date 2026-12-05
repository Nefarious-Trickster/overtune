// Living things: people and animals that wander the land, graze, hunt, flee,
// breed and die. Plain data in world.creatures so saving needs nothing extra.
import { Biome } from './biomes.js';
import { Surface } from './world.js';
import { DAYS_PER_YEAR } from './simulation.js';
import { RACES, nameFor } from './races.js';

export const SPECIES = {
  human: {
    name: 'Human', plural: 'Humans', speed: 0.5, chaseSpeed: 0.95, fleeSpeed: 0.9, life: [55, 80], roam: 5, social: true,
    breed: 0, cap: 0, color: '#c8a26a',
  },
  sheep: {
    name: 'Sheep', plural: 'Sheep', speed: 0.32, fleeSpeed: 1.1, life: [9, 13], roam: 3,
    breed: 1 / 110, perLand: 1 / 2200, crowd: 12, prey: true, likes: [Biome.GRASSLAND, Biome.HILLS, Biome.TUNDRA],
  },
  deer: {
    name: 'Deer', plural: 'Deer', speed: 0.55, fleeSpeed: 1.6, life: [10, 15], roam: 6,
    breed: 1 / 150, perLand: 1 / 2600, crowd: 10, prey: true, likes: [Biome.FOREST, Biome.GRASSLAND, Biome.HILLS],
  },
  wolf: {
    name: 'Wolf', plural: 'Wolves', speed: 0.6, chaseSpeed: 1.45, life: [8, 12], roam: 8,
    breed: 1 / 220, perLand: 1 / 9000, crowd: 6, hunter: true, likes: [Biome.FOREST, Biome.HILLS, Biome.TUNDRA, Biome.SNOW],
  },
  fish: {
    name: 'Fish', plural: 'Fish', speed: 0.3, fleeSpeed: 0.9, life: [3, 5], roam: 4,
    breed: 1 / 70, perWater: 1 / 1400, crowd: 14, aquatic: true,
  },
  // Monsters: the MonsterSystem (monsters.js) says what they do. hp is how many
  // blows they take; bite is the chance a blow of theirs kills.
  goblin: {
    name: 'Goblin', plural: 'Goblins', speed: 0.5, chaseSpeed: 0.95, fleeSpeed: 1.1, life: [25, 40], roam: 4,
    monster: true, hp: 2, bite: 0.22, sight: 10, likes: [Biome.FOREST, Biome.HILLS],
  },
  troll: {
    name: 'Troll', plural: 'Trolls', speed: 0.36, chaseSpeed: 0.75, life: [90, 140], roam: 6,
    monster: true, hp: 14, bite: 0.55, sight: 9, smash: true, likes: [Biome.HILLS, Biome.MOUNTAIN, Biome.SNOW, Biome.TUNDRA],
  },
  spider: {
    name: 'Giant spider', plural: 'Giant spiders', speed: 0.42, chaseSpeed: 1.25, life: [12, 18], roam: 4,
    monster: true, hp: 4, bite: 0.4, sight: 8, eatsBeasts: true, likes: [Biome.FOREST],
  },
  skeleton: {
    name: 'Skeleton', plural: 'Skeletons', speed: 0.4, chaseSpeed: 0.85, life: [20, 40], roam: 5,
    monster: true, undead: true, hp: 3, bite: 0.3, sight: 18,
  },
  zombie: {
    name: 'Zombie', plural: 'Zombies', speed: 0.24, chaseSpeed: 0.5, life: [2, 4], roam: 3,
    monster: true, undead: true, hp: 3, bite: 0.3, sight: 14, turns: true,
  },
  ghost: {
    name: 'Ghost', plural: 'Ghosts', speed: 0.3, chaseSpeed: 0.55, life: [1, 3], roam: 5,
    monster: true, undead: true, hp: 0, bite: 0, sight: 9, ghostly: true, flies: true,
  },
  dragon: {
    name: 'Dragon', plural: 'Dragons', speed: 4, chaseSpeed: 5, life: [500, 800], roam: 30,
    monster: true, hp: 45, bite: 0.8, sight: 14, flies: true, fire: true, eatsBeasts: true,
  },
};

/** The kinds of creature that are monsters. */
export const MONSTERS = Object.keys(SPECIES).filter((k) => SPECIES[k].monster);

const NAMES_A = ['Al', 'Bran', 'Cor', 'Da', 'Ed', 'Fen', 'Gar', 'Hal', 'Ise', 'Jor', 'Ka', 'Lio', 'Mar', 'Ne', 'Os', 'Per', 'Ro', 'Sae', 'Tor', 'Ul', 'Ve', 'Wyn', 'Ys'];
const NAMES_B = ['ric', 'wen', 'dra', 'mund', 'a', 'eth', 'is', 'on', 'ra', 'win', 'ga', 'ric', 'el', 'ith', 'an', 'ia', 'old', 'ra', 'ven', 'ys'];

export function personName(rand, race = 'human') {
  if (race !== 'human') return nameFor(race, rand);
  return NAMES_A[Math.floor(rand() * NAMES_A.length)] + NAMES_B[Math.floor(rand() * NAMES_B.length)];
}

/** How many of a wild species the land can hold: by its share of dry land (or of the sea). */
export function capOf(world, sp) {
  if (sp.perWater) {
    capOf(world, SPECIES.sheep);
    return Math.max(30, Math.round((world.height.length - world.landCells) * sp.perWater));
  }
  if (!sp.perLand) return sp.cap ?? 0;
  if (world.landCells === undefined || world.landCellsDay !== world.day - (world.day % 360)) {
    let n = 0;
    for (let i = 0; i < world.height.length; i += 4) if (world.height[i] > 0.3) n += 4;
    Object.defineProperty(world, 'landCells', { value: n, writable: true, configurable: true, enumerable: false });
    Object.defineProperty(world, 'landCellsDay', { value: world.day - (world.day % 360), writable: true, configurable: true, enumerable: false });
  }
  return Math.max(20, Math.round(world.landCells * sp.perLand));
}

/** Can a creature stand on this point? */
export function walkable(world, x, z) {
  if (x < 1 || z < 1 || x > world.width - 2 || z > world.depth - 2) return false;
  const i = Math.round(z) * world.width + Math.round(x);
  if (world.wallMask?.[i]) return false;
  return world.height[i] > 0.12 && !(world.surface[i] & Surface.LAVA) && world.height[i] < 34;
}

/** Can a creature of this kind be here? Fish keep to deep water; fliers go anywhere. */
export function canBe(world, sp, x, z) {
  if (sp.aquatic) {
    if (x < 1 || z < 1 || x > world.width - 2 || z > world.depth - 2) return false;
    return world.height[Math.round(z) * world.width + Math.round(x)] < -0.35;
  }
  if (sp.flies) return x >= 1 && z >= 1 && x <= world.width - 2 && z <= world.depth - 2;
  if (sp.smash) {
    // Trolls go through walls.
    if (x < 1 || z < 1 || x > world.width - 2 || z > world.depth - 2) return false;
    const i = Math.round(z) * world.width + Math.round(x);
    return world.height[i] > 0.12 && !(world.surface[i] & Surface.LAVA) && world.height[i] < 34;
  }
  return walkable(world, x, z);
}

/** Make a creature at a point. Returns it, or null if it cannot live there. */
export function spawnCreature(world, species, x, z, rand = Math.random, { race = 'human' } = {}) {
  const sp = SPECIES[species];
  if (!sp || !canBe(world, sp, x, z)) return null;
  // People of the longer-lived races live longer.
  const span = species === 'human' ? (RACES[race] ?? RACES.human).life : 1;
  const [y0, y1] = sp.life.map((y) => y * span);
  const c = {
    id: world.nextId++,
    species,
    x,
    z,
    dir: rand() * Math.PI * 2,
    tx: x,
    tz: z,
    pause: rand() * 2,
    age: Math.floor(DAYS_PER_YEAR * (species === 'human' ? 16 + rand() * 10 : 1 + rand() * 2)),
    lifespan: Math.floor(DAYS_PER_YEAR * (y0 + rand() * (y1 - y0))),
    hunger: 0,
    state: 'wander',
    seed: Math.floor(rand() * 1e6),
  };
  if (species === 'human') {
    if (race !== 'human') c.race = race;
    c.name = personName(rand, race);
  }
  if (sp.monster) {
    c.hp = sp.hp;
    c.age = Math.floor(DAYS_PER_YEAR * (2 + rand() * 4));
    c.lifespan += c.age;
  }
  world.creatures.push(c);
  return c;
}

/** Remove creatures. Returns the ones that died. */
export function killWhere(world, sim, test, cause) {
  const dead = [];
  world.creatures = world.creatures.filter((c) => {
    if (!test(c)) return true;
    dead.push(c);
    return false;
  });
  for (const c of dead) sim?.emit('death', { creature: c, cause });
  return dead;
}

export function killInRadius(world, sim, x, z, radius, cause) {
  const r2 = radius * radius;
  return killWhere(world, sim, (c) => (c.x - x) ** 2 + (c.z - z) ** 2 <= r2, cause);
}

export function populationCounts(world) {
  const counts = {};
  for (const k of Object.keys(SPECIES)) counts[k] = 0;
  for (const c of world.creatures) counts[c.species]++;
  return counts;
}

/** A simple bucket grid, rebuilt each day, for "who is near me" questions. */
class Grid {
  constructor(list, size = 8) {
    this.size = size;
    this.map = new Map();
    for (const c of list) {
      const k = this.key(c.x, c.z);
      let b = this.map.get(k);
      if (!b) this.map.set(k, (b = []));
      b.push(c);
    }
  }

  key(x, z) {
    return Math.floor(x / this.size) * 4096 + Math.floor(z / this.size);
  }

  /** How many creatures within radius pass test, counting no further than stop. */
  count(x, z, radius, test, stop = Infinity) {
    let n = 0;
    const r2 = radius * radius;
    const s = this.size;
    const r = Math.ceil(radius / s);
    const gx = Math.floor(x / s);
    const gz = Math.floor(z / s);
    for (let a = gx - r; a <= gx + r; a++) {
      for (let b = gz - r; b <= gz + r; b++) {
        const list = this.map.get(a * 4096 + b);
        if (!list) continue;
        for (const c of list) {
          if ((c.x - x) ** 2 + (c.z - z) ** 2 < r2 && test(c) && ++n >= stop) return n;
        }
      }
    }
    return n;
  }

  /** Nearest creature within radius that passes test. */
  nearest(x, z, radius, test) {
    let best = null;
    let bd = radius * radius;
    const s = this.size;
    const r = Math.ceil(radius / s);
    const gx = Math.floor(x / s);
    const gz = Math.floor(z / s);
    for (let a = gx - r; a <= gx + r; a++) {
      for (let b = gz - r; b <= gz + r; b++) {
        const list = this.map.get(a * 4096 + b);
        if (!list) continue;
        for (const c of list) {
          const d = (c.x - x) ** 2 + (c.z - z) ** 2;
          if (d < bd && test(c)) {
            bd = d;
            best = c;
          }
        }
      }
    }
    return best;
  }
}

export class LifeSystem {
  constructor(rand = Math.random) {
    this.rand = rand;
  }

  pickTarget(world, c, sp) {
    const rand = this.rand;
    // Kept sheep stay in their pen, or graze close about their shepherd.
    let ax = c.x;
    let az = c.z;
    let roam = sp.roam;
    if (c.pen !== undefined && c.px !== undefined) {
      // Only someone still minding this flock leads it.
      const lead = c.lead !== undefined ? this.lookup(world, c.lead) : null;
      if (lead && lead.task?.pen === c.pen) {
        ax = lead.x;
        az = lead.z;
        roam = 2.6;
      } else {
        if (c.lead !== undefined) c.lead = undefined;
        ax = c.px;
        az = c.pz;
        roam = (c.pr ?? 1.1) * 0.8;
      }
    }
    for (let k = 0; k < 8; k++) {
      const a = rand() * Math.PI * 2;
      const r = c.pen !== undefined ? roam * Math.sqrt(rand()) : roam * (0.3 + rand() * 0.7);
      const x = ax + Math.cos(a) * r;
      const z = az + Math.sin(a) * r;
      if (!canBe(world, sp, x, z)) continue;
      // Animals prefer their favourite ground.
      if (sp.likes && k < 5 && c.pen === undefined) {
        const b = world.biome[Math.round(z) * world.width + Math.round(x)];
        if (!sp.likes.includes(b) && rand() < 0.6) continue;
      }
      c.tx = x;
      c.tz = z;
      return true;
    }
    return false;
  }

  /** A creature by id, from a map rebuilt once a frame. */
  lookup(world, id) {
    if (this.byIdFrame !== this.frame) {
      this.byId = new Map(world.creatures.map((o) => [o.id, o]));
      this.byIdFrame = this.frame;
    }
    return this.byId.get(id) ?? null;
  }

  /** Movement, every frame. */
  step(world, days) {
    const move = Math.min(days, 2);
    if (move <= 0) return;
    this.frame = (this.frame ?? 0) + 1;
    let byId = null;
    for (const c of world.creatures) {
      const sp = SPECIES[c.species];
      if (c.state === 'chase' && c.prey) {
        // Hunters follow their prey as it moves, not where it was this morning.
        byId ??= new Map(world.creatures.map((o) => [o.id, o]));
        const prey = byId.get(c.prey);
        if (prey) {
          c.tx = prey.x;
          c.tz = prey.z;
        }
      }
      if (c.pen !== undefined && c.px !== undefined && (c.lead === undefined || this.lookup(world, c.lead)?.task?.pen !== c.pen) && (c.tx - c.px) ** 2 + (c.tz - c.pz) ** 2 > 9) {
        // Let go far from the pen: head back to it, not on to where the shepherd was.
        this.pickTarget(world, c, sp);
      }
      if (c.pause > 0) {
        c.pause -= move;
        continue;
      }
      // Soldiers keep up with their army.
      const speed = c.state === 'flee' ? sp.fleeSpeed : c.state === 'chase' ? sp.chaseSpeed : c.task?.kind === 'war' ? sp.chaseSpeed * (c.route?.length ? 1.5 : 1.1) : sp.speed;
      const dx = c.tx - c.x;
      const dz = c.tz - c.z;
      const d = Math.hypot(dx, dz);
      const stepLen = Math.min(d, (speed ?? sp.speed) * move);
      if (d < 0.3 && c.route?.length) {
        // On to the next turn of the street.
        [c.tx, c.tz] = c.route.shift();
        continue;
      }
      if (d < 0.05) {
        if (c.state === 'wander') {
          c.pause = this.rand() * (c.species === 'human' ? 1.5 : c.lead !== undefined ? 0.6 : 3);
          this.pickTarget(world, c, sp);
        }
        continue;
      }
      const nx = c.x + (dx / d) * stepLen;
      const nz = c.z + (dz / d) * stepLen;
      if (canBe(world, sp, nx, nz)) {
        c.x = nx;
        c.z = nz;
      } else if ((c.route || c.task?.kind === 'war') && walkable(world, nx, c.z) && Math.abs(nx - c.x) > 0.001) {
        // A corner of a path cut too fine: slide along it.
        c.x = nx;
      } else if ((c.route || c.task?.kind === 'war') && walkable(world, c.x, nz) && Math.abs(nz - c.z) > 0.001) {
        c.z = nz;
      } else if (c.task) {
        // Someone on an errand waits a moment; their settlement may send them elsewhere.
        c.task.stuck = (c.task.stuck ?? 0) + 1;
        c.pause = 0.3;
      } else {
        this.pickTarget(world, c, sp);
      }
      // Turn smoothly toward the way we are going.
      const want = Math.atan2(dx, dz);
      let diff = want - c.dir;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      c.dir += diff * Math.min(1, move * 6);
    }
  }

  /** Daily life: ageing, hunger, hunting, fleeing, breeding, death. */
  tick(world, sim) {
    const list = world.creatures;
    if (!list.length) return;
    const rand = this.rand;
    const grid = new Grid(list);
    const wild = {};
    for (const k of Object.keys(SPECIES)) wild[k] = 0;
    for (const c of list) if (c.pen === undefined) wild[c.species]++;
    const born = [];
    const dead = new Map();
    const W = world.width;
    for (const c of list) {
      const sp = SPECIES[c.species];
      c.age++;
      const i = Math.round(c.z) * W + Math.round(c.x);
      if (sp.aquatic) {
        // Fish die where the water goes: a lake drained, a sea filled in.
        if (world.height[i] > -0.1) dead.set(c, 'stranded');
        else if (c.age > c.lifespan) dead.set(c, 'age');
      } else if (sp.flies) {
        if (c.age > c.lifespan) dead.set(c, sp.ghostly ? 'faded' : 'age');
      }
      if (dead.has(c) || sp.aquatic || sp.flies) {
        if (!dead.has(c) && sp.breed && c.age > DAYS_PER_YEAR && wild[c.species] + born.length < capOf(world, sp) && rand() < sp.breed) {
          const near = grid.count(c.x, c.z, 10, (o) => o.species === c.species, sp.crowd ?? 10);
          if (near > 1 && near < (sp.crowd ?? 10)) born.push([c.species, c.x + (rand() - 0.5), c.z + (rand() - 0.5)]);
        }
        continue;
      }
      if (world.height[i] <= 0) {
        dead.set(c, 'drowned');
        continue;
      }
      if (world.surface[i] & Surface.LAVA) {
        dead.set(c, 'burned');
        continue;
      }
      if (world.fires.has(i) && rand() < (sp.monster ? 0.12 : 0.35)) {
        dead.set(c, 'burned');
        continue;
      }
      if (c.age > c.lifespan) {
        dead.set(c, 'age');
        continue;
      }
      if (sp.hunter) {
        c.hunger++;
        if (c.hunger > 70) {
          dead.set(c, 'starved');
          continue;
        }
        if (c.hunger > 12) {
          const prey = grid.nearest(c.x, c.z, 9, (o) => SPECIES[o.species].prey && !dead.has(o));
          if (prey) {
            c.state = 'chase';
            c.prey = prey.id;
            c.tx = prey.x;
            c.tz = prey.z;
            c.pause = 0;
            if ((prey.x - c.x) ** 2 + (prey.z - c.z) ** 2 < 1) {
              dead.set(prey, 'hunted');
              c.hunger = 0;
              c.state = 'wander';
              c.pause = 1 + rand() * 2;
            }
          } else if (c.state === 'chase') c.state = 'wander';
        } else if (c.state === 'chase') c.state = 'wander';
      }
      if (sp.prey) {
        // Hungry wolves, and hunters close on their heels, put prey to flight.
        const wolf = grid.nearest(c.x, c.z, 6, (o) => (o.species === 'wolf' && o.hunger > 12) || (o.species === 'human' && o.prey === c.id && (o.x - c.x) ** 2 + (o.z - c.z) ** 2 < 6));
        if (wolf) {
          c.state = 'flee';
          c.pause = 0;
          const dx = c.x - wolf.x;
          const dz = c.z - wolf.z;
          const d = Math.hypot(dx, dz) || 1;
          const tx = c.x + (dx / d) * 5;
          const tz = c.z + (dz / d) * 5;
          if (walkable(world, tx, tz)) {
            c.tx = tx;
            c.tz = tz;
          } else this.pickTarget(world, c, sp);
        } else if (c.state === 'flee') c.state = 'wander';
      }
      if (sp.social && c.state === 'wander' && (c.home === undefined || c.home === null) && rand() < 0.15) {
        // Wanderers drift toward one another.
        const friend = grid.nearest(c.x, c.z, 14, (o) => o !== c && o.species === c.species);
        if (friend && (friend.x - c.x) ** 2 + (friend.z - c.z) ** 2 > 9) {
          const tx = (friend.x + c.x) / 2 + (rand() - 0.5) * 2;
          const tz = (friend.z + c.z) / 2 + (rand() - 0.5) * 2;
          if (walkable(world, tx, tz)) {
            c.tx = tx;
            c.tz = tz;
          }
        }
      }
      // Wild herds keep together.
      if (sp.prey && c.pen === undefined && c.state === 'wander' && rand() < 0.2) {
        const kin = grid.nearest(c.x, c.z, 14, (o) => o !== c && o.species === c.species && o.pen === undefined);
        if (kin && (kin.x - c.x) ** 2 + (kin.z - c.z) ** 2 > 12) {
          const tx = kin.x + (rand() - 0.5) * 3;
          const tz = kin.z + (rand() - 0.5) * 3;
          if (walkable(world, tx, tz)) {
            c.tx = tx;
            c.tz = tz;
          }
        }
      }
      // The wild breeds only as far as the land feeds it: a crowded range, or a
      // land already full of its kind, has no young. Kept flocks are bred by their keepers.
      const adult = c.age > DAYS_PER_YEAR * 1.5;
      if (sp.breed && adult && c.pen === undefined && wild[c.species] + born.length < capOf(world, sp) && rand() < sp.breed && (!sp.hunter || c.hunger < 25)) {
        const near = grid.count(c.x, c.z, 10, (o) => o.species === c.species && o.pen === undefined, sp.crowd ?? 10);
        const mate = near > 1 && near < (sp.crowd ?? 10);
        if (mate) born.push([c.species, c.x + (rand() - 0.5), c.z + (rand() - 0.5)]);
      }
    }
    if (dead.size) {
      world.creatures = list.filter((c) => !dead.has(c));
      for (const [c, cause] of dead) sim.emit('death', { creature: c, cause });
    }
    for (const [species, x, z] of born) {
      const c = spawnCreature(world, species, x, z, rand);
      if (c) {
        c.age = 0;
        sim.emit('birth', { creature: c });
      }
    }
  }
}
