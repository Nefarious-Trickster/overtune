// The god's hand: the hotbar of powers, the power browser, and the mouse and
// keys that use them on the world.
import { $, el, toast, showModal, hideModal, topModal } from './dom.js';
import { POWERS, POWER_BY_KEY, DEFAULT_HOTBAR, ICONS } from '../game/powers.js';

const SLOTS_KEY = 'genesis.hotbar.2';
const SIZES_KEY = 'genesis.brush';

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export class GodHand {
  /**
   * @param {import('../render/view.js').WorldView} view
   * @param {() => ({ world, sim } | null)} getGame
   */
  constructor(view, getGame) {
    this.view = view;
    this.getGame = getGame;
    this.slots = load(SLOTS_KEY, DEFAULT_HOTBAR).slice(0, 9);
    while (this.slots.length < 9) this.slots.push(null);
    this.slots = this.slots.map((k) => (POWER_BY_KEY[k] ? k : null));
    this.sizes = load(SIZES_KEY, {});
    this.selected = null;
    this.active = false;
    this.timer = 0;
    this.mouse = { x: 0, y: 0, inside: false };
    this.rightDown = null;
    this.hoverPower = null;
    this.lastRefusal = 0;
    /** Called whenever a power changes the world. */
    this.onUse = () => {};
    this.buildBar();
    this.buildBrowser();
    this.bind();
  }

  get power() {
    return this.selected ? POWER_BY_KEY[this.selected] : null;
  }

  size(power = this.power) {
    if (!power?.brush) return 0.8;
    return this.sizes[power.key] ?? power.brush.value;
  }

  // ---------------------------------------------------------------- DOM

  buildBar() {
    const bar = $('hotbar');
    bar.replaceChildren();
    this.slotButtons = this.slots.map((key, i) => {
      const p = key && POWER_BY_KEY[key];
      const b = el('button', { title: p ? `${p.name} (${i + 1})` : `Empty slot (${i + 1})`, onclick: () => this.pickSlot(i) });
      b.innerHTML = (p ? ICONS[p.key] : '') + `<small>${i + 1}</small>`;
      if (p) b.style.setProperty('--slot', p.color);
      bar.append(b);
      return b;
    });
    bar.append(el('div', { class: 'sep' }), el('button', { class: 'more', title: 'All powers (P)', onclick: () => this.openBrowser() }, '⋯'));
    this.refresh();
  }

  buildBrowser() {
    const list = $('power-list');
    list.replaceChildren();
    const groups = [...new Set(POWERS.map((p) => p.group))];
    for (const g of groups) {
      const grid = el('div', { class: 'grid' });
      for (const p of POWERS.filter((x) => x.group === g)) {
        const slot = this.slots.indexOf(p.key);
        const b = el('button', {
          onclick: () => {
            this.select(p.key);
            hideModal('powers');
          },
          onmouseenter: () => (this.hoverPower = p.key),
          onmouseleave: () => (this.hoverPower = null),
        });
        b.innerHTML = `${ICONS[p.key]}<b>${p.name}${slot >= 0 ? `<em>slot ${slot + 1}</em>` : ''}</b><span>${p.desc}</span>`;
        grid.append(b);
      }
      list.append(el('section', {}, el('h3', {}, g), grid));
    }
  }

  openBrowser() {
    this.buildBrowser();
    showModal('powers');
  }

  refresh() {
    this.slotButtons.forEach((b, i) => b.classList.toggle('on', !!this.selected && this.slots[i] === this.selected));
    const p = this.power;
    $('power-info').hidden = !p;
    this.view.canvas.classList.toggle('aiming', !!p);
    if (p) {
      $('power-name').textContent = p.name;
      $('power-brush').textContent = p.brush ? `Brush ${this.size(p).toFixed(1)} · [ ]` : 'Click to strike';
    }
  }

  // ---------------------------------------------------------------- selection

  select(key) {
    if (this.active) this.release();
    this.selected = key && POWER_BY_KEY[key] ? key : null;
    this.refresh();
    if (!this.selected) this.view.effects.ring.hide();
  }

  pickSlot(i) {
    const key = this.slots[i];
    if (!key) {
      this.openBrowser();
      return;
    }
    this.select(this.selected === key ? null : key);
  }

  assign(i, key) {
    const old = this.slots.indexOf(key);
    if (old >= 0) this.slots[old] = this.slots[i];
    this.slots[i] = key;
    localStorage.setItem(SLOTS_KEY, JSON.stringify(this.slots));
    this.buildBar();
    this.buildBrowser();
    toast(`${POWER_BY_KEY[key].name} is on slot ${i + 1}`);
  }

  resize(step) {
    const p = this.power;
    if (!p?.brush) return;
    const { min, max } = p.brush;
    const v = Math.min(max, Math.max(min, this.size(p) * (step > 0 ? 1.2 : 1 / 1.2)));
    this.sizes[p.key] = Math.round(v * 10) / 10;
    localStorage.setItem(SIZES_KEY, JSON.stringify(this.sizes));
    this.refresh();
  }

  // ---------------------------------------------------------------- input

  bind() {
    const canvas = this.view.canvas;
    canvas.addEventListener('pointermove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.inside = true;
    });
    canvas.addEventListener('pointerleave', () => (this.mouse.inside = false));
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) this.rightDown = { x: e.clientX, y: e.clientY };
      if (e.button !== 0 || !this.power || !this.getGame()) return;
      this.active = true;
      this.timer = 0;
      // Clicks act at once, so quick clicks are never lost between frames.
      if (!this.power.hold) this.applyAt(e.clientX, e.clientY, 0);
      canvas.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0 && this.active) this.release();
      if (e.button === 2 && this.rightDown) {
        // A right click without dragging puts the power down.
        if (Math.hypot(e.clientX - this.rightDown.x, e.clientY - this.rightDown.y) < 5) this.select(null);
        this.rightDown = null;
      }
    });
    window.addEventListener('blur', () => this.active && this.release());
  }

  /** Keys the hand handles. Returns true if the key was used. */
  onKey(e) {
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (topModal() === 'powers') {
      if (digit && this.hoverPower) {
        this.assign(Number(digit[1]) - 1, this.hoverPower);
        return true;
      }
      return false;
    }
    if (topModal() || !this.getGame()) return false;
    if (digit && !e.ctrlKey && !e.metaKey && !e.altKey) {
      this.pickSlot(Number(digit[1]) - 1);
      return true;
    }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      this.resize(e.code === 'BracketRight' ? 1 : -1);
      return true;
    }
    if (e.code === 'KeyP') {
      this.openBrowser();
      return true;
    }
    return false;
  }

  release() {
    this.active = false;
    const game = this.getGame();
    if (game && this.power?.end) this.power.end(this.context(game));
  }

  context(game) {
    return {
      world: game.world,
      sim: game.sim,
      effects: this.view.effects,
      heightAt: (x, z) => Math.max(0, this.view.data.heightAt(x, z)),
      refuse: (text) => {
        const now = performance.now();
        if (now - this.lastRefusal > 2500) {
          toast(text, { error: true });
          this.lastRefusal = now;
        }
      },
    };
  }

  applyAt(clientX, clientY, dt) {
    const p = this.power;
    const game = this.getGame();
    const hit = p && game && this.view.pick(clientX, clientY);
    if (!hit || hit.outside) return;
    if (p.apply(this.context(game), hit, this.size(p), dt)) this.onUse(p);
    this.timer = p.every ?? 0.3;
  }

  update(dt) {
    const p = this.power;
    const game = this.getGame();
    const ring = this.view.effects.ring;
    if (!p || !game || !this.mouse.inside || this.view.controls.dragging || topModal()) {
      ring.hide();
      return;
    }
    const hit = this.view.pick(this.mouse.x, this.mouse.y);
    if (!hit || hit.outside) {
      ring.hide();
      return;
    }
    const size = this.size(p);
    ring.show(hit.x, hit.z, p.brush ? size : 0.8, p.color, (x, z) => this.view.data.heightAt(x, z));
    if (!this.active) return;
    const ctx = this.context(game);
    if (p.hold) {
      if (p.apply(ctx, hit, size, Math.min(dt, 0.1))) this.onUse(p);
    } else {
      this.timer -= dt;
      if (this.timer <= 0) {
        if (p.apply(ctx, hit, size, dt)) this.onUse(p);
        this.timer = p.every ?? 0.3;
      }
    }
  }
}
