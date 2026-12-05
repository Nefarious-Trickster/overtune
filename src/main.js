// Genesis entry point: menus, the game lifecycle and the main loop.
import { WorldView } from './render/view.js';
import { Hud } from './ui/hud.js';
import { $, el, toast, feed, showModal, hideModal, topModal, cancelTopModal, askText, confirmBox } from './ui/dom.js';
import { World, WORLD_SIZES } from './sim/world.js';
import { generateWorld, resolveParams } from './sim/worldgen.js';
import { Simulation, describeDate } from './sim/simulation.js';
import { randomSeedString } from './sim/rng.js';
import { OVERLAYS } from './render/overlays.js';
import * as saves from './io/saves.js';
import { GodHand } from './ui/hotbar.js';
import { ChronicleBook } from './ui/chronicle.js';
import { versionOf } from './build.js';
import { LifeSystem } from './sim/life.js';
import { SettlementSystem } from './sim/settlements.js';
import { FireSystem, WeatherSystem, GrowthSystem, syncWind } from './sim/nature.js';
import { seedPeoples, passYears } from './sim/history.js';
import { DisasterSystem, RATE_NAMES } from './sim/disasters.js';
import { MonsterSystem } from './sim/monsters.js';
import { DAYS_PER_YEAR } from './sim/simulation.js';

const TITLE_SEED = 'raven-crown-7031';

const view = new WorldView($('view'));
const QUALITY_KEY = 'genesis.quality';
view.setQuality(localStorage.getItem(QUALITY_KEY) || 'high');
const hud = new Hud(view);

// Art that fails to load or draw is told on screen, not only in the console.
addEventListener('genesis:problem', (e) => toast(`${e.detail.what}${e.detail.reason ? ` (${e.detail.reason})` : ''}.`, { error: true, ms: 9000 }));
view.canvas.addEventListener('webglcontextlost', () => toast('The graphics stopped (the device ran short of graphics memory). Try Low graphics in Settings.', { error: true, ms: 12000 }));
const hand = new GodHand(view, () => (game.mode === 'playing' && !topModal() ? game : null));
hand.onUse = () => (game.unsaved = true);

const game = {
  mode: 'title', // 'title' | 'playing'
  world: null,
  sim: null,
  slotId: null,
  slotName: null,
  savedDay: null,
  unsaved: false,
  menuSpeed: null,
  lastSpeed: 1,
};

// ---------------------------------------------------------------- generation

let worker = null;
let jobId = 0;

function generate(params, onProgress) {
  return new Promise((resolve, reject) => {
    if (!worker) {
      try {
        worker = new Worker(new URL(`./sim/worldgen.worker.js?v=${versionOf('src/sim/worldgen.worker.js')}`, import.meta.url), { type: 'module' });
      } catch {
        worker = false;
      }
    }
    if (!worker) {
      // No module workers: generate on this thread.
      setTimeout(() => {
        try {
          resolve(generateWorld(params, onProgress));
        } catch (e) {
          reject(e);
        }
      }, 30);
      return;
    }
    const id = ++jobId;
    const onMessage = (e) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') onProgress(m.fraction, m.label);
      else {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        if (m.type === 'done') resolve(World.fromMessage(m.world));
        else reject(new Error(m.message));
      }
    };
    const onError = (e) => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      worker.terminate();
      worker = false;
      e.preventDefault?.();
      // Fall back to the main thread.
      try {
        resolve(generateWorld(params, onProgress));
      } catch (err) {
        reject(err);
      }
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({ id, params });
  });
}

function showLoading(title) {
  $('loading-title').textContent = title;
  $('loading-fill').style.width = '0%';
  $('loading-label').innerHTML = '&nbsp;';
  $('loading').hidden = false;
}

