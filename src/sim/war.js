// War between realms. A ruler with a grudge, ambition and the numbers declares war on a
// neighbour; each side calls its people to arms from the capital and the towns sworn to
// it. Armies march along the roads, meet in battle, and lay siege to towns: a town that
// falls swears to its conqueror (a cruel one sacks it first), and when a capital falls,
// its realm falls with it. Wars end in conquest, or in a peace when both are weary.
//
// Armies are plain data in world.armies; soldiers are ordinary people with a 'war' task,
// so they eat, age and die like anyone else, and go home when it is over.
import { DAYS_PER_YEAR } from './simulation.js';
import { killWhere, walkable } from './life.js';
import { opinion, shiftOpinion } from './races.js';
import { findRoad, cellsToPoints } from './townplan.js';
import { realmName, crownOf, peopleWord, BANNERS, bannerOf } from './realms.js';

export const WAR = {
  /** Capitals this far apart can fight. */
  reach: 340,
  /** Share of a realm's fit grown-ups called up. */
  levy: 0.3,
  /** How far from the capital people are called from, in cells. */
  levyFrom: 90,
  maxArmy: 80,
  minArmy: 10,
  /** Ground an army covers in a day, in cells: a little slower than a soldier walks, so stragglers catch up. */
  speed: 0.75,
  /** Armies this close fight. */
  closeTo: 9,
  /** Days of mustering before marching off. */
  muster: 8,
  /** Years after a peace before the same two fight again. */
  truce: 12,
  /** Years a realm rests after any war before it starts another. */
  rest: 5,
};

/** How well each people fights, against a human. */
const MIGHT = { human: 1, elf: 1.08, dwarf: 1.15, orc: 1.25 };
/** How readily each people goes to war. */
const WARLIKE = { human: 1, elf: 0.55, dwarf: 0.8, orc: 1.8 };

const isAdult = (c) => c.age >= 12 * DAYS_PER_YEAR;
const fit = (c) => isAdult(c) && c.age < 58 * DAYS_PER_YEAR * (c.race === 'elf' ? 3 : c.race === 'dwarf' ? 2 : c.race === 'orc' ? 0.8 : 1);
const d2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;

/** Wars still being fought. */
export function activeWars(world) {
  return (world.wars ?? []).filter((w) => !w.ended);
}

function byIdOf(world) {
  const m = new Map(world.settlements.map((s) => [s.id, s]));
  return (id) => m.get(id) ?? null;
}

/** The war, if any, between the realms two settlements belong to. */
export function warBetween(world, a, b, byId = byIdOf(world)) {
  const ca = crownOf(world, a, byId).id;
  const cb = crownOf(world, b, byId).id;
  if (ca === cb) return null;
  return activeWars(world).find((w) => (w.a === ca && w.b === cb) || (w.a === cb && w.b === ca)) ?? null;
}

export function atWar(world, a, b) {
  return !!warBetween(world, a, b);
}

/** Every war a settlement's realm is in. */
export function warsOf(world, s, byId = byIdOf(world)) {
  const c = crownOf(world, s, byId).id;
  return activeWars(world).filter((w) => w.a === c || w.b === c);
}

const rankOf = (s) => ['camp', 'hamlet', 'village', 'town', 'city', 'kingdom'].indexOf(s.tier);
const trait = (s, k) => s.ruler?.traits?.[k] ?? 0.5;
const nameOf = (s) => (rankOf(s) >= 5 ? `the ${s.realm ?? realmName(s)}` : s.name);

export class WarSystem {
  constructor(rand = Math.random) {
    this.rand = rand;
  }

  /** Daily, from the settlements' tick. */
  tick(world, sim, sys) {
    world.wars ??= [];
    world.armies ??= [];
    if (!world.settlements.length) return;
    const byId = byIdOf(world);
    if (world.day % 30 === 7) this.consider(world, sim, byId);
    const wars = activeWars(world);
    if (!wars.length && !world.armies.length) return;
    const people = new Map();
    for (const c of world.creatures) if (c.species === 'human') people.set(c.id, c);
    for (const war of wars) if ((world.day + war.id) % 5 === 0) this.wage(world, sim, war, byId, people);
    for (const army of [...world.armies]) this.march(world, sim, army, byId, people, sys);
    this.fight(world, sim, byId, people);
  }

