// In-world HUD: date and time controls, overlays and legend, the cell inspector,
// minimap, hints and debug stats.
import { $, el } from './dom.js';
import { Minimap } from './minimap.js';
import { OVERLAYS } from '../render/overlays.js';
import { SPEEDS, describeDate } from '../sim/simulation.js';
import { BIOMES, METRES_PER_UNIT, tempToCelsius } from '../sim/biomes.js';
import { Surface } from '../sim/world.js';
import { SPECIES, MONSTERS, populationCounts } from '../sim/life.js';
import { BUILDINGS, TIERS, Tier, buildingAt, settlementAt, settlementById, describeTask, housing, growthNeeds, isTended, rankOf } from '../sim/settlements.js';
import { realmName, rulerTitle, crownOf } from '../sim/realms.js';
import { warsOf } from '../sim/war.js';
import { DAYS_PER_YEAR } from '../sim/simulation.js';
import { RACES, raceOf, opinion, moodOf, describeTraits } from '../sim/races.js';

const COMPASS = ['easterly', 'south-easterly', 'southerly', 'south-westerly', 'westerly', 'north-westerly', 'northerly', 'north-easterly'];

/** "Breezy westerly": how strong the wind is and where it blows from. */
function windWords(wind) {
  if (!wind) return '';
  // The wind is named for where it comes from: blowing east means a westerly. North is -z.
  const from = Math.atan2(-Math.sin(wind.a), -Math.cos(wind.a));
  const k = (Math.round((from / (Math.PI * 2)) * 8) + 8) % 8;
  const strength = wind.s < 0.2 ? 'Calm' : wind.s < 0.45 ? 'Light' : wind.s < 0.7 ? 'Breezy' : wind.s < 0.88 ? 'Windy' : 'Stormy';
  return wind.s < 0.2 ? 'Calm' : `${strength} ${COMPASS[k]}`;
}

const SPEED_ICONS = ['❚❚', '▶', '▶▶', '▶▶▶'];

function floraWord(f, biome) {
  if (f < 0.04) return 'Bare';
  if (f < 0.2) return 'Sparse';
  if (f < 0.55) return biome === 'Swamp' ? 'Overgrown' : 'Scattered woods';
  return 'Dense woods';
}