function setLoading(fraction, label) {
  $('loading-fill').style.width = `${Math.round(fraction * 100)}%`;
  if (label) $('loading-label').textContent = `${label}…`;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// ---------------------------------------------------------------- title

async function showTitle() {
  game.mode = 'title';
  hand.select(null);
  game.world = null;
  game.sim = null;
  game.slotId = null;
  document.body.classList.add('at-title');
  $('title').hidden = false;
  $('hud').hidden = true;
  view.setOverlay(null);
  refreshContinue();
  if (!showTitle.world) {
    showTitle.world = await generate({ seed: TITLE_SEED, size: 'small', mode: 'random', name: 'Genesis' }, () => {});
  }
  if (game.mode !== 'title') return;
  view.setWorld(showTitle.world, { x: 128, z: 140, dist: 120, yaw: 0.6, pitch: 0.5 });
  view.controls.enabled = false;
}

async function refreshContinue() {
  try {
    const slots = await saves.listSlots();
    const btn = $('btn-continue');
    btn.hidden = !slots.length;
    if (slots.length) {
      $('continue-name').textContent = `${slots[0].name} · ${describeDate(slots[0].day).text}`;
      btn.onclick = () => loadFromSlot(slots[0].id);
    }
  } catch {
    $('btn-continue').hidden = true;
  }
}

// ---------------------------------------------------------------- new world

const sizeSeg = $('nw-size');
WORLD_SIZES.forEach((s, i) => {
  sizeSeg.append(el('label', {},
    el('input', { type: 'radio', name: 'size', value: s.key, checked: i === 1 }),
    el('b', {}, s.name), el('small', {}, `${s.cells} × ${s.cells}`)));
});

function syncNewWorldForm() {
  const f = new FormData($('new-form'));
  const mode = f.get('mode');
  // An empty sea has nowhere for history to happen.
  $('nw-history-row').classList.toggle('disabled', mode === 'blank');
  $('nw-peoples-row').classList.toggle('disabled', mode === 'blank' || f.get('history') === '0');
  $('nw-sliders').classList.toggle('disabled', mode !== 'custom');
  $('nw-seed-row').classList.toggle('disabled', mode === 'blank');
  $('nw-seed').disabled = mode === 'blank';
  $('nw-dice').disabled = mode === 'blank';
}

$('new-form').addEventListener('change', syncNewWorldForm);
$('nw-dice').onclick = () => ($('nw-seed').value = randomSeedString());

function openNewWorld() {
  $('nw-seed').value = randomSeedString();
  syncNewWorldForm();
  showModal('new-world');
}

$('new-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const params = {
    name: $('nw-name').value.trim() || 'Unnamed World',
    seed: $('nw-seed').value.trim() || randomSeedString(),
    size: f.get('size'),
    mode: f.get('mode'),
    land: $('nw-land').value / 100,
    mountains: $('nw-mountains').value / 100,
    climate: $('nw-climate').value / 100,
  };
  const years = params.mode === 'blank' ? 0 : +f.get('history');
  const disasterRate = f.get('disasters') ?? 'normal';
  const monsterRate = f.get('monsters') ?? 'normal';
  const races = f.getAll('race');
  if (!(await leaveCurrentWorld())) return;
  hideModal('new-world');
  hideModal('pause');
  showLoading(params.mode === 'blank' ? 'Filling the sea' : 'Shaping the world');
  try {
    const world = await generate(resolveParams(params), setLoading);
    world.disasterRate = disasterRate;
    world.monsterRate = monsterRate;
    if (years > 0 && races.length) {
      // Peoples first, then the years run on before the player sees it.
      seedPeoples(world, races);
      world.record('settlement', `The first peoples came to ${world.name}.`);
      await runHistory(world, years);
    }
    setLoading(1, 'Laying the ground');
    await nextFrame();
    startGame(world, { slotId: null, isNew: true });
  } catch (err) {
    console.error(err);
    toast(`The world could not be made: ${err.message}`, { error: true, ms: 6000 });
  } finally {
    $('loading').hidden = true;
  }
});

// ---------------------------------------------------------------- game

/** A simulation of a world with every system running. */
function makeSim(world) {
  const sim = new Simulation(world);
  sim.systems.push(new LifeSystem(), new SettlementSystem(), new FireSystem(), new WeatherSystem(), new GrowthSystem(), new DisasterSystem(), new MonsterSystem());
  return sim;
}

/**
 * Run years quickly behind the loading screen, with a way to stop. Uses the game's own
 * simulation when given one. Resolves to the days run.
 */