  /** Monthly: does any ruler want war? */
  consider(world, sim, byId) {
    const rand = this.rand;
    const powers = world.settlements.filter((s) => s.settled && s.tier !== 'ruin' && !s.liege && rankOf(s) >= 3);
    const wars = activeWars(world);
    const busy = new Set(wars.flatMap((w) => [w.a, w.b]));
    // Only so many wars at once in the world.
    if (wars.length >= Math.max(1, Math.floor(powers.filter((s) => rankOf(s) >= 4).length / 3))) return;
    for (const p of powers) {
      // Cities and kingdoms make war; towns only defend themselves. A realm rests between wars.
      if (busy.has(p.id) || p.famine || rankOf(p) < 4 || p.pop < 60) continue;
      if (world.wars.some((w) => (w.a === p.id || w.b === p.id) && w.ended && world.day - w.ended < WAR.rest * DAYS_PER_YEAR)) continue;
      const reach = WAR.reach * (0.8 + trait(p, 'ambition') * 0.4);
      for (const q of powers) {
        if (q === p || busy.has(q.id) || d2(q, p.x, p.z) > reach * reach) continue;
        // Not again too soon after the last.
        const last = (world.wars ?? []).filter((w) => (w.a === p.id && w.b === q.id) || (w.a === q.id && w.b === p.id)).pop();
        if (last && world.day - (last.ended ?? world.day) < WAR.truce * DAYS_PER_YEAR) continue;
        const race = p.race ?? 'human';
        const theirs = q.race ?? 'human';
        // Bad blood between the peoples, or just a hungry ruler next door.
        const grudge = race === theirs ? 0.12 + (p.grudges?.[q.id] ?? 0) : Math.max(0, -opinion(world, race, theirs) / 100) + (p.grudges?.[q.id] ?? 0);
        const odds = Math.min(2, Math.max(0.4, (p.realmPop ?? p.pop) / Math.max(1, q.realmPop ?? q.pop)));
        const will = (0.25 + trait(p, 'ambition') * 0.9 + trait(p, 'cruelty') * 0.6) * (WARLIKE[race] ?? 1);
        const chance = 0.004 * will * grudge * odds * (rankOf(p) >= 5 ? 1.5 : 1);
        if (rand() > chance) continue;
        this.declare(world, sim, p, q, grudge, race === theirs);
        busy.add(p.id);
        busy.add(q.id);
        break;
      }
    }
  }

  declare(world, sim, p, q, grudge, kin, cause = null) {
    const war = { id: world.nextId++, a: p.id, b: q.id, since: world.day, dead: [0, 0], battles: 0, taken: [], ended: null };
    world.wars.push(war);
    const why = cause ?? (kin
      ? trait(p, 'ambition') > 0.6 ? ', to make its lands their own' : ' over the borderlands'
      : grudge > 0.6 ? `, for the ${peopleWord(p.race)} and the ${peopleWord(q.race)} are old enemies` : ' over the borderlands');
    const who = p.ruler?.regnal ?? p.ruler?.name;
    world.record('war', `${who ? `${who} of ${nameOf(p)}` : nameOf(p)} declared war on ${nameOf(q)}${why}.`);
    if (p.race !== q.race) shiftOpinion(world, p.race ?? 'human', q.race ?? 'human', -6);
    sim?.emit('chronicle');
    sim?.emit('war', war);
  }