export class Hud {
  constructor(view) {
    this.view = view;
    this.sim = null;
    this.minimap = new Minimap($('minimap'));
    this.mouse = { x: -1, y: -1, inside: false };
    this.debug = false;
    this.lastDate = '';
    this.frames = 0;
    this.fpsTime = 0;
    this.fps = 0;

    const speeds = $('speeds');
    SPEEDS.forEach((s, i) => {
      speeds.append(el('button', { 'data-i': i, title: `${s.name}${i === 0 ? ' (Space)' : ''}`, onclick: () => this.sim?.setSpeed(i) }, SPEED_ICONS[i]));
    });

    const ov = $('ov-buttons');
    for (const o of OVERLAYS) {
      ov.append(el('button', { 'data-k': o.key, title: `${o.name} overlay (${o.hotkey})`, onclick: () => this.toggleOverlay(o.key) },
        o.name, el('kbd', {}, o.hotkey)));
    }

    const canvas = view.canvas;
    canvas.addEventListener('pointermove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.inside = true;
    });
    canvas.addEventListener('pointerleave', () => (this.mouse.inside = false));
  }

  attach(sim) {
    this.sim = sim;
    this.lastDate = '';
    this.refreshSpeed();
    sim.on((type) => {
      if (type === 'speed') this.refreshSpeed();
    });
    $('hud-name').textContent = sim.world.name;
    this.minimap.setWorld(this.view);
    if (this.view.overlayKey) this.minimap.setWorld(this.view, this.view.overlayTex);
    this.refreshOverlay();
  }

  refreshSpeed() {
    const i = this.sim?.speedIndex ?? 0;
    for (const b of $('speeds').children) b.classList.toggle('on', Number(b.dataset.i) === i);
  }

  toggleOverlay(key) {
    const next = this.view.overlayKey === key ? null : key;
    this.view.setOverlay(next);
    this.minimap.setWorld(this.view, this.view.overlayTex);
    this.refreshOverlay();
  }

  refreshOverlay() {
    const key = this.view.overlayKey;
    for (const b of $('ov-buttons').children) b.classList.toggle('on', b.dataset.k === key);
    const legend = $('legend');
    legend.replaceChildren();
    const o = OVERLAYS.find((x) => x.key === key);
    legend.hidden = !o;
    if (o) {
      for (const item of o.legend()) {
        legend.append(el('span', {}, el('i', { style: `background:${item.color}` }), item.label));
      }
    }
  }

  showHint(text, ms = 9000) {
    const h = $('hint');
    h.textContent = text;
    h.classList.remove('gone');
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => h.classList.add('gone'), ms);
  }

  toggleDebug() {
    this.debug = !this.debug;
    $('debug').hidden = !this.debug;
  }

  update(dt) {
    const w = this.view.world;
    if (!w || !this.sim) return;
    const date = `${describeDate(w.day).text}${w.era ? ` · ${w.era}` : ''} · ${windWords(w.wind)}`;
    if (date !== this.lastDate) {
      $('hud-date').textContent = date;
      this.lastDate = date;
    }
    this.mapTimer = (this.mapTimer ?? 0) - dt;
    if (this.view.mapDirty && this.mapTimer <= 0) {
      // Land changed: redraw the minimap and any overlay, at most twice a second.
      this.view.mapDirty = false;
      this.mapTimer = 0.5;
      if (this.view.overlayKey) this.view.setOverlay(this.view.overlayKey);
      this.minimap.setWorld(this.view, this.view.overlayTex);
    }
    this.minimap.draw();
    this.updateInspect();

    this.frames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsTime);
      this.frames = 0;
      this.fpsTime = 0;
      const counts = populationCounts(w);
      const people = counts.human;
      const animals = counts.sheep + counts.deer + counts.wolf + counts.fish;
      const monsters = MONSTERS.reduce((n, k) => n + counts[k], 0);
      const places = w.settlements.filter((st) => st.settled && st.tier !== Tier.RUIN).length;
      const parts = [];
      if (people || animals) parts.push(`${people} ${people === 1 ? 'person' : 'people'}`);
      if (places) parts.push(`${places} ${places === 1 ? 'settlement' : 'settlements'}`);
      if (people || animals) parts.push(`${animals} ${animals === 1 ? 'animal' : 'animals'}`);
      if (monsters) parts.push(`${monsters} ${monsters === 1 ? 'monster' : 'monsters'}`);
      $('hud-pop').textContent = parts.join(' · ');
      if (this.debug) {
        const s = this.view.stats();
        const c = this.view.controls.cur;
        $('debug').textContent =
          `${this.fps} fps\ndraw calls ${s.calls}\ntriangles ${(s.triangles / 1000).toFixed(0)}k\nchunks ${s.chunks} · plant chunks ${s.plants}\ncreatures ${s.creatures} · fires ${w.fires.size} · storms ${w.storms.length}\ngraphics ${s.quality}\n` +
          `cam ${c.x.toFixed(0)},${c.z.toFixed(0)} zoom ${c.dist.toFixed(0)}\nday ${w.day}`;
      }
    }
  }

  /** A building and the settlement it belongs to. */
  showSettlement(box, s, b) {
    const def = BUILDINGS[b.type];
    const ruin = s.tier === Tier.RUIN;
    const w = this.view.world;
    const stage = TIERS[s.tier];
    const kind = ruin ? `ruined ${(TIERS[s.was]?.name ?? 'camp').toLowerCase()}` : stage.name.toLowerCase();
    const rows = [[ruin ? 'Ruin of' : 'Part of', `${s.name} (${kind})`]];
    if (!ruin) rows.push(['Age', stage.era]);
    if (b.built < 1) rows.push(['Building', `${Math.round(b.built * 100)}% done`]);
    else if (b.burning) rows.push(['Fire', 'Burning!']);
    else if (!ruin && def.staff) rows.push(['In use', isTended(w, b) ? 'Yes' : 'Idle: nobody working here']);
    if (!ruin && def.about) rows.push(['Does', def.about]);
    if (ruin) {
      rows.push(['Abandoned', `Year ${Math.floor(s.ruined / DAYS_PER_YEAR) + 1}`]);
      rows.push(['Once home to', `${s.peak} people`]);
    } else {
      const chief = w.creatures.find((c) => c.id === s.leader);
      const race = raceOf(s);
      rows.push(['People', `${s.pop} ${s.pop === 1 ? race.name.toLowerCase() : race.plural.toLowerCase()}, ${housing(s)} homes`]);
      const rank = rankOf(s);
      if (rank >= 5) rows.push(['Realm', s.realm ?? realmName(s)]);
      if (chief) {
        const ruling = s.ruler?.id === chief.id;
        const traits = ruling ? describeTraits(s.ruler.traits) : '';
        const title = (ruling && rulerTitle(s, rank)) || stage.title;
        const name = ruling ? s.ruler.regnal ?? chief.name : chief.name;
        rows.push([title, `${name}${ruling && s.ruler.house && rank >= 3 ? ` of the House of ${s.ruler.house}` : ''}${traits ? `, ${traits}` : ''}`]);
      }
      const byId = (id) => settlementById(w, id);
      const wars = warsOf(w, s, byId);
      if (wars.length) {
        const top = crownOf(w, s, byId);
        rows.push(['At war with', wars.map((x) => {
          const foe = byId(x.a === top.id ? x.b : x.a);
          return foe ? (rankOf(foe) >= 5 ? `the ${foe.realm ?? realmName(foe)}` : foe.name) : 'a fallen foe';
        }).join(', ')]);
      }
      // How this people feels about the others it shares the world with.
      const others = new Set(w.settlements.filter((o) => o.settled && o.tier !== Tier.RUIN).map((o) => o.race ?? 'human'));
      others.delete(race.key);
      if (others.size) rows.push(['Toward others', [...others].map((r) => `${RACES[r].plural} ${moodOf(opinion(w, race.key, r))}`).join(', ')]);
      const days = s.food / Math.max(1, s.pop);
      rows.push(['Food', s.famine ? 'None: famine' : days > 300 ? 'Plenty' : days > 90 ? 'Enough' : days > 30 ? 'Running low' : 'Almost gone']);
      rows.push(['Wood', String(Math.floor(s.wood))]);
      if (stage.stoneCap) rows.push(['Stone', String(Math.floor(s.stone))]);
      if (s.fields.length) rows.push(['Fields', String(s.fields.length)]);
      if (s.faith) rows.push(['Faith', s.faith >= 6 ? 'Devout' : s.faith >= 3 ? 'Strong' : 'Some']);
      if (s.traded) rows.push(['Trade', `${s.traded} goods last month`]);
      const liege = s.liege ? settlementById(w, s.liege) : null;
      if (liege) rows.push(['Sworn to', `${rankOf(liege) >= 5 ? `the ${liege.realm ?? realmName(liege)}` : liege.name}${s.paid ? `, paying ${s.paid} a month` : ''}`]);
      if (s.vassals) rows.push(['Rules', `${s.vassals} settlements, ${s.realmPop ?? s.pop} people in all`]);
      if (b.type === 'castle') rows.push(['Castle', `${['', 'A small', 'A strong', 'A great', 'A mighty', 'A royal'][b.level ?? 1]} castle${b.upgrade ? `, being enlarged (${Math.round(b.upgrade.built * 100)}%)` : ''}`]);
      if (s.wants && BUILDINGS[s.wants]) rows.push(['Saving for', BUILDINGS[s.wants].name.toLowerCase()]);
      const next = growthNeeds(s);
      if (next) rows.push([`To become a ${TIERS[next.tier].name.toLowerCase()}`, next.missing.length ? `needs ${next.missing.join(', ')}` : 'ready']);
    }
    rows.push(['Founded', `Year ${Math.floor(s.founded / DAYS_PER_YEAR) + 1}`]);
    const title = def.name;
    const key = `b${s.id}:${title}` + rows.map((r) => r.join(':')).join('|');
    if (key !== this.inspectKey) {
      this.inspectKey = key;
      box.replaceChildren(el('h3', {}, title), el('dl', {}, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
    }
    box.hidden = false;
  }

  updateInspect() {
    const box = $('inspect');
    if (!this.mouse.inside || this.view.controls.dragging) {
      box.hidden = true;
      return;
    }
    const hit = this.view.pick(this.mouse.x, this.mouse.y);
    if (!hit || hit.outside) {
      box.hidden = true;
      return;
    }
    const w = this.view.world;
    // A creature under the cursor takes precedence over the ground.
    let near = null;
    let nd = 0.8;
    for (const c of w.creatures) {
      const d = Math.hypot(c.x - hit.x, c.z - hit.z);
      if (d < nd) {
        nd = d;
        near = c;
      }
    }
    if (near) {
      const sp = SPECIES[near.species];
      const years = Math.floor(near.age / DAYS_PER_YEAR);
      let doing = describeTask(near) ?? ({ wander: 'Wandering', flee: 'Fleeing', chase: 'Hunting' }[near.state] ?? 'Resting');
      if (sp.monster) doing = monsterDoing(w, near, doing);
      const rows = [['Kind', near.species === 'human' ? raceOf(near).name : sp.name], ['Age', years < 1 ? 'Newborn' : `${years} ${years === 1 ? 'year' : 'years'}`], ['Doing', near.pause > 0 && !near.task ? 'Resting' : doing]];
      if (near.species === 'human') {
        const home = near.home ? settlementById(w, near.home) : null;
        rows.splice(1, 0, ['Home', home ? home.name : 'None, wandering']);
        if (home && home.leader === near.id) rows.splice(2, 0, ['Rank', TIERS[home.tier]?.title ?? 'Elder']);
      }
      if (sp.hunter) rows.push(['Hunger', near.hunger > 40 ? 'Starving' : near.hunger > 12 ? 'Hungry' : 'Fed']);
      if (sp.hp > 0) rows.push(['Wounds', near.hp >= sp.hp ? 'Unhurt' : near.hp > sp.hp * 0.6 ? 'Scratched' : near.hp > sp.hp * 0.3 ? 'Wounded' : 'Badly wounded']);
      if (near.slew) rows.push(['Has killed', String(near.slew)]);
      if (near.species === 'zombie' && near.name) rows.splice(1, 0, ['Once', near.name]);
      const title = near.species === 'zombie' ? 'Zombie' : near.name ?? sp.name;
      const key = `c${near.id}` + rows.map((r) => r.join(':')).join('|');
      if (key !== this.inspectKey) {
        this.inspectKey = key;
        box.replaceChildren(el('h3', {}, title), el('dl', {}, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
      }
      box.hidden = false;
      return;
    }
    const site = buildingAt(w, hit.x, hit.z);
    if (site) {
      this.showSettlement(box, site.settlement, site.building);
      return;
    }
    const cell = w.describeCell(Math.round(hit.x), Math.round(hit.z));
    if (!cell) {
      box.hidden = true;
      return;
    }
    const biome = BIOMES[cell.biome];
    const rows = [];
    let title = biome.name;
    if (cell.surface & Surface.LAVA) {
      title = 'Molten Lava';
      rows.push(['Heat', 'Searing']);
    }
    if (cell.height <= 0) {
      if (cell.surface & Surface.LAKE) title = 'Lake';
      else title = cell.height < -8 ? 'Deep Sea' : 'Shallows';
      rows.push(['Depth', `${Math.round(-cell.height * METRES_PER_UNIT)} m`]);
    } else {
      rows.push(['Elevation', `${Math.round(cell.height * METRES_PER_UNIT)} m`]);
      if (cell.surface & Surface.FIELD) {
        title = 'Field';
        const owner = settlementAt(w, cell.x, cell.z);
        if (owner) rows.push(['Farmed by', owner.name]);
        rows.push(['Crop', ['Sown', 'Growing', 'Ripe', 'Fallow'][Math.floor((w.day % DAYS_PER_YEAR) / (DAYS_PER_YEAR / 4))]]);
      } else rows.push(['Growth', floraWord(cell.flora, biome.name)]);
      const ci = cell.z * w.width + cell.x;
      const heat = w.fires.get(ci);
      if (heat !== undefined) rows.unshift(['Fire', heat > 0.75 ? 'Raging' : heat > 0.35 ? 'Burning' : 'Smouldering']);
      else if (w.scorch[ci] > 150) rows.unshift(['Ground', 'Black with ash']);
      else if (w.scorch[ci] > 40) rows.unshift(['Ground', 'Scorched']);
      if (w.snags[ci] > 30) rows.push(['Dead trees', w.snags[ci] > 140 ? 'Many, charred' : 'A few, charred']);
      if (cell.flora > 40 && w.maturity[ci] < 250) {
        const m = w.maturity[ci];
        rows.push(['Trees', m < 50 ? 'Seedlings' : m < 130 ? 'Saplings' : 'Young trees']);
      }
    }
    rows.push(['Temperature', `${tempToCelsius(cell.temperature)} °C`]);
    if (cell.height > 0) rows.push(['Moisture', `${Math.round(cell.moisture * 100)}%`]);
    rows.push(['Location', `${cell.x}, ${cell.z}`]);
    const key = title + rows.map((r) => r.join(':')).join('|');
    if (key !== this.inspectKey) {
      this.inspectKey = key;
      box.replaceChildren(
        el('h3', {}, title),
        el('dl', {}, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      );
    }
    box.hidden = false;
  }
}

/** What a monster is up to, in words. */
function monsterDoing(w, m, doing) {
  const town = (id) => settlementById(w, id)?.name ?? 'a town';
  if (m.mode === 'sleep') return 'Sleeping in its lair';
  if (m.mode === 'raid' && m.species === 'dragon') return `Raiding ${town(m.raid)}`;
  if (m.mode === 'raid' && m.species === 'troll') return `Smashing its way into ${town(m.raid)}`;
  if (m.mode === 'raid') return `Raiding ${town(m.raid)}'s stores`;
  if (m.mode === 'flee') return 'Running for camp';
  if (m.species === 'ghost') return m.haunt ? `Haunting ${town(m.haunt)}` : 'Drifting';
  if (m.act === 'rise') return 'Rising from the grave';
  if (m.state === 'chase') return 'Hunting';
  if (m.carry) return 'Carrying off stolen food';
  return doing === 'Wandering' && m.lx !== undefined && m.species !== 'skeleton' && m.species !== 'zombie' ? 'Lurking near its lair' : doing;
}
