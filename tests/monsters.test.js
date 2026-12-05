// Monsters: they come, they hunt, people hide and fight back, and it is remembered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { World } from '../src/sim/world.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation } from '../src/sim/simulation.js';
import { mulberry32 } from '../src/sim/rng.js';
import { LifeSystem, spawnCreature, canBe, SPECIES } from '../src/sim/life.js';
import { SettlementSystem } from '../src/sim/settlements.js';
import { FireSystem } from '../src/sim/nature.js';
import { MonsterSystem } from '../src/sim/monsters.js';

function land() {
  const w = generateWorld({ seed: 'monsters', size: 'small', mode: 'blank' });
  const c = w.width / 2;
  for (let z = 0; z < w.depth; z++) {
    for (let x = 0; x < w.width; x++) {
      const d = Math.hypot(x - c, z - c);
      if (d > 70) continue;
      const i = z * w.width + x;
      w.height[i] = 1.2 + (1 - d / 70) * 1.5;
      w.biome[i] = Biome.GRASSLAND;
      w.flora[i] = 150;
      w.maturity[i] = 255;
      w.temperature[i] = 150;
      w.moisture[i] = 120;
    }
  }
  return w;
}

function setup(w, seed = 3) {
  const rand = mulberry32(seed);
  const sim = new Simulation(w);
  const towns = new SettlementSystem(rand);
  const monsters = new MonsterSystem(rand);
  w.monsterRate = 'off';
  w.disasterRate = 'off';
  sim.systems.push(new LifeSystem(rand), towns, new FireSystem(), monsters);
  const run = (days) => {
    for (let d = 0; d < days; d++) {
      for (let k = 0; k < 4; k++) for (const s of sim.systems) s.step?.(w, 0.25, sim);
      sim.tick();
    }
  };
  return { sim, towns, monsters, rand, run };
}

function town(w, rand, run, n = 40) {
  const c = w.width / 2;
  for (let k = 0; k < n; k++) spawnCreature(w, 'human', c - 10 + rand() * 2, c + rand() * 2, rand).age = 25 * 360;
  run(40);
  return w.settlements[0];
}

const humans = (w) => w.creatures.filter((c) => c.species === 'human').length;

test('fish keep to deep water, and the seas are stocked', () => {
  const w = land();
  const { monsters } = setup(w);
  assert.ok(!canBe(w, SPECIES.fish, w.width / 2, w.depth / 2), 'not on land');
  assert.ok(canBe(w, SPECIES.fish, 5, 5), 'in the sea');
  monsters.stockFish(w);
  const fish = w.creatures.filter((c) => c.species === 'fish');
  assert.ok(fish.length >= 6);
  assert.ok(fish.every((f) => w.height[Math.round(f.z) * w.width + Math.round(f.x)] < 0));
});

test('summoning makes a band, a horde or a single beast, and refuses the sea', () => {
  const w = land();
  const { sim, monsters } = setup(w);
  const c = w.width / 2;
  const band = monsters.summon(w, sim, 'goblin', c + 30, c);
  assert.ok(band.length >= 4);
  assert.ok(band.every((g) => g.band === band[0].band && g.hp === SPECIES.goblin.hp));
  const dragon = monsters.summon(w, sim, 'dragon', c - 30, c + 20);
  assert.equal(dragon.length, 1);
  assert.ok(dragon[0].name.length > 4);
  assert.ok(monsters.summon(w, sim, 'troll', 4, 4).refused, 'no troll in the sea');
  assert.ok(w.chronicle.some((e) => e.kind === 'monster' && e.text.includes('goblins made camp')));
  assert.ok(w.chronicle.some((e) => e.kind === 'monster' && e.text.includes(dragon[0].name)));
});

test('people run indoors from a monster, and the town sends fighters against it', () => {
  const w = land();
  const { sim, monsters, rand, run } = setup(w);
  const s = town(w, rand, run);
  const [troll] = monsters.summon(w, sim, 'troll', s.x + 3, s.z);
  run(2);
  const afraid = w.creatures.filter((c) => c.afraid > w.day - 3);
  assert.ok(afraid.length > 0, 'some are afraid');
  const fighters = w.creatures.filter((c) => c.task?.kind === 'defend' && c.task.foe === troll.id);
  assert.ok(fighters.length >= 3, `fighters went out (${fighters.length})`);
});

test('a troll can be brought down by enough fighters, and its death is told', () => {
  const w = land();
  const { sim, monsters, rand, run } = setup(w);
  const s = town(w, rand, run, 60);
  const [troll] = monsters.summon(w, sim, 'troll', s.x + 2, s.z);
  troll.hp = 3;
  run(60);
  assert.ok(!w.creatures.includes(troll), 'the troll is dead');
  assert.ok(w.chronicle.some((e) => e.kind === 'monster' && e.text.startsWith('A troll was slain')));
  // Its foes go back to their lives.
  run(3);
  assert.equal(w.creatures.filter((c) => c.task?.kind === 'defend').length, 0);
});

test('those killed by zombies rise as zombies', () => {
  const w = land();
  const { sim, monsters, rand, run } = setup(w);
  const c = w.width / 2;
  // Lone wanderers with no town to hide in or fight for them.
  for (let k = 0; k < 12; k++) spawnCreature(w, 'human', c + 20 + rand() * 3, c + rand() * 3, rand).age = 30 * 360;
  monsters.summon(w, sim, 'zombie', c + 21, c + 1);
  const names = new Set(w.creatures.filter((p) => p.species === 'human').map((p) => p.name));
  let risen = 0;
  for (let d = 0; d < 80; d++) {
    run(1);
    for (const p of w.creatures) if (p.species === 'human') p.pause = 2;
    risen = Math.max(risen, w.creatures.filter((z) => z.species === 'zombie' && names.has(z.name)).length);
  }
  assert.ok(risen > 0, 'the dead rose, with the names they had');
});

test('a dragon flies out from its lair against a town, burns it, and goes home', () => {
  const w = land();
  const { sim, monsters, rand, run } = setup(w);
  const s = town(w, rand, run, 50);
  const [dragon] = monsters.summon(w, sim, 'dragon', s.x + 55, s.z);
  dragon.next = w.day + 2;
  let raided = false;
  let fire = 0;
  sim.on((type) => {
    if (type === 'dragonfire') fire++;
  });
  for (let d = 0; d < 160 && !(raided && dragon.mode === 'sleep'); d++) {
    run(1);
    if (dragon.mode === 'raid') raided = true;
  }
  assert.ok(raided, 'it raided');
  assert.ok(fire > 0, 'it breathed fire');
  assert.ok(w.chronicle.some((e) => e.kind === 'monster' && e.text.startsWith(`The dragon ${dragon.name}`) && /burned|fell on/.test(e.text)));
});

test('a ghost is laid to rest in time, and monsters survive a save', () => {
  const w = land();
  const { sim, monsters, rand, run } = setup(w);
  const s = town(w, rand, run);
  const [ghost] = monsters.summon(w, sim, 'ghost', s.x + 4, s.z);
  assert.equal(ghost.haunt, s.id);
  const back = World.fromBytes(w.toBytes());
  const g2 = back.creatures.find((c) => c.id === ghost.id);
  assert.equal(g2.species, 'ghost');
  assert.equal(back.monsterRate, 'off');
  ghost.rest = 39.9;
  run(2);
  assert.ok(!w.creatures.includes(ghost));
  assert.ok(w.chronicle.some((e) => e.text.startsWith('The ghost') && e.text.includes('laid to rest')));
  assert.ok(humans(w) > 0);
});