  /** Every few days: raise armies, choose targets, and make peace when it is time. */
  wage(world, sim, war, byId, people) {
    const a = byId(war.a);
    const b = byId(war.b);
    if (!a || !b || a.tier === 'ruin' || b.tier === 'ruin' || a.liege || b.liege) {
      // A realm gone or bent the knee: the war is over.
      return this.peace(world, sim, war, byId, a && !a.liege && a.tier !== 'ruin' ? a : b && !b.liege && b.tier !== 'ruin' ? b : null);
    }
    const years = (world.day - war.since) / DAYS_PER_YEAR;
    const fielded = (side) => world.armies.some((x) => x.war === war.id && x.side === side.id && x.phase !== 'home');
    // The attacker takes the field first; the defender answers when the enemy is out.
    if (!fielded(a) && !a.famine && (war.raised?.[a.id] ?? 0) < 4) this.raise(world, sim, war, a, b, people, byId);
    if (!fielded(b) && !b.famine && fielded(a) && (war.raised?.[b.id] ?? 0) < 4) this.raise(world, sim, war, b, a, people, byId);
    // Weariness: long wars, heavy losses, empty stores.
    const losses = (war.dead[0] + war.dead[1]) / Math.max(1, (a.realmPop ?? a.pop) + (b.realmPop ?? b.pop));
    const spent = (war.raised?.[a.id] ?? 0) >= 4 && !fielded(a);
    const tired = 0.002 * years + losses * 0.08 + (a.famine || b.famine ? 0.02 : 0) + (spent ? 0.2 : 0);
    if (years > 1 && this.rand() < tired) this.peace(world, sim, war, byId, null);
  }

  /** Call people to arms, from the capital and every town sworn to it. */
  raise(world, sim, war, side, enemy, people, byId) {
    const realm = new Set(world.settlements.filter((s) => crownOf(world, s, byId) === side).map((s) => s.id));
    const leaders = new Set(world.settlements.map((s) => s.leader));
    const pool = [];
    // No place sends more than a share of its fighting folk, all wars and levies together.
    const fitBy = new Map();
    const away = new Map();
    for (const c of people.values()) {
      if (!realm.has(c.home) || !fit(c)) continue;
      fitBy.set(c.home, (fitBy.get(c.home) ?? 0) + 1);
      if (c.task?.kind === 'war') away.set(c.home, (away.get(c.home) ?? 0) + 1);
    }
    const room = new Map([...fitBy].map(([h, n]) => [h, Math.floor(n * WAR.levy) - (away.get(h) ?? 0)]));
    for (const c of people.values()) {
      if (!realm.has(c.home) || !fit(c) || leaders.has(c.id) || c.task?.kind === 'war' || c.task?.kind === 'move') continue;
      // Called from within a few days' march of the capital.
      if (d2(c, side.x, side.z) > WAR.levyFrom ** 2) continue;
      pool.push(c);
    }
    const rand = this.rand;
    // Mostly men, and those nearest first.
    const far = (c) => Math.sqrt(d2(c, side.x, side.z)) / WAR.levyFrom;
    pool.sort((p, q) => (p.seed % 2) - (q.seed % 2) + (far(p) - far(q)) * 1.5 + (rand() - 0.5) * 0.8);
    const band = [];
    const cruel = 0.8 + trait(side, 'cruelty') * 0.4;
    for (const c of pool) {
      if (band.length >= WAR.maxArmy) break;
      const left = room.get(c.home) ?? 0;
      if (left * cruel < 1) continue;
      room.set(c.home, left - 1);
      band.push(c);
    }
    if (band.length < WAR.minArmy) return;
    // Muster a little outside the capital, toward the enemy.
    const dx = enemy.x - side.x;
    const dz = enemy.z - side.z;
    const d = Math.hypot(dx, dz) || 1;
    const out = Math.min(side.radius ?? 8, 18) + 5;
    let x = side.x + (dx / d) * out;
    let z = side.z + (dz / d) * out;
    if (!walkable(world, x, z)) {
      x = side.x;
      z = side.z;
    }
    const army = { id: world.nextId++, war: war.id, side: side.id, enemy: enemy.id, race: side.race ?? 'human', x, z, dir: Math.atan2(dx, dz), members: band.map((c) => c.id), start: band.length, phase: 'muster', days: 0, morale: 1, path: null, target: null };
    world.armies.push(army);
    const tabard = Math.max(0, BANNERS.indexOf(bannerOf(side)));
    for (const c of band) {
      c.task = { kind: 'war', army: army.id, phase: 'go', x, z, days: 0 };
      c.soldier = army.id;
      c.tabard = tabard;
      c.state = 'work';
      c.act = 'guard';
      c.inside = false;
      c.route = null;
      c.pause = 0;
      c.carry = null;
    }
    (war.raised ??= {})[side.id] = (war.raised[side.id] ?? 0) + 1;
    this.formation(world, army, people);
    world.record('war', `${side.ruler?.regnal ?? side.ruler?.name ?? 'The ruler'} of ${nameOf(side)} called ${band.length} to arms against ${nameOf(enemy)}.`);
    sim?.emit('chronicle');
  }