async function runHistory(world, years, sim = makeSim(world)) {
  const was = game.mode;
  game.mode = 'history';
  const from = describeDate(world.day).year;
  showLoading('Years passing');
  let stop = false;
  const btn = $('loading-stop');
  btn.hidden = false;
  btn.onclick = () => {
    stop = true;
    btn.disabled = true;
    btn.textContent = 'Stopping…';
  };
  const humans = () => world.creatures.reduce((n, c) => n + (c.species === 'human' ? 1 : 0), 0);
  try {
    return await passYears(sim, years, {
      shouldStop: () => stop,
      onProgress: (done, total) => {
        const year = from + Math.floor(done / DAYS_PER_YEAR);
        const places = world.settlements.filter((s) => s.tier !== 'ruin').length;
        setLoading(done / total, `Year ${year} · ${humans().toLocaleString()} people · ${places} ${places === 1 ? 'settlement' : 'settlements'}`);
      },
    });
  } finally {
    btn.hidden = true;
    btn.disabled = false;
    btn.textContent = 'Stop here';
    game.mode = was;
  }
}

/** From the pause menu: let years pass in the world being played. */
$('years-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (game.mode !== 'playing') return;
  const years = +new FormData(e.target).get('years');
  const world = game.world;
  hideModal('years');
  hideModal('pause');
  const speed = game.sim.speedIndex;
  game.sim.setSpeed(0);
  if ($('years-seed').checked && !world.creatures.some((c) => c.species === 'human')) {
    seedPeoples(world, ['human', 'elf', 'dwarf', 'orc']);
    world.record('settlement', 'New peoples came to the land.');
  }
  const camera = view.controls.getState();
  try {
    const days = await runHistory(world, years, game.sim);
    setLoading(1, 'Laying the ground');
    await nextFrame();
    // Roads, fields, cleared woods and new towns: draw the world afresh.
    view.setWorld(world, camera);
    game.chronicleSeen = world.chronicle.length;
    toast(`${Math.round(days / DAYS_PER_YEAR)} years have passed. It is now ${describeDate(world.day).text}.`);
  } finally {
    $('loading').hidden = true;
    game.sim.setSpeed(speed || game.lastSpeed);
  }
});

function startGame(world, { slotId = null, slotName = null, camera = null, isNew = false } = {}) {
  game.mode = 'playing';
  game.world = world;
  game.sim = makeSim(world);
  syncWind(world);
  game.slotId = slotId;
  game.slotName = slotName;
  game.savedDay = slotId ? world.day : null;
  game.unsaved = !slotId;
  game.menuSpeed = null;
  game.lastSpeed = 1;
  document.body.classList.remove('at-title');
  $('title').hidden = true;
  $('hud').hidden = false;
  view.setWorld(world, camera);
  view.controls.enabled = true;
  hud.attach(game.sim);
  hand.select(null);
  game.sim.on((type, data) => {
    if (type === 'speed' && game.sim.speedIndex > 0) game.lastSpeed = game.sim.speedIndex;
    else if (type === 'cells') view.markChanged(data);
    else if (type === 'death') onDeath(data);
    else if (type === 'settlement') view.settlements.dirty = true;
    else if (type === 'chronicle') onChronicle();
    else if (type === 'disaster' && !world.hurry) onDisaster(data);
    else if (type === 'dragonfire' && !world.hurry) onDragonFire(data);
    else if (type === 'season') {
      // Fields change colour and crop with the farming year.
      for (const st of world.settlements) for (const f of st.fields) view.markChanged({ x0: f.x, z0: f.z, x1: f.x + 3, z1: f.z + 3, what: 'surface' });
    }
  });
  game.chronicleSeen = world.chronicle.length;
  if (isNew) {
    const last = world.chronicle[world.chronicle.length - 1];
    if (last) feed(last.text);
  }
  hud.showHint('W A S D to move · Wheel to zoom · Right-drag to pan · Middle-drag to rotate · Esc for menu', 7000);
  clearTimeout(game.hintTimer);
  game.hintTimer = setTimeout(() => {
    if (game.mode === 'playing') hud.showHint('Press 1–9 for a power, then click the land · P for all powers · Right-click puts it down');
  }, 7600);
  $('view').focus();
}

