// The simulation clock. It advances the world one day at a time in fixed steps,
// so behaviour is the same at every speed. Later phases hang their systems
// (people, settlements, weather, disasters) off tick().

export const SPEEDS = [
  { key: 'pause', name: 'Paused', daysPerSecond: 0 },
  { key: 'normal', name: 'Normal', daysPerSecond: 2 },
  { key: 'fast', name: 'Fast', daysPerSecond: 12 },
  { key: 'ultra', name: 'Ultra-fast', daysPerSecond: 72 },
];

export const DAYS_PER_YEAR = 360;
export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

/** Most days run in one frame, so a slow frame cannot snowball. */
const MAX_DAYS_PER_FRAME = 120;
/**
 * Milliseconds of simulated days per frame. When a busy world's days cost more
 * than this, the clock runs slower instead of the frame rate dropping; only a
 * few days of backlog are kept, so it never has to catch up in one go.
 */
const FRAME_BUDGET_MS = 12;
const MAX_BACKLOG_DAYS = 3;
const now = () => (globalThis.performance ? performance.now() : Date.now());

export function describeDate(day) {
  const year = Math.floor(day / DAYS_PER_YEAR) + 1;
  const dayOfYear = day % DAYS_PER_YEAR;
  const season = SEASONS[Math.floor(dayOfYear / (DAYS_PER_YEAR / 4))];
  return { year, season, dayOfYear, text: `Year ${year}, ${season}` };
}

export class Simulation {
  constructor(world) {
    this.world = world;
    this.speedIndex = 1;
    this.carry = 0;
    /** True while busy days keep the clock running behind its speed. */
    this.lagging = false;
    /** Systems: objects with tick(world, sim). Added by later phases. */
    this.systems = [];
    this.listeners = new Set();
  }

  get speed() {
    return SPEEDS[this.speedIndex];
  }

  setSpeed(index) {
    this.speedIndex = Math.max(0, Math.min(SPEEDS.length - 1, index));
    this.emit('speed', this.speed);
  }

  /** Advance by real seconds. Returns the number of days simulated. */
  update(seconds) {
    const rate = this.speed.daysPerSecond;
    if (!rate) return 0;
    this.carry += seconds * rate;
    let days = Math.floor(this.carry);
    this.carry -= days;
    if (days > MAX_DAYS_PER_FRAME) {
      days = MAX_DAYS_PER_FRAME;
      this.carry = 0;
    }
    // Continuous systems (movement) advance by fractional days every frame;
    // while the clock is behind, they slow with it.
    const flow = Math.min(seconds * rate, MAX_DAYS_PER_FRAME) * (this.lagging ? 0.5 : 1);
    const t0 = now();
    for (const s of this.systems) s.step?.(this.world, flow, this);
    let done = 0;
    while (done < days) {
      this.tick();
      done++;
      if (now() - t0 > FRAME_BUDGET_MS) break;
    }
    // Days not run this frame wait for the next, but only a few.
    this.carry = Math.min(this.carry + (days - done), MAX_BACKLOG_DAYS);
    this.lagging = done < days || (this.lagging && this.carry >= 1);
    return done;
  }

  tick() {
    const w = this.world;
    const prevSeason = describeDate(w.day).season;
    w.day++;
    for (const s of this.systems) s.tick?.(w, this);
    const date = describeDate(w.day);
    if (date.season !== prevSeason) this.emit('season', date);
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Tell the renderer that a rectangle of cells changed. what: 'height' | 'surface'. */
  changed(x0, z0, x1, z1, what = 'surface') {
    this.emit('cells', { x0, z0, x1, z1, what });
  }

  emit(type, data) {
    for (const fn of this.listeners) fn(type, data);
  }
}