  /** Where each soldier stands: in column on the march, in line for battle, in a ring for a siege. */
  formation(world, army, people, mode = army.phase) {
    const list = army.members.map((id) => people.get(id)).filter(Boolean);
    const fx = Math.sin(army.dir);
    const fz = Math.cos(army.dir);
    const rows = mode === 'battle' ? Math.max(2, Math.ceil(list.length / 14)) : Math.ceil(list.length / 4);
    let searches = 6;
    const per = Math.ceil(list.length / rows);
    list.forEach((c, k) => {
      let x;
      let z;
      if (mode === 'siege' && army.ring) {
        const a = (k / list.length) * Math.PI * 2 + army.id;
        const r = army.ring + (k % 3) * 0.6;
        x = army.cx + Math.sin(a) * r;
        z = army.cz + Math.cos(a) * r;
        c.dir = a + Math.PI;
      } else {
        const row = Math.floor(k / per);
        const col = (k % per) - (per - 1) / 2;
        const gap = mode === 'battle' ? 0.55 : 0.5;
        // Rows back from the front, files across it.
        x = army.x - fx * row * gap + fz * col * gap;
        z = army.z - fz * row * gap - fx * col * gap;
        if (mode === 'battle' || mode === 'muster') c.dir = army.dir;
      }
      if (!walkable(world, x, z)) {
        x = army.x;
        z = army.z;
      }
      c.task.x = x;
      c.task.z = z;
      c.pause = 0;
      if (world.hurry) {
        c.x = c.tx = x;
        c.z = c.tz = z;
        c.route = null;
      } else if (d2(c, x, z) > 14 * 14) {
        // Far behind: find a way round water and walls, and keep to it.
        const t = c.task;
        const stale = !c.route?.length || (t.rx - x) ** 2 + (t.rz - z) ** 2 > 20 * 20 || (t.stuck ?? 0) > 4;
        if (stale && searches > 0) {
          searches--;
          t.stuck = 0;
          const cells = findRoad(world, c.x, c.z, x, z, 30000);
          if (cells?.length > 1) {
            c.route = cellsToPoints(world, cells).slice(1);
            [c.tx, c.tz] = c.route.shift();
            t.rx = x;
            t.rz = z;
          } else {
            c.route = null;
            c.tx = x;
            c.tz = z;
          }
        }
      } else {
        c.tx = x;
        c.tz = z;
        c.route = null;
      }
      const fighting = mode === 'battle' ? Math.floor(k / per) === 0 : mode === 'siege' && army.assault;
      c.act = fighting ? 'sword' : 'guard';
    });
  }