/** Show what a disaster does: the view only draws, the sim has done the rest. */
function onDisaster(d) {
  const fx = view.effects;
  const cam = view.controls.cur;
  const near = Math.max(0, 1 - Math.hypot(d.x - cam.x, d.z - cam.z) / 260);
  switch (d.kind) {
    case 'smash':
      fx.dust(d.ruins ?? []);
      break;
    case 'shake':
      view.controls.shake(d.strength * near * 1.4);
      fx.dust(d.ruins ?? []);
      break;
    case 'strike':
      fx.lightning(d.x, d.z);
      break;
    case 'incoming':
      fx.meteor(d.x, d.z, d.r);
      break;
    case 'erupting':
      fx.plume(d.x, d.z);
      if (d.day < 3) view.controls.shake(0.4 * near);
      break;
    case 'water':
      fx.water(d.id, d.x, d.z, d.r, d.level);
      break;
    case 'flood':
    case 'tsunami':
      if (d.phase === 'end') fx.dryUp(d.id);
      break;
  }
}

/** A dragon breathes fire on a roof: from where it is drawn, in the air. */
function onDragonFire(d) {
  const c = game.world.creatures.find((o) => o.id === d.id);
  if (!c) return;
  const alt = view.creatures?.track.get(c.id)?.alt ?? 4;
  view.effects.breath(c.x, view.data.heightAt(c.x, c.z) + alt + 0.8, c.z, d.x, d.z);
}

/** Chronicle events worth a line in the feed, and those that are bad news. */
const FEED_KINDS = new Set(['settlement', 'village', 'growth', 'building', 'famine', 'ruin', 'disaster', 'leader', 'kingdom', 'war', 'monster']);
const BAD_KINDS = new Set(['famine', 'ruin', 'disaster', 'war', 'monster']);

/** Tell the player about new events in the chronicle. */
function onChronicle() {
  const list = game.world.chronicle;
  for (let k = Math.max(game.chronicleSeen ?? 0, list.length - 3); k < list.length; k++) {
    const e = list[k];
    if (FEED_KINDS.has(e.kind)) feed(e.text, { bad: BAD_KINDS.has(e.kind) });
  }
  game.chronicleSeen = list.length;
}

