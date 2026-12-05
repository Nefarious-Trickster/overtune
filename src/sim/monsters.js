// Monsters of the wilds, and the fish of the seas. Goblin bands camp in the
// hills and woods and raid for food; trolls come down to smash; giant spiders
// lurk at the forest edge; the dead rise from ruins and battlefields, and those
// that zombies kill rise with them; ghosts haunt the places they died until a
// priest lays them to rest; and now and then a dragon wakes in the mountains
// and descends on the towns, burning and feeding, until a kingdom brings it down.
//
// People run indoors when a monster comes near. A town sends out its fit folk to
// drive it off, and its walls and towers shoot at it. Monsters are ordinary
// creatures (see SPECIES in life.js); this system says what they do each day.
import { DAYS_PER_YEAR } from './simulation.js';
import { Surface } from './world.js';
import { SPECIES, MONSTERS, spawnCreature, canBe, capOf } from './life.js';
import { ignite } from './nature.js';
import { RATES } from './disasters.js';

const d2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;
const isAdult = (c) => c.age >= 14 * DAYS_PER_YEAR;
const fit = (c) => isAdult(c) && c.age < 60 * DAYS_PER_YEAR * (c.race === 'elf' ? 3 : c.race === 'dwarf' ? 2 : 1);

/** Buildings no monster smashes or burns on purpose. */
const SOLID = new Set(['palisade', 'walls', 'campfire', 'castle', 'keep']);
const HOLY = new Set(['chapel', 'temple', 'graveyard']);

const DRAGON_A = ['Vor', 'Skar', 'Ith', 'Mal', 'Gor', 'Zar', 'Ash', 'Kel', 'Nyr', 'Ul', 'Thar', 'Bel', 'Sor', 'Vey'];
const DRAGON_B = ['axes', 'ungor', 'oth', 'ira', 'agon', 'iel', 'rak', 'ulm', 'ithra', 'yx', 'ennor', 'esh', 'avar'];
const EPITHET = ['the Red', 'the Black', 'the Ashen', 'the Old', 'the Cruel', 'Flame-Tongue', 'the Grey Wyrm', 'Bane of Kings', 'the Golden'];