  /** Daily: move each army on, and see what it meets. */
  march(world, sim, army, byId, people, sys) {
    army.members = army.members.filter((id) => people.get(id)?.task?.army === army.id);
    const war = world.wars.find((w) => w.id === army.war);
    const side = byId(army.side);
    const n = army.members.length;
    if (!side || side.tier === 'ruin' || !n) return this.disband(world, army, people);
    army.days++;
    if (army.phase !== 'home' && army.phase !== 'battle' && (n < Math.max(4, army.start * 0.3) || army.morale < 0.3 || !war || war.ended)) {
      this.goHome(world, army, side);
    }
    switch (army.phase) {
      case 'muster': {
        // Wait for the levy to come in, or for most of it.
        let near = 0;
        for (const id of army.members) {
          const c = people.get(id);
          if (c && d2(c, army.x, army.z) < 10 * 10) near++;
        }
        if (army.days >= WAR.muster && (near >= n * 0.75 || army.days >= WAR.muster * 5)) this.chooseTarget(world, army, byId);
        break;
      }
      case 'meet': {
        // Out to meet an army in our lands.
        const foe = world.armies.find((x) => x.id === army.hunt);
        if (!foe || foe.phase === 'home') {
          this.chooseTarget(world, army, byId);
          break;
        }
        if (army.days % 4 === 0 || !army.path?.length) this.routeTo(world, army, foe.x, foe.z);
        this.advance(world, army);
        break;
      }
      case 'march': {
        // Turn back to defend our own if an enemy army is loose in them.
        if (army.days % 6 === 0 && this.threat(world, army, byId)) {
          this.chooseTarget(world, army, byId);
          break;
        }
        const t = byId(army.target);
        if (!t || t.tier === 'ruin' || !warBetween(world, side, t, byId)) {
          this.chooseTarget(world, army, byId);
          break;
        }
        if (this.advance(world, army)) {
          // At the walls.
          army.phase = 'siege';
          army.cx = t.x;
          army.cz = t.z;
          army.ring = (t.radius ?? 8) * 0.75 + 2;
          army.siege = 0;
          army.held = t.pop;
          world.record('war', `The army of ${nameOf(side)} laid siege to ${t.name}.`);
          sim?.emit('chronicle');
        }
        break;
      }
      case 'siege':
        this.besiege(world, sim, army, war, side, byId, people, sys);
        break;
      case 'home':
        if (this.advance(world, army)) return this.disband(world, army, people);
        break;
    }
    if (army.phase !== 'battle') this.formation(world, army, people);
  }

  /** On along the path; true once at its end. */
  advance(world, army) {
    let left = WAR.speed;
    while (left > 0 && army.path?.length) {
      const [px, pz] = army.path[0];
      const dx = px - army.x;
      const dz = pz - army.z;
      const d = Math.hypot(dx, dz);
      if (d <= left) {
        army.x = px;
        army.z = pz;
        army.path.shift();
        left -= d;
      } else {
        army.x += (dx / d) * left;
        army.z += (dz / d) * left;
        army.dir = Math.atan2(dx, dz);
        left = 0;
      }
    }
    return !army.path?.length;
  }

  /** A way over the land to a place, along roads where they go. */
  routeTo(world, army, x, z) {
    const cells = findRoad(world, army.x, army.z, x, z, 140000);
    army.path = cells ? cellsToPoints(world, cells).slice(1) : [[x, z]];
  }