function onDeath({ creature: c, cause }) {
  const cam = view.camera.position;
  view.creatures?.die(c, cause);
  if ((cause === 'drowned' || cause === 'burned' || cause === 'lightning') && (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2 < 220 * 220) {
    const color = cause === 'burned' || cause === 'lightning' ? 0x3a3430 : cause === 'drowned' ? 0xbfe3ff : 0xf0e6d2;
    view.effects.puff(c.x, Math.max(0, view.data.heightAt(c.x, c.z)), c.z, color, 0.55, 0.7);
  }
  if (c.species === 'human' && cause === 'smitten') game.world.record('death', `${c.name} was smitten by the gods.`);
}

function isDirty() {
  return game.mode === 'playing' && (game.unsaved || game.world.day !== game.savedDay);
}

/** Ask before throwing away unsaved progress. Resolves true to continue. */
async function leaveCurrentWorld() {
  if (!isDirty()) return true;
  return confirmBox('Leave this world?', `${game.world.name} has changes that are not saved. They will be lost.`, 'Leave without saving');
}

async function save(asNew = false) {
  if (game.mode !== 'playing') return;
  const w = game.world;
  let id = asNew ? null : game.slotId;
  let name = game.slotName || w.name;
  if (!id) {
    const typed = await askText('Save World', 'Name this save.', name, 'Save');
    if (!typed) return;
    name = typed;
  }
  try {
    const meta = await saves.saveSlot(w, {
      id,
      name,
      thumb: hud.minimap.thumbnail(),
      extra: { camera: view.controls.getState() },
    });
    game.slotId = meta.id;
    game.slotName = meta.name;
    game.savedDay = w.day;
    game.unsaved = false;
    toast(`Saved “${meta.name}”`);
  } catch (err) {
    console.error(err);
    toast(`Saving failed: ${err.message}. Try exporting to a file instead.`, { error: true, ms: 7000 });
  }
}

async function exportCurrent() {
  if (game.mode !== 'playing') return;
  try {
    const name = await saves.exportWorld(game.world);
    toast(`Exported ${name}`);
  } catch (err) {
    toast(`Export failed: ${err.message}`, { error: true });
  }
}

async function loadFromSlot(id) {
  if (!(await leaveCurrentWorld())) return;
  hideModal('load');
  hideModal('pause');
  showLoading('Remembering the world');
  setLoading(0.4, 'Reading the chronicle');
  try {
    const { world, meta } = await saves.loadSlot(id);
    setLoading(0.9, 'Laying the ground');
    await nextFrame();
    startGame(world, { slotId: meta.id, slotName: meta.name, camera: meta.extra?.camera });
    toast(`Loaded “${meta.name}”`);
  } catch (err) {
    console.error(err);
    toast(`Could not load that world: ${err.message}`, { error: true, ms: 6000 });
  } finally {
    $('loading').hidden = true;
  }
}

async function openLoad() {
  const list = $('slot-list');
  list.replaceChildren();
  let slots = [];
  try {
    slots = await saves.listSlots();
  } catch (err) {
    toast(`Saved worlds are unavailable: ${err.message}`, { error: true });
  }
  $('slot-empty').hidden = slots.length > 0;
  for (const s of slots) {
    const when = new Date(s.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const size = WORLD_SIZES.find((z) => z.cells === s.cells)?.name ?? `${s.cells}`;
    list.append(el('li', {},
      s.thumb ? el('img', { src: s.thumb, alt: '' }) : el('div', { class: 'noimg' }),
      el('div', {}, el('b', {}, s.name), el('small', {}, `${describeDate(s.day).text} · ${size} · saved ${when}`)),
      el('div', { class: 'acts' },
        el('button', { class: 'primary', onclick: () => loadFromSlot(s.id) }, 'Load'),
        el('button', {
          class: 'danger', title: 'Delete this save',
          onclick: async () => {
            const ok = await confirmBox('Delete save?', `“${s.name}” will be deleted from this browser. This cannot be undone.`, 'Delete');
            if (!ok) return;
            await saves.deleteSlot(s.id);
            if (game.slotId === s.id) {
              game.slotId = null;
              game.unsaved = true;
            }
            hideModal('load');
            openLoad();
            refreshContinue();
          },
        }, 'Delete'))));
  }
  showModal('load');
}

$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (!(await leaveCurrentWorld())) return;
  hideModal('load');
  hideModal('pause');
  showLoading('Opening the world');
  setLoading(0.5, 'Reading the file');
  try {
    const world = await saves.importWorldFile(file);
    await nextFrame();
    startGame(world, { slotId: null });
    toast(`Imported ${world.name}. Save it to keep it in your worlds.`, { ms: 5000 });
  } catch (err) {
    console.error(err);
    toast(`That file could not be opened: ${err.message}`, { error: true, ms: 6000 });
  } finally {
    $('loading').hidden = true;
  }
});

// ---------------------------------------------------------------- pause menu

function openPause() {
  if (game.mode !== 'playing') return;
  game.menuSpeed = game.sim.speedIndex;
  game.sim.setSpeed(0);
  $('p-save').textContent = game.slotId ? `Save “${game.slotName}”` : 'Save';
  showModal('pause');
}

function closePause() {
  hideModal('pause');
  if (game.menuSpeed != null && game.sim) game.sim.setSpeed(game.menuSpeed);
  game.menuSpeed = null;
}

$('p-resume').onclick = closePause;
$('p-save').onclick = () => save(false);
$('p-save-as').onclick = () => save(true);
$('p-export').onclick = exportCurrent;
$('p-load').onclick = openLoad;
$('p-years').onclick = () => {
  $('years-seed').closest('label').hidden = game.world.creatures.some((c) => c.species === 'human');
  showModal('years');
};
$('p-controls').onclick = () => showModal('controls');
$('p-settings').onclick = openSettings;
$('p-quit').onclick = async () => {
  if (!(await leaveCurrentWorld())) return;
  hideModal('pause');
  game.menuSpeed = null;
  showTitle();
};
$('hud-menu').onclick = openPause;
const book = new ChronicleBook();
function openBook() {
  if (game.mode !== 'playing') return;
  book.open(game.world);
  showModal('chronicle');
}
$('hud-book').onclick = openBook;
$('p-book').onclick = openBook;

