// The god powers. Each power says how it is used (a brush you hold, or a
// click that repeats while held) and what it does to the world. Powers change
// the world only through the sim modules; the view just shows the effects.
import { sculpt, flatten } from '../sim/terraform.js';
import { markLakes } from '../sim/worldgen.js';
import { strike, addRain } from '../sim/nature.js';
import { spawnCreature, killInRadius, walkable, SPECIES } from '../sim/life.js';
import { RACES } from '../sim/races.js';

const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  raise: svg('<path d="M2.5 20.5l6.5-9 3.5 4.5 2.5-3 6.5 7.5z"/><path d="M12 2.5v7M9 5.5l3-3 3 3"/>'),
  lower: svg('<path d="M2.5 12.5c2 6 17 6 19 0"/><path d="M2.5 12.5h3M18.5 12.5h3"/><path d="M12 2.5v8M9 7.5l3 3 3-3"/>'),
  flatten: svg('<path d="M3 18.5h18"/><path d="M5 14.5c2-3 4-3 7 0s5 3 7 0"/><path d="M8 4.5h8l-1 5H9z"/>'),
  rain: svg('<path d="M7 14.5a4 4 0 0 1 .3-8 5 5 0 0 1 9.6 1.6 3.4 3.4 0 0 1 .1 6.4z"/><path d="M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3"/>'),
  lightning: svg('<path d="M13.5 2.5L5.5 13.5h6l-1.5 8 8.5-11.5h-6z"/>'),
  smite: svg('<path d="M12 2.5v4M7 4l1.5 3M17 4l-1.5 3"/><circle cx="12" cy="14" r="5.5"/><circle cx="10" cy="13.5" r="1"/><circle cx="14" cy="13.5" r="1"/><path d="M10.5 17h3"/>'),
  human: svg('<circle cx="12" cy="5" r="2.5"/><path d="M12 8.5v6.5M7 11h10M8.5 21l3.5-6 3.5 6"/>'),
  elf: svg('<circle cx="12" cy="6" r="2.5"/><path d="M9.5 5l-3-2.5M14.5 5l3-2.5"/><path d="M12 9.5v6M8 12h8M9 21l3-5.5 3 5.5"/>'),
  dwarf: svg('<circle cx="12" cy="7" r="2.5"/><path d="M9.5 9c0 4 5 4 5 0"/><path d="M7 13h10M12 12v4M8 21l1.5-5h5L16 21"/>'),
  orc: svg('<path d="M8.5 5.5a3.5 3.5 0 0 1 7 0v1.5a3.5 3.5 0 0 1-7 0z"/><path d="M10 8.5v-1.5M14 8.5v-1.5"/><path d="M12 11v5M6 13l3-1h6l3 1M8.5 21l3.5-5 3.5 5"/>'),
  sheep: svg('<path d="M5 9.5a3 3 0 0 1 4-2.5 3 3 0 0 1 5 0 3 3 0 0 1 4 3 2.8 2.8 0 0 1-1 5.5H6a3 3 0 0 1-1-6z"/><circle cx="19.5" cy="9" r="1.8"/><path d="M8 15.5v4M14 15.5v4"/>'),
  deer: svg('<path d="M4.5 13.5h10.5l3-4"/><path d="M5.5 13.5v7M14 13.5v7M4.5 13.5l-1.5-2"/><circle cx="18.5" cy="8.5" r="1.5"/><path d="M17.5 7l-2-4.5M19.5 7l2-4.5M16 4.5h-2M21 4.5h1.5"/>'),
  wolf: svg('<path d="M3.5 14.5h11l4-3.5 1-4.5-2.5 2-2.5 2"/><path d="M4.5 14.5v6M13.5 14.5v6M3.5 14.5L2 11"/><path d="M18 7.5l.5-3 1.5 2.5"/>'),
};

function spawnPower(species, color, race = null) {
  const sp = SPECIES[species];
  const people = race && RACES[race];
  return {
    key: race ?? species,
    name: people ? people.plural : species === 'human' ? 'Humans' : sp.name,
    group: species === 'human' ? 'Peoples' : 'Animals',
    desc: people
      ? RACE_DESC[race]
      : species === 'human'
        ? 'Place people on the land. Those who meet make camp, gather food, build homes and, if they prosper, grow into villages.'
        : species === 'wolf'
          ? 'Wolves roam the wilds and hunt sheep and deer when hungry.'
          : `${sp.plural} graze, flee from wolves and slowly multiply.`,
    color,
    brush: { min: 0.5, max: 8, value: 1.5 },
    every: 0.12,
    apply(ctx, hit, size) {
      const { world, sim } = ctx;
      for (let k = 0; k < 6; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * size;
        const x = hit.x + Math.cos(a) * r;
        const z = hit.z + Math.sin(a) * r;
        if (!walkable(world, x, z)) continue;
        const c = spawnCreature(world, species, x, z, Math.random, { race: race ?? 'human' });
        if (!c) continue;
        ctx.effects.puff(x, ctx.heightAt(x, z), z, 0xfff3d0, 0.5, 0.6);
        if (species === 'human' && !world.chronicle.some((e) => e.kind === 'first-people')) {
          world.record('first-people', `${c.name} and the first people walked upon ${world.name}.`);
          sim.emit('chronicle');
        }
        return true;
      }
      ctx.refuse(`${people ? people.plural : sp.plural} cannot live there.`);
      return false;
    },
  };
}