/** A word for a place: near the nearest town, or in the wilds. */
function nearTown(world, x, z, within = 70) {
  let best = null;
  let bd = within * within;
  for (const s of world.settlements) {
    if (!s.settled) continue;
    const d = d2(s, x, z);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

const placeWord = (world, x, z) => {
  const s = nearTown(world, x, z);
  return s ? (s.tier === 'ruin' ? `in the ruins of ${s.name}` : `near ${s.name}`) : 'in the wilds';
};

/** A small bucket grid of who is about. */
class Buckets {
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

  /** Everyone within a radius who passes the test. */
  near(x, z, r, test = null, out = []) {
    const s = this.size;
    const r2 = r * r;
    for (let bx = Math.floor((x - r) / s); bx <= Math.floor((x + r) / s); bx++) {
      for (let bz = Math.floor((z - r) / s); bz <= Math.floor((z + r) / s); bz++) {
        const b = this.map.get(bx * 4096 + bz);
        if (!b) continue;
        for (const c of b) if (d2(c, x, z) <= r2 && (!test || test(c))) out.push(c);
      }
    }
    return out;
  }

  nearest(x, z, r, test = null) {
    let best = null;
    let bd = Infinity;
    for (const c of this.near(x, z, r, test)) {
      const d = d2(c, x, z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }
}

export class MonsterSystem {
  constructor(rand = Math.random) {
    this.rand = rand;
  }

  /** The settlement system, for sending frightened people indoors. */
  towns(sim) {
    return sim?.systems.find((s) => s.goIn);
  }

  /**
   * Bring monsters into the world: a band, a nest, a horde, or one great beast.
   * Returns the creatures made, or { refused } with a reason.
   */
  summon(world, sim, kind, x, z, { natural = false } = {}) {
    const rand = this.rand;
    const sp = SPECIES[kind];
    if (!sp) return { refused: 'No such creature.' };
    if (sp.aquatic) {
      if (!canBe(world, sp, x, z)) return { refused: 'Fish need deep water.' };
    } else if (!sp.flies && !canBe(world, sp, x, z)) return { refused: 'Nothing can stand there.' };
    const count = { goblin: 4 + Math.floor(rand() * 4), spider: 2 + Math.floor(rand() * 3), skeleton: 5 + Math.floor(rand() * 5), zombie: 4 + Math.floor(rand() * 4), fish: 6 + Math.floor(rand() * 5) }[kind] ?? 1;
    const made = [];
    const band = world.nextId;
    for (let k = 0; k < count * 4 && made.length < count; k++) {
      const a = rand() * Math.PI * 2;
      const r = k === 0 ? 0 : 0.6 + rand() * (kind === 'fish' ? 3 : 2.2);
      const c = spawnCreature(world, kind, x + Math.cos(a) * r, z + Math.sin(a) * r, rand);
      if (!c) continue;
      if (sp.monster) {
        c.lx = x;
        c.lz = z;
        c.mode = 'home';
        if (kind === 'goblin') c.band = band;
        if (kind === 'skeleton') {
          // Clawing up out of the ground.
          c.act = 'rise';
          c.pause = 1.2;
        }
        if (kind === 'dragon') {
          c.name = `${DRAGON_A[Math.floor(rand() * DRAGON_A.length)]}${DRAGON_B[Math.floor(rand() * DRAGON_B.length)]} ${EPITHET[Math.floor(rand() * EPITHET.length)]}`;
          c.next = world.day + 20 + Math.floor(rand() * 60);
        }
        if (kind === 'ghost') {
          const s = nearTown(world, x, z, 30);
          c.haunt = s?.id ?? null;
        }
      }
      made.push(c);
    }
    if (!made.length) return { refused: 'Nothing can live there.' };
    if (sp.monster) this.announce(world, kind, made, x, z, natural);
    sim?.emit('monster', { kind, x, z, count: made.length });
    return made;
  }

  announce(world, kind, made, x, z, natural) {
    const where = placeWord(world, x, z);
    const n = made.length;
    const text = {
      goblin: `A band of ${n} goblins made camp ${where}.`,
      troll: `A troll came down out of the hills ${where}.`,
      spider: `Giant spiders spun their webs in the woods${where === 'in the wilds' ? '' : ` ${where}`}.`,
      skeleton: natural ? `The dead rose from their graves ${where}: ${n} skeletons walk.` : `The dead were raised ${where}: ${n} skeletons walk.`,
      zombie: `A plague of the walking dead broke out ${where}.`,
      ghost: `A ghost was seen ${where}.`,
      dragon: `The dragon ${made[0]?.name ?? ''} awoke ${where}.`,
    }[kind];
    if (text) world.record('monster', text);
  }

  /** Every day. */
  tick(world, sim) {
    const rand = this.rand;
    if (world.day % 30 === 7) this.stockFish(world);
    const rate = RATES[world.monsterRate ?? 'normal'] ?? 0;
    if (rate && rand() < (rate * 2) / DAYS_PER_YEAR && world.settlements.some((s) => s.settled && s.tier !== 'ruin')) this.natural(world, sim);

    const monsters = [];
    const living = [];
    for (const c of world.creatures) {
      const sp = SPECIES[c.species];
      if (sp.monster) monsters.push(c);
      else if (!sp.aquatic && !c.inside) living.push(c);
    }
    this.cleanUp(world, monsters);
    if (!monsters.length) return;
    const grid = new Buckets(living);
    const byId = new Map(world.creatures.map((c) => [c.id, c]));
    const towns = this.towns(sim);
    const kills = new Map();
    const rise = [];
    const day = { kills, rise, grid, byId, towns };

    for (const m of monsters) {
      if (kills.has(m)) continue;
      const sp = SPECIES[m.species];
      // Yesterday's blows are struck; a risen corpse is up once it has stopped.
      if (m.act !== 'rise' || m.pause <= 0) m.act = null;
      this.frighten(world, m, sp, grid, towns);
      switch (m.species) {
        case 'dragon': this.dragon(world, sim, m, sp, day); break;
        case 'goblin': this.goblin(world, sim, m, sp, day); break;
        case 'troll': this.troll(world, sim, m, sp, day); break;
        case 'ghost': this.ghost(world, sim, m, sp, day); break;
        default: this.hunter(world, sim, m, sp, day);
      }
      if (sp.hp > 0) {
        this.rally(world, m, sp, day);
        this.defend(world, m, sp, day);
      }
    }

    // The fallen: people and beasts, and the monsters brought down.
    if (kills.size) {
      world.creatures = world.creatures.filter((c) => !kills.has(c));
      for (const [c, why] of kills) {
        sim?.emit('death', { creature: c, cause: why });
        if (SPECIES[c.species].monster) this.fallen(world, c, why);
      }
    }
    for (const [x, z, c] of rise) {
      const z0 = spawnCreature(world, 'zombie', x, z, rand, {});
      if (!z0) continue;
      // Who they were: the same face, now grey.
      z0.seed = c.seed;
      if (c.race) z0.race = c.race;
      z0.name = c.name;
      z0.mode = 'roam';
      z0.act = 'rise';
      z0.pause = 0.6;
    }
    this.release(world, byId);
  }

  // ---------------------------------------------------------------- shared

  /** People near a monster run for their doors. */
  frighten(world, m, sp, grid, towns) {
    if (m.mode === 'sleep') return;
    const r = m.species === 'dragon' ? 16 : sp.ghostly ? 8 : 6;
    for (const c of grid.near(m.x, m.z, r, (o) => o.species === 'human')) {
      const t = c.task?.kind;
      if (t === 'defend' || t === 'war' || t === 'move') continue;
      c.afraid = world.day + 3;
      if (t === 'home') continue;
      const s = world.settlements.find((o) => o.id === c.home);
      const house = s && c.house !== undefined ? s.buildings.find((b) => b.id === c.house && b.built >= 1) : null;
      if (house && towns) {
        towns.goIn(world, c, house);
        continue;
      }
      // Nowhere to hide: run.
      const dx = c.x - m.x;
      const dz = c.z - m.z;
      const d = Math.hypot(dx, dz) || 1;
      const tx = c.x + (dx / d) * 7;
      const tz = c.z + (dz / d) * 7;
      if (canBe(world, SPECIES.human, tx, tz)) {
        c.task = null;
        c.act = null;
        c.route = null;
        c.state = 'flee';
        c.tx = tx;
        c.tz = tz;
        c.pause = 0;
      }
    }
  }

  /** Close on the nearest thing worth killing, and strike at it. Returns it, if any. */
  hunt(world, m, sp, day, sight = sp.sight, test = null) {
    const prey = day.grid.nearest(m.x, m.z, sight, (o) => !day.kills.has(o) && (test ? test(o) : o.species === 'human' || (sp.eatsBeasts && o.species !== 'wolf')));
    if (!prey) {
      if (m.state === 'chase') m.state = 'wander';
      m.prey = undefined;
      return null;
    }
    m.state = 'chase';
    m.prey = prey.id;
    m.tx = prey.x;
    m.tz = prey.z;
    m.pause = 0;
    this.strike(world, m, sp, prey, day);
    return prey;
  }

  strike(world, m, sp, prey, day) {
    const reach = m.species === 'dragon' ? 2.2 : m.species === 'troll' || m.species === 'spider' ? 1.4 : 1;
    if (d2(prey, m.x, m.z) > reach * reach) return false;
    m.act = 'fight';
    const armed = prey.task?.kind === 'defend' || prey.task?.kind === 'war';
    if (this.rand() < sp.bite * (armed ? 0.55 : 1)) {
      day.kills.set(prey, m.species);
      m.slew = (m.slew ?? 0) + (prey.species === 'human' ? 1 : 0);
      m.fed = world.day;
      if (sp.turns && prey.species === 'human') day.rise.push([prey.x, prey.z, prey]);
      return true;
    }
    return false;
  }

  /** Go toward a point, if it is not already the goal. */
  goTo(m, x, z) {
    if (Math.abs(m.tx - x) + Math.abs(m.tz - z) < 0.5 && m.state !== 'chase') return;
    m.state = 'wander';
    m.tx = x;
    m.tz = z;
    m.pause = 0;
  }

  /** Keep near home: wander back if strayed too far. */
  stayNear(world, m, r) {
    if (m.lx === undefined) {
      m.lx = m.x;
      m.lz = m.z;
    }
    if (d2(m, m.lx, m.lz) > r * r && m.state !== 'chase') {
      const a = this.rand() * Math.PI * 2;
      const x = m.lx + Math.cos(a) * r * 0.4;
      const z = m.lz + Math.sin(a) * r * 0.4;
      if (canBe(world, SPECIES[m.species], x, z)) this.goTo(m, x, z);
    }
  }

  /** Set out against a town, with days enough to get there and do the deed. */
  setOut(world, m, s, stay) {
    m.mode = 'raid';
    m.raid = s.id;
    m.raidDay = world.day;
    m.until = world.day + Math.ceil((Math.sqrt(d2(s, m.x, m.z)) / SPECIES[m.species].speed) * 1.3) + stay;
  }

  /** The nearest town worth a monster's visit, within reach. */
  target(world, m, within, test = () => true) {
    let best = null;
    let bd = within * within;
    for (const s of world.settlements) {
      if (!s.settled || s.tier === 'ruin' || !test(s)) continue;
      const d = d2(s, m.x, m.z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- the kinds

  /** Skeletons, zombies and spiders: hunt whatever is near, else wander toward the living. */
  hunter(world, sim, m, sp, day) {
    if (m.act === 'rise' && m.pause > 0) return;
    if (m.act === 'fight' && m.state !== 'chase') m.act = null;
    if (this.hunt(world, m, sp, day)) return;
    if (m.species === 'spider') {
      this.stayNear(world, m, 12);
      return;
    }
    // The dead are drawn to the living.
    const s = this.target(world, m, 70);
    if (s && d2(s, m.x, m.z) > 16 && this.rand() < 0.5) {
      const a = this.rand() * Math.PI * 2;
      this.goTo(m, s.x + Math.cos(a) * 3, s.z + Math.sin(a) * 3);
    }
  }

  /** Goblins: camp, ambush, and now and then raid a town's stores. */
  goblin(world, sim, m, sp, day) {
    const rand = this.rand;
    const band = world.creatures.filter((o) => o.band === m.band && o.species === 'goblin');
    const lead = band.reduce((a, b) => (a.id < b.id ? a : b), m);
    // Outnumbered: run for camp.
    const guards = day.grid.near(m.x, m.z, 6, (o) => o.task?.kind === 'defend' || o.task?.kind === 'war').length;
    if (guards >= band.length * 1.5 && m.mode !== 'flee') {
      for (const g of band) {
        g.mode = 'flee';
        g.state = 'flee';
        g.prey = undefined;
        g.tx = g.lx ?? g.x;
        g.tz = g.lz ?? g.z;
      }
    }
    if (m.mode === 'flee') {
      if (d2(m, m.lx, m.lz) < 9) {
        m.mode = 'home';
        m.state = 'wander';
      }
      return;
    }
    if (m === lead && m.mode === 'home' && world.day >= (m.next ?? 0) && rand() < 1 / 30) {
      const s = this.target(world, m, 70, (o) => o.food > 15);
      m.next = world.day + 200 + Math.floor(rand() * 200);
      if (s) for (const g of band) this.setOut(world, g, s, 20);
    }
    if (m.mode === 'raid') {
      const s = world.settlements.find((o) => o.id === m.raid);
      if (!s || s.tier === 'ruin' || world.day > m.until) {
        m.mode = 'home';
        return;
      }
      if (this.hunt(world, m, sp, day, 3)) return;
      if (d2(m, s.x, s.z) < 9) {
        // Into the stores, and away with what they can carry.
        const took = Math.min(s.food, 6 + rand() * 6);
        s.food -= took;
        m.carry = { food: took };
        if (m === lead || !band.some((g) => g.carry && g !== m)) {
          const total = band.reduce((n, g) => n + (g.carry?.food ?? 0), 0) + took;
          if (!band.some((g) => g.told === m.raidDay)) {
            world.record('monster', `Goblins raided ${s.name} and carried off its food.`);
            s.goblinRaids = (s.goblinRaids ?? 0) + 1;
            // Robbed once too often: the town goes out to hunt them down.
            if (s.goblinRaids >= 2 && this.huntDown(world, s, band)) s.goblinRaids = 0;
          }
          m.told = m.raidDay;
          s.robbed = (s.robbed ?? 0) + total;
        }
        m.mode = 'home';
        this.goTo(m, m.lx, m.lz);
        return;
      }
      this.goTo(m, s.x + (rand() - 0.5) * 2, s.z + (rand() - 0.5) * 2);
      return;
    }
    // At camp: ambush anyone who comes too close.
    if (this.hunt(world, m, sp, day, 7, (o) => o.species === 'human' && d2(o, m.lx, m.lz) < 100)) return;
    m.carry = null;
    this.stayNear(world, m, 7);
  }

  /** Trolls: roam the high ground, eat what they catch, and sometimes go down to smash. */
  troll(world, sim, m, sp, day) {
    const rand = this.rand;
    if (m.act === 'fight' && m.state !== 'chase') m.act = null;
    if (m.mode === 'raid') {
      const s = world.settlements.find((o) => o.id === m.raid);
      if (!s || s.tier === 'ruin' || world.day > m.until || (m.smashed ?? 0) >= 4) {
        if (s && m.smashed) world.record('monster', `A troll smashed ${m.smashed} ${m.smashed === 1 ? 'building' : 'buildings'} in ${s.name}${m.slew ? ` and killed ${m.slew}` : ''}.`);
        m.mode = 'home';
        m.smashed = 0;
        m.slew = 0;
        this.goTo(m, m.lx, m.lz);
        return;
      }
      if (this.hunt(world, m, sp, day, 4)) return;
      // The nearest building: smash it.
      let b = null;
      let bd = Infinity;
      for (const o of s.buildings) {
        if (SOLID.has(o.type) || o.line || o.built < 1) continue;
        const d = d2(o, m.x, m.z);
        if (d < bd) {
          bd = d;
          b = o;
        }
      }
      if (!b) {
        m.until = 0;
        return;
      }
      if (bd < 6.5) {
        m.act = 'fight';
        if (rand() < 0.35) {
          day.towns?.removeBuilding?.(world, sim, s, b);
          sim?.emit('disaster', { kind: 'smash', x: b.x, z: b.z, ruins: [[b.x, b.z]] });
          m.smashed = (m.smashed ?? 0) + 1;
        }
        return;
      }
      this.goTo(m, b.x + (rand() - 0.5), b.z + (rand() - 0.5));
      return;
    }
    // Hungry: beasts first; people only if they come close.
    if (world.day - (m.fed ?? 0) > 8) {
      if (this.hunt(world, m, sp, day, sp.sight, (o) => o.species === 'sheep' || o.species === 'deer')) return;
      if (this.hunt(world, m, sp, day, 4)) return;
    }
    if (m.mode === 'home' && world.day >= (m.next ?? 0) && rand() < 1 / 60) {
      const s = this.target(world, m, 80);
      m.next = world.day + 300 + Math.floor(rand() * 300);
      if (s) {
        this.setOut(world, m, s, 25);
        return;
      }
    }
    this.stayNear(world, m, 16);
  }

  /** Ghosts: haunt a place, frighten the living, and fade, sooner where there are priests. */
  ghost(world, sim, m, sp, day) {
    const rand = this.rand;
    const s = m.haunt !== null && m.haunt !== undefined ? world.settlements.find((o) => o.id === m.haunt) : null;
    const holy = s?.buildings.some((b) => HOLY.has(b.type) && b.built >= 1);
    m.rest = (m.rest ?? 0) + (holy ? 1 : 0.15);
    if (m.rest > 40) {
      day.kills.set(m, 'laid to rest');
      return;
    }
    // Now and then an old soul dies of fright.
    const near = day.grid.near(m.x, m.z, 2.5, (o) => o.species === 'human' && o.age > 60 * DAYS_PER_YEAR);
    if (near.length && rand() < 0.04) {
      day.kills.set(near[0], 'fright');
      m.slew = (m.slew ?? 0) + 1;
    }
    if (m.state === 'wander' && rand() < 0.3) {
      const x = (s?.x ?? m.lx) + (rand() - 0.5) * 14;
      const z = (s?.z ?? m.lz) + (rand() - 0.5) * 14;
      this.goTo(m, x, z);
    }
  }

  /** The dragon: sleep in its lair, then descend on a town to burn and feed, and fly home. */
  dragon(world, sim, m, sp, day) {
    const rand = this.rand;
    m.alt ??= 0;
    if (m.mode === 'home' || m.mode === 'sleep') {
      if (d2(m, m.lx, m.lz) > 9) {
        this.goTo(m, m.lx, m.lz);
        return;
      }
      m.mode = 'sleep';
      m.state = 'wander';
      m.tx = m.x;
      m.tz = m.z;
      m.pause = 1.5;
      // Wounds heal in the lair.
      if (world.day % 6 === 0) m.hp = Math.min(sp.hp, m.hp + 1);
      if (world.day >= (m.next ?? 0) && m.hp > sp.hp * 0.6) {
        const s = this.target(world, m, 260, (o) => o.pop > 15);
        if (s) {
          this.setOut(world, m, s, 15);
          m.burned = 0;
          m.slew = 0;
          world.record('monster', `The dragon ${m.name} flew out against ${s.name}.`);
        } else m.next = world.day + 60;
      }
      return;
    }
    const s = world.settlements.find((o) => o.id === m.raid);
    const flee = m.hp < sp.hp * 0.3;
    if (!s || s.tier === 'ruin' || flee || world.day > m.until || (m.burnDays ?? 0) > 7) {
      if (s && m.burnDays) {
        const what = [m.burned ? `burned ${s.name}` : `fell on ${s.name}`, m.slew ? `devoured ${m.slew}` : null].filter(Boolean).join(' and ');
        world.record('monster', `The dragon ${m.name} ${what}${flee ? ', and fled back to its lair wounded' : ''}.`);
      }
      m.mode = 'home';
      m.burnDays = 0;
      m.next = world.day + 90 + Math.floor(rand() * 200);
      m.prey = undefined;
      this.goTo(m, m.lx, m.lz);
      return;
    }
    if (d2(m, s.x, s.z) > (12 + (s.radius ?? 6)) ** 2) {
      this.goTo(m, s.x, s.z);
      return;
    }
    // Over the town: fire on its roofs, and feed.
    m.burnDays = (m.burnDays ?? 0) + 1;
    const roofs = s.buildings.filter((b) => b.built >= 1 && !SOLID.has(b.type) && !b.line);
    const W = world.width;
    for (let k = 0; k < (rand() < 0.5 ? 1 : 2) && roofs.length; k++) {
      const b = roofs[Math.floor(rand() * roofs.length)];
      const i = Math.round(b.z) * W + Math.round(b.x);
      if (world.surface[i] & Surface.BUILT && ignite(world, i, 0.8)) {
        m.burned++;
        sim?.emit('dragonfire', { id: m.id, x: b.x, z: b.z });
      }
    }
    if (this.hunt(world, m, sp, day, 10)) return;
    const a = rand() * Math.PI * 2;
    const r = 3 + rand() * ((s.radius ?? 6) + 4);
    this.goTo(m, s.x + Math.cos(a) * r, s.z + Math.sin(a) * r);
  }

  // ---------------------------------------------------------------- the people fight back

  /** A town calls out its fit folk against a monster that comes near. */
  rally(world, m, sp, day) {
    if (m.mode === 'sleep' || m.species === 'fish') return;
    const s = this.target(world, m, 14 + 10);
    if (!s || d2(s, m.x, m.z) > ((s.radius ?? 6) + 12) ** 2) return;
    const want = Math.min(14, Math.ceil(sp.hp * 0.8) + 1);
    let have = 0;
    for (const c of world.creatures) if (c.task?.kind === 'defend' && c.task.foe === m.id) have++;
    if (have >= want) return;
    const pool = [];
    for (const c of world.creatures) {
      if (c.home !== s.id || !fit(c) || c.id === s.leader) continue;
      const k = c.task?.kind;
      if (k === 'war' || k === 'defend' || k === 'move') continue;
      pool.push(c);
    }
    // Mostly men, the nearest first; a town keeps most of its people home.
    pool.sort((p, q) => (p.seed % 2) - (q.seed % 2) + (Math.sqrt(d2(p, m.x, m.z)) - Math.sqrt(d2(q, m.x, m.z))) * 0.08);
    const n = Math.min(want - have, Math.ceil(pool.length * 0.3));
    for (const c of pool.slice(0, n)) {
      c.task = { kind: 'defend', foe: m.id, phase: 'go', x: m.x, z: m.z, days: 0 };
      c.state = 'chase';
      c.prey = m.id;
      c.act = null;
      c.inside = false;
      c.route = null;
      c.pause = 0;
      c.afraid = 0;
    }
  }

  /** A town sends a party after a band, all the way to its camp. */
  huntDown(world, s, band) {
    const pool = world.creatures.filter((c) => c.home === s.id && fit(c) && c.id !== s.leader && !['war', 'defend', 'move'].includes(c.task?.kind));
    const n = Math.min(14, band.length * 2 + 2, Math.floor(pool.length * 0.35));
    if (n < band.length + 2) return false;
    pool.sort((p, q) => (p.seed % 2) - (q.seed % 2) + (this.rand() - 0.5));
    pool.slice(0, n).forEach((c, k) => {
      const foe = band[k % band.length];
      c.task = { kind: 'defend', foe: foe.id, phase: 'go', x: foe.x, z: foe.z, days: 0, far: true };
      c.state = 'chase';
      c.prey = foe.id;
      c.act = null;
      c.inside = false;
      c.route = null;
      c.pause = 0;
    });
    world.record('monster', `The folk of ${s.name} went out to hunt down the goblins that robbed them.`);
    return true;
  }

  /** Blows struck at a monster: by those fighting it, and from a town's walls and towers. */
  defend(world, m, sp, day) {
    const rand = this.rand;
    const reach = m.species === 'dragon' ? 2.6 : 1.6;
    let hits = 0;
    let hero = null;
    for (const c of day.grid.near(m.x, m.z, reach, (o) => o.species === 'human' && !day.kills.has(o))) {
      const t = c.task?.kind;
      const armed = t === 'defend' || t === 'war';
      // Those not sent to fight only strike back when cornered and not running.
      if (!armed && !(isAdult(c) && c.state !== 'flee' && rand() < 0.3)) continue;
      c.act = 'sword';
      const p = t === 'war' ? 0.42 : armed ? 0.3 : 0.15;
      if (rand() < p * (c.race === 'dwarf' || c.race === 'orc' ? 1.3 : 1)) {
        hits++;
        hero = c;
      }
      // It turns on those who strike it.
      if (rand() < sp.bite * 0.35) this.strike(world, m, sp, c, day);
    }
    // Arrows from the walls and towers of a great town.
    const s = this.target(world, m, 30);
    if (s && d2(s, m.x, m.z) < ((s.radius ?? 6) + 4) ** 2) {
      const towers = s.buildings.filter((b) => (b.type === 'walls' || b.type === 'castle' || b.type === 'keep') && b.built >= 1).length;
      const rank = ['camp', 'hamlet', 'village', 'town', 'city', 'kingdom'].indexOf(s.tier);
      if (rank >= 3 && rand() < 0.15 * (rank - 2) + 0.1 * towers) hits++;
    }
    if (!hits) return;
    m.hp -= hits;
    m.act = 'hurt';
    if (m.hp <= 0 && !day.kills.has(m)) {
      day.kills.set(m, 'slain');
      m.hero = hero ? `${hero.name}${hero.home ? ` of ${world.settlements.find((o) => o.id === hero.home)?.name ?? 'the land'}` : ''}` : null;
      m.at = s?.name ?? null;
    }
  }

  /** People whose foe is dead or gone go back to their lives. */
  release(world, byId) {
    for (const c of world.creatures) {
      const t = c.task;
      if (t?.kind !== 'defend') continue;
      t.days++;
      const foe = byId.get(t.foe);
      const home = world.settlements.find((s) => s.id === c.home);
      const gone = !foe || !world.creatures.includes(foe) || foe.mode === 'sleep' || (foe.mode === 'flee' && !t.far);
      const far = home && d2(c, home.x, home.z) > ((home.radius ?? 6) + (t.far ? 110 : 30)) ** 2;
      if (gone || far || t.days > (t.far ? 300 : 30)) {
        c.task = null;
        c.state = 'work';
        c.prey = undefined;
        c.act = null;
        c.tx = c.x;
        c.tz = c.z;
        c.pause = 0.5;
        continue;
      }
      c.state = 'chase';
      c.prey = foe.id;
      t.x = foe.x;
      t.z = foe.z;
    }
  }

  /** Say how a monster fell. */
  fallen(world, m, how) {
    const sp = SPECIES[m.species];
    if (how === 'laid to rest') {
      const s = world.settlements.find((o) => o.id === m.haunt);
      world.record('monster', `The ghost ${s ? `of ${s.name} ` : ''}was laid to rest${m.slew ? `, after frightening ${m.slew} to death` : ''}.`);
      return;
    }
    if (how !== 'slain') return;
    const where = m.at ? `at ${m.at}` : placeWord(world, m.x, m.z);
    if (m.species === 'dragon') {
      world.record('monster', `The dragon ${m.name} was slain ${where}${m.hero ? ` by ${m.hero}` : ''}.`);
    } else if (m.species === 'troll') {
      world.record('monster', `A troll was slain ${where}${m.hero ? ` by ${m.hero}` : ''}${m.slew ? `, after killing ${m.slew}` : ''}.`);
    } else if (!world.creatures.some((o) => o.species === m.species && o !== m && d2(o, m.x, m.z) < 40 * 40)) {
      // The last of a band, nest or horde: said once.
      const key = `${m.species}:${where}:${world.day}`;
      if (this.told === key) return;
      this.told = key;
      world.record('monster', `The last of the ${sp.plural.toLowerCase()} ${where} were put down.`);
    }
  }

  /** Tidy flags of monsters that vanished (age, fire, the gods). */
  cleanUp(world, monsters) {
    if (world.day % 10) return;
    const ids = new Set(monsters.map((m) => m.id));
    for (const c of world.creatures) if (c.task?.kind === 'defend' && !ids.has(c.task.foe)) c.task.foe = -1;
  }

  // ---------------------------------------------------------------- nature's own

  /** Keep the seas and lakes stocked. */
  stockFish(world) {
    const rand = this.rand;
    const sp = SPECIES.fish;
    let n = 0;
    for (const c of world.creatures) if (c.species === 'fish') n++;
    const cap = capOf(world, sp);
    if (n > cap * 0.4) return;
    for (let school = 0; school < 3; school++) {
      for (let k = 0; k < 60; k++) {
        const x = 2 + rand() * (world.width - 4);
        const z = 2 + rand() * (world.depth - 4);
        if (!canBe(world, sp, x, z)) continue;
        for (let j = 0; j < 6; j++) spawnCreature(world, 'fish', x + (rand() - 0.5) * 3, z + (rand() - 0.5) * 3, rand);
        break;
      }
    }
  }

  /** Something comes out of the wilds, where that kind would live. */
  natural(world, sim) {
    const rand = this.rand;
    const count = {};
    for (const k of MONSTERS) count[k] = 0;
    for (const c of world.creatures) if (count[c.species] !== undefined) count[c.species]++;
    const towns = world.settlements.filter((s) => s.settled && s.tier !== 'ruin');
    const ruins = world.settlements.filter((s) => s.tier === 'ruin');
    const volcano = (world.events ?? []).find((e) => e.kind === 'volcano');
    const options = [
      ['goblin', count.goblin < 5 * (1 + Math.floor(towns.length / 6)) ? 3 : 0],
      ['troll', count.troll < 1 + towns.length / 8 ? 1.6 : 0],
      ['spider', count.spider < 8 ? 1.6 : 0],
      ['skeleton', count.skeleton > 14 ? 0 : ruins.length ? 0.9 : 0.4],
      ['zombie', 0.35],
      ['ghost', ruins.length ? 1 : 0.3],
      ['dragon', count.dragon ? 0 : volcano ? 4 : 0.18],
    ];
    const sum = options.reduce((n, [, w]) => n + w, 0);
    if (!sum) return;
    let r = rand() * sum;
    let kind = 'goblin';
    for (const [k, w] of options) {
      r -= w;
      if (r <= 0) {
        kind = k;
        break;
      }
    }
    const at = this.lairFor(world, kind, towns, ruins, volcano);
    if (at) this.summon(world, sim, kind, at[0], at[1], { natural: true });
  }

  /** Where a kind would come from. */
  lairFor(world, kind, towns, ruins, volcano) {
    const rand = this.rand;
    const sp = SPECIES[kind];
    const W = world.width;
    if (!towns.length) return null;
    const pick = (list) => list[Math.floor(rand() * list.length)];
    if ((kind === 'skeleton' || kind === 'ghost') && ruins.length && rand() < 0.75) {
      const s = pick(ruins);
      return [s.x + (rand() - 0.5) * 4, s.z + (rand() - 0.5) * 4];
    }
    if (kind === 'ghost' || kind === 'zombie' || kind === 'skeleton') {
      const s = pick(towns);
      const a = rand() * Math.PI * 2;
      const d = (s.radius ?? 6) + 6 + rand() * 10;
      return [s.x + Math.cos(a) * d, s.z + Math.sin(a) * d];
    }
    if (kind === 'dragon' && volcano) return [volcano.x + (rand() - 0.5) * 6, volcano.z + (rand() - 0.5) * 6];
    // The wild kinds: some way off from a town, on their own ground, away from people.
    for (let k = 0; k < 80; k++) {
      const s = pick(towns);
      const a = rand() * Math.PI * 2;
      const d = kind === 'dragon' ? 80 + rand() * 120 : 35 + rand() * 50;
      const x = s.x + Math.cos(a) * d;
      const z = s.z + Math.sin(a) * d;
      if (!world.inBounds(Math.round(x), Math.round(z))) continue;
      const i = Math.round(z) * W + Math.round(x);
      if (kind === 'dragon') {
        if (world.height[i] < 18) continue;
      } else {
        if (!canBe(world, sp, x, z)) continue;
        if (sp.likes && !sp.likes.includes(world.biome[i]) && k < 60) continue;
      }
      if (towns.some((o) => d2(o, x, z) < 30 * 30)) continue;
      return [x, z];
    }
    return null;
  }
}

/** Monster kinds that the player can summon. */
export const SUMMON = ['dragon', 'troll', 'goblin', 'spider', 'skeleton', 'zombie', 'ghost'];