// ---------------------------------------------------------------- title buttons and modals

$('btn-new').onclick = openNewWorld;
$('btn-load').onclick = openLoad;
$('btn-controls').onclick = () => showModal('controls');
$('btn-settings').onclick = openSettings;

function openSettings() {
  for (const r of document.querySelectorAll('#set-quality input')) r.checked = r.value === view.qualityKey;
  const w = game.mode === 'playing' ? game.world : null;
  $('set-disasters-row').classList.toggle('disabled', !w);
  for (const r of document.querySelectorAll('#set-disasters input')) {
    r.checked = r.value === (w?.disasterRate ?? 'normal');
    r.disabled = !w;
  }
  $('set-monsters-row').classList.toggle('disabled', !w);
  for (const r of document.querySelectorAll('#set-monsters input')) {
    r.checked = r.value === (w?.monsterRate ?? 'normal');
    r.disabled = !w;
  }
  showModal('settings');
}
for (const r of document.querySelectorAll('#set-disasters input')) {
  r.addEventListener('change', () => {
    if (!r.checked || !game.world) return;
    game.world.disasterRate = r.value;
    toast(`Disasters: ${RATE_NAMES[r.value]}`);
  });
}
for (const r of document.querySelectorAll('#set-monsters input')) {
  r.addEventListener('change', () => {
    if (!r.checked || !game.world) return;
    game.world.monsterRate = r.value;
    toast(`Monsters: ${RATE_NAMES[r.value]}`);
  });
}
for (const r of document.querySelectorAll('#set-quality input')) {
  r.addEventListener('change', () => {
    if (!r.checked) return;
    view.setQuality(r.value);
    localStorage.setItem(QUALITY_KEY, r.value);
    toast(`Graphics: ${r.value[0].toUpperCase()}${r.value.slice(1)}`);
  });
}
for (const b of document.querySelectorAll('[data-close]')) {
  b.addEventListener('click', () => hideModal(b.closest('.modal').id));
}

// ---------------------------------------------------------------- keyboard

window.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
  if (e.code === 'Escape') {
    if (!$('loading').hidden) return;
    if (hand.selected && !topModal()) {
      hand.select(null);
      e.preventDefault();
      return;
    }
    if (topModal() === 'pause') closePause();
    else if (!cancelTopModal()) openPause();
    e.preventDefault();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
    e.preventDefault();
    if (game.mode === 'playing' && !topModal()) save(false);
    return;
  }
  if (!typing && game.mode === 'playing' && hand.onKey(e)) {
    e.preventDefault();
    return;
  }
  if (typing || topModal() || game.mode !== 'playing') return;
  const sim = game.sim;
  switch (e.code) {
    case 'Space':
      e.preventDefault();
      sim.setSpeed(sim.speedIndex === 0 ? game.lastSpeed : 0);
      break;
    case 'Comma':
      sim.setSpeed(sim.speedIndex - 1);
      break;
    case 'Period':
      sim.setSpeed(sim.speedIndex + 1);
      break;
    case 'F3':
      e.preventDefault();
      hud.toggleDebug();
      break;
    case 'KeyC':
      if (!e.ctrlKey && !e.metaKey) openBook();
      break;
    case 'Slash':
      if (e.shiftKey) showModal('controls');
      break;
    default: {
      const o = OVERLAYS.find((x) => `Key${x.hotkey}` === e.code);
      if (o && !e.ctrlKey && !e.metaKey && !e.altKey) hud.toggleOverlay(o.key);
    }
  }
});

window.addEventListener('beforeunload', (e) => {
  if (isDirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------------------------------------------------------------- main loop

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (game.mode === 'history') {
    // Years are passing behind the loading screen: nothing to draw.
    requestAnimationFrame(frame);
    return;
  }
  if (game.mode === 'playing' && game.sim) {
    game.sim.update(dt);
    view.update(dt);
    hand.update(dt);
    hud.update(dt);
  } else if (view.world) {
    view.controls.goal.yaw += dt * 0.035;
    view.update(dt);
  }
  view.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// For debugging and automated checks.
window.genesis = { game, view, hud, saves };

showTitle();