const RACE_DESC = {
  elf: 'Place elves. Long-lived and slow to grow, they settle the forests, build white houses with green spires among the trees, and raise no walls. Old enemies of orcs.',
  dwarf: 'Place dwarves. Short, stout and long-lived, they settle hills and mountains, quarry stone like no one else, and build squat stone towns on a straight grid.',
  orc: 'Place orcs. Short-lived but quick to breed, they hunt the badlands and plains, live in hide yurts packed round their war fires, and ring their camps with spiked stakes.',
};

export const POWERS = [
  {
    key: 'raise',
    name: 'Raise Land',
    group: 'Shape',
    desc: 'Lift the ground. Hold to build hills, mountains, or new islands from the sea.',
    color: '#ffd98a',
    brush: { min: 2, max: 24, value: 7 },
    hold: true,
    apply(ctx, hit, size, dt) {
      const rect = sculpt(ctx.world, hit.x, hit.z, size, dt * (5 + size * 0.35));
      if (rect) ctx.sim.changed(rect.x0, rect.z0, rect.x1, rect.z1, 'height');
      return !!rect;
    },
    end(ctx) {
      markLakes(ctx.world);
    },
  },
  {
    key: 'lower',
    name: 'Lower Land',
    group: 'Shape',
    desc: 'Press the ground down. Hold to carve valleys, lakes and new seas.',
    color: '#8fd0ff',
    brush: { min: 2, max: 24, value: 7 },
    hold: true,
    apply(ctx, hit, size, dt) {
      const rect = sculpt(ctx.world, hit.x, hit.z, size, -dt * (5 + size * 0.35));
      if (rect) ctx.sim.changed(rect.x0, rect.z0, rect.x1, rect.z1, 'height');
      return !!rect;
    },
    end(ctx) {
      markLakes(ctx.world);
    },
  },
  {
    key: 'flatten',
    name: 'Flatten',
    group: 'Shape',
    desc: 'Smooth the ground toward its average height: plains, plateaus and building land.',
    color: '#e8d9b0',
    brush: { min: 2, max: 24, value: 6 },
    hold: true,
    apply(ctx, hit, size, dt) {
      const rect = flatten(ctx.world, hit.x, hit.z, size, dt * 2.5);
      if (rect) ctx.sim.changed(rect.x0, rect.z0, rect.x1, rect.z1, 'height');
      return !!rect;
    },
    end(ctx) {
      markLakes(ctx.world);
    },
  },
  {
    key: 'rain',
    name: 'Rain',
    group: 'Weather',
    desc: 'Gather a rain storm. Rain puts out fires, makes plants grow back faster, and in time turns dry land green.',
    color: '#9fc8ff',
    brush: { min: 4, max: 30, value: 10 },
    every: 0.3,
    apply(ctx, hit, size) {
      addRain(ctx.world, hit.x, hit.z, size, 40);
      return true;
    },
  },
  {
    key: 'lightning',
    name: 'Lightning',
    group: 'Weather',
    desc: 'Strike the ground. Kills whatever it hits and sets forests and grassland alight.',
    color: '#e6ecff',
    every: 0.4,
    apply(ctx, hit) {
      const x = hit.x + (Math.random() - 0.5) * 0.6;
      const z = hit.z + (Math.random() - 0.5) * 0.6;
      ctx.effects.lightning(x, z);
      strike(ctx.world, ctx.sim, x, z);
      return true;
    },
  },
  {
    key: 'smite',
    name: 'Smite',
    group: 'Destruction',
    desc: 'A shaft of divine light that ends every living thing under it.',
    color: '#ffb36b',
    brush: { min: 0.8, max: 10, value: 2 },
    every: 0.35,
    apply(ctx, hit, size) {
      ctx.effects.smite(hit.x, hit.z, size);
      killInRadius(ctx.world, ctx.sim, hit.x, hit.z, size, 'smitten');
      return true;
    },
  },
  spawnPower('human', '#ffe0a8'),
  spawnPower('human', '#d8f0c0', 'elf'),
  spawnPower('human', '#e8b890', 'dwarf'),
  spawnPower('human', '#a8c880', 'orc'),
  spawnPower('sheep', '#f5f0e6'),
  spawnPower('deer', '#d9a46a'),
  spawnPower('wolf', '#b9bcc4'),
];

export const POWER_BY_KEY = Object.fromEntries(POWERS.map((p) => [p.key, p]));

/** The default hotbar: nine slots. */
export const DEFAULT_HOTBAR = ['raise', 'lower', 'rain', 'lightning', 'smite', 'human', 'elf', 'dwarf', 'orc'];