  /** The enemy town to march on: near, and weak, and the capital in the end. */
  chooseTarget(world, army, byId) {
    const side = byId(army.side);
    const enemy = byId(army.enemy);
    if (!side || !enemy) return;
    const foe = this.threat(world, army, byId);
    if (foe) {
      army.hunt = foe.id;
      army.phase = 'meet';
      this.routeTo(world, army, foe.x, foe.z);
      return;
    }
    const theirs = world.settlements.filter((s) => s.settled && s.tier !== 'ruin' && crownOf(world, s, byId) === enemy);
    if (!theirs.length) return this.goHome(world, army, side);
    let best = null;
    let bestScore = Infinity;
    for (const s of theirs) {
      const walls = s.buildings.some((b) => b.line && b.built >= 1) ? 1.8 : s.buildings.some((b) => b.type === 'palisade' && b.built >= 1) ? 1.4 : 1;
      const score = Math.sqrt(d2(s, army.x, army.z)) + s.pop * walls * 0.8 - (s === enemy ? 30 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    army.target = best.id;
    army.phase = 'march';
    const dx = best.x - army.x;
    const dz = best.z - army.z;
    const d = Math.hypot(dx, dz) || 1;
    // Stop short of the walls.
    const stop = (best.radius ?? 8) * 0.75 + 3;
    this.routeTo(world, army, best.x - (dx / d) * stop, best.z - (dz / d) * stop);
  }

  /** An enemy army of this war loose in our realm, near one of our towns. */
  threat(world, army, byId) {
    const side = byId(army.side);
    if (!side) return null;
    const ours = world.settlements.filter((s) => s.settled && s.tier !== 'ruin' && crownOf(world, s, byId) === side);
    let best = null;
    let bestD = Infinity;
    for (const x of world.armies) {
      if (x.war !== army.war || x.side === army.side || x.phase === 'home' || x.phase === 'muster') continue;
      const near = ours.some((s) => d2(s, x.x, x.z) < 60 * 60);
      const d = d2(army, x.x, x.z);
      if (near && d < bestD && d < WAR.reach * WAR.reach) {
        bestD = d;
        best = x;
      }
    }
    return best;
  }

  goHome(world, army, side) {
    if (army.phase === 'home') return;
    army.phase = 'home';
    army.assault = false;
    this.routeTo(world, army, side.x, side.z);
  }

  /** Soldiers go back to their homes and their work. */
  disband(world, army, people) {
    for (const id of army.members) {
      const c = people.get(id);
      if (!c || c.task?.army !== army.id) continue;
      c.task = null;
      c.soldier = undefined;
      c.tabard = undefined;
      c.act = null;
      c.state = 'work';
      c.pause = 1;
    }
    world.armies.splice(world.armies.indexOf(army), 1);
  }

  /** Armies of two sides at war that come close fight it out, a day at a time. */
  fight(world, sim, byId, people) {
    const armies = world.armies;
    // Who is fighting whom today (kept off the armies, which are saved as plain data).
    const foes = new Map();
    for (let i = 0; i < armies.length; i++) {
      const a = armies[i];
      for (let j = i + 1; j < armies.length; j++) {
        const b = armies[j];
        if (a.war !== b.war || a.side === b.side || foes.has(a) || foes.has(b)) continue;
        // A beaten army going home is let go.
        if (a.phase === 'home' || b.phase === 'home') continue;
        if (d2(a, b.x, b.z) > WAR.closeTo ** 2) continue;
        foes.set(a, b);
        foes.set(b, a);
      }
    }
    for (const a of armies) {
      const b = foes.get(a);
      if (!b || a.id > b.id) continue;
      const war = world.wars.find((w) => w.id === a.war);
      if (!a.fighting) {
        // Battle is joined: they turn to face each other, a little apart.
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        const dir = Math.atan2(b.x - a.x, b.z - a.z);
        a.x = mx - Math.sin(dir) * 0.45;
        a.z = mz - Math.cos(dir) * 0.45;
        b.x = mx + Math.sin(dir) * 0.45;
        b.z = mz + Math.cos(dir) * 0.45;
        a.dir = dir;
        b.dir = dir + Math.PI;
        a.fighting = b.fighting = { day: world.day, start: [a.members.length, b.members.length] };
        a.was = a.phase;
        b.was = b.phase;
        a.phase = b.phase = 'battle';
      }
      const lossB = this.strike(world, sim, a, b, people, war);
      const lossA = this.strike(world, sim, b, a, people, war);
      a.morale -= (lossA / Math.max(1, a.start)) * 1.6 + 0.01;
      b.morale -= (lossB / Math.max(1, b.start)) * 1.6 + 0.01;
      this.formation(world, a, people, 'battle');
      this.formation(world, b, people, 'battle');
      const broken = (x, k) => x.members.length < Math.max(3, a.fighting.start[k] * 0.45) || x.morale < 0.3;
      if (broken(a, 0) || broken(b, 1)) {
        const [won, lost] = broken(a, 0) && !broken(b, 1) ? [b, a] : broken(b, 1) && !broken(a, 0) ? [a, b] : a.members.length >= b.members.length ? [a, b] : [b, a];
        const fell = a.fighting.start[0] - a.members.length + (a.fighting.start[1] - b.members.length);
        const ws = byId(won.side);
        const ls = byId(lost.side);
        const place = world.settlements.filter((s) => s.settled).reduce((p, s) => (!p || d2(s, a.x, a.z) < d2(p, a.x, a.z) ? s : p), null);
        if (war) war.battles++;
        world.record('war', `Battle near ${place?.name ?? 'the border'}: ${ws ? nameOf(ws) : 'one side'} beat ${ls ? nameOf(ls) : 'the other'}. ${fell} fell.`);
        sim?.emit('chronicle');
        for (const x of [a, b]) {
          x.fighting = null;
          x.phase = x.was === 'battle' ? 'march' : x.was ?? 'march';
        }
        won.morale = Math.min(1, won.morale + 0.25);
        if (ls) this.goHome(world, lost, ls);
        // The winners march on.
        if (won.phase !== 'home') this.chooseTarget(world, won, byId);
      }
    }
    // Armies that were fighting and whose foe has gone: back to what they were doing.
    for (const a of armies) {
      if (a.phase === 'battle' && !foes.has(a)) {
        a.fighting = null;
        a.phase = a.was && a.was !== 'battle' ? a.was : 'march';
        if (a.phase === 'march') this.chooseTarget(world, a, byId);
      }
    }
  }

  /** One day's blows from one army at another. Returns how many of the other fell. */
  strike(world, sim, from, to, people, war) {
    const n = from.members.length;
    if (!n || !to.members.length) return 0;
    const side = world.settlements.find((s) => s.id === from.side);
    const power = n * (MIGHT[from.race] ?? 1) * (0.6 + from.morale * 0.4) * (1 + trait(side ?? {}, 'cruelty') * 0.15);
    const want = (power * 0.06 * (0.6 + this.rand() * 0.8)) / (MIGHT[to.race] ?? 1);
    let k = Math.floor(want) + (this.rand() < want % 1 ? 1 : 0);
    k = Math.min(k, to.members.length);
    if (!k) return 0;
    const dead = new Set();
    const pool = [...to.members];
    for (let j = 0; j < k; j++) dead.add(pool.splice(Math.floor(this.rand() * pool.length), 1)[0]);
    to.members = to.members.filter((id) => !dead.has(id));
    killWhere(world, sim, (c) => dead.has(c.id), 'battle');
    for (const id of dead) people.delete(id);
    if (war) war.dead[war.a === to.side ? 0 : 1] += k;
    return k;
  }

  /** A day of siege: the town is cut off, and the walls are stormed when the besiegers are many enough. */
  besiege(world, sim, army, war, side, byId, people, sys) {
    const t = byId(army.target);
    if (!t || t.tier === 'ruin' || !warBetween(world, side, t, byId)) return this.chooseTarget(world, army, byId);
    army.siege++;
    // Cut off: no food comes in.
    t.food = Math.max(0, t.food - t.pop * 0.6);
    const defenders = world.creatures.filter((c) => c.home === t.id && fit(c) && c.task?.kind !== 'war');
    const walls = t.buildings.some((b) => b.line && b.built >= 1) ? 2.2 : t.buildings.some((b) => b.type === 'palisade' && b.built >= 1) ? 1.5 : 1;
    const keep = t.buildings.some((b) => (b.type === 'castle' || b.type === 'keep') && b.built >= 1) ? 1.3 : 1;
    const hold = defenders.length * (MIGHT[t.race ?? 'human'] ?? 1) * walls * keep;
    const might = army.members.length * (MIGHT[army.race] ?? 1) * (0.6 + army.morale * 0.4);
    // Storm the walls once the siege has bitten, or at once against a weak place.
    army.assault = army.siege > 12 || might > hold * 2;
    if (army.assault) {
      const lost = this.strike(world, sim, { members: defenders.map((c) => c.id), race: t.race ?? 'human', side: t.id, morale: 1 }, army, people, war);
      army.morale -= (lost / Math.max(1, army.start)) * 1.2;
      const want = (might * 0.05 * (0.6 + this.rand() * 0.8)) / walls;
      const k = Math.min(defenders.length, Math.floor(want) + (this.rand() < want % 1 ? 1 : 0));
      if (k) {
        const dead = new Set(defenders.sort(() => this.rand() - 0.5).slice(0, k).map((c) => c.id));
        killWhere(world, sim, (c) => dead.has(c.id), 'battle');
        if (war) war.dead[crownOf(world, t, byId).id === war.a ? 0 : 1] += k;
      }
      if (defenders.length - k <= Math.max(2, (army.held ?? t.pop) * 0.12) || (army.siege > 60 && might > hold * 1.3)) this.take(world, sim, army, war, side, t, byId, sys);
    } else if (army.siege > 120) this.goHome(world, army, side);
  }

  /** A town falls. */
  take(world, sim, army, war, side, t, byId, sys) {
    const enemy = crownOf(world, t, byId);
    const cruel = trait(side, 'cruelty') > 0.62 || (army.race === 'orc' && this.rand() < 0.5);
    let line = `${t.name} fell to the army of ${nameOf(side)}`;
    if (cruel) {
      // Sacked: stores carried off, houses put to the torch, and many killed.
      side.food += t.food * 0.6;
      side.wood += t.wood * 0.5;
      t.food *= 0.3;
      t.wood *= 0.4;
      const people = world.creatures.filter((c) => c.home === t.id && c.task?.kind !== 'war');
      const dead = new Set(people.filter(() => this.rand() < 0.18).map((c) => c.id));
      killWhere(world, sim, (c) => dead.has(c.id), 'battle');
      let burnt = 0;
      for (const b of t.buildings) {
        if (b.line || b.type === 'campfire' || this.rand() > 0.3) continue;
        const i = Math.round(b.z) * world.width + Math.round(b.x);
        world.fires.set(i, 1);
        burnt++;
      }
      line += `, and was sacked${burnt ? ' and burned' : ''}`;
    }
    // Sworn now to the conqueror, if the conqueror is great enough to hold it; else set free.
    const was = t.liege;
    if (rankOf(side) > rankOf(t) || (rankOf(side) >= 4 && rankOf(t) <= 4)) {
      t.liege = side.id;
      t.colours = undefined;
      line += `. It now swears to ${nameOf(side)}`;
    } else t.liege = null;
    if (t === enemy) {
      // The capital: the realm falls with it.
      const lost = world.settlements.filter((s) => s.liege === t.id);
      for (const s of lost) {
        s.liege = (s.race ?? 'human') === (side.race ?? 'human') && rankOf(side) > rankOf(s) ? side.id : null;
        s.colours = undefined;
      }
      if (t.tier === 'kingdom') {
        t.tier = 'city';
        line += `. The ${t.realm ?? realmName(t)} is no more`;
        t.realm = undefined;
      }
    }
    world.record('war', `${line}.`);
    if (war) war.taken.push(t.id);
    if (side.race !== t.race) shiftOpinion(world, side.race ?? 'human', t.race ?? 'human', -5);
    // A grudge to settle, one day.
    if (was || t === enemy) (t.grudges ??= {})[side.id] = Math.min(1, (t.grudges[side.id] ?? 0) + 0.4);
    sim?.emit('chronicle');
    sim?.emit('settlement', t);
    this.goHome(world, army, side);
    if (t === enemy && war && !war.ended) this.peace(world, sim, war, byId, side);
  }

  /** The war ends: in victory for one side, or in a peace both can live with. */
  peace(world, sim, war, byId, winner) {
    if (war.ended) return;
    war.ended = world.day;
    const a = byId(war.a);
    const b = byId(war.b);
    const years = Math.max(1, Math.round((world.day - war.since) / DAYS_PER_YEAR));
    const fell = war.dead[0] + war.dead[1];
    const span = `${years} year${years === 1 ? '' : 's'}`;
    if (winner && a && b) {
      const loser = winner === a ? b : a;
      war.winner = winner.id;
      world.record('war', `The war between ${nameOf(a)} and ${nameOf(b)} ended after ${span}: ${nameOf(winner)} won${war.taken.length ? `, taking ${war.taken.length} ${war.taken.length === 1 ? 'town' : 'towns'}` : ''}. ${fell} fell.`);
      if (!loser.liege) (loser.grudges ??= {})[winner.id] = Math.min(1, (loser.grudges?.[winner.id] ?? 0) + 0.3);
    } else if (a && b) {
      world.record('war', `Peace was made between ${nameOf(a)} and ${nameOf(b)} after ${span} of war. ${fell} fell.`);
      if (a.race !== b.race) shiftOpinion(world, a.race ?? 'human', b.race ?? 'human', 4);
    }
    for (const army of world.armies) {
      if (army.war !== war.id) continue;
      const side = byId(army.side);
      if (side) this.goHome(world, army, side);
    }
    sim?.emit('chronicle');
    sim?.emit('war', war);
  }
}
