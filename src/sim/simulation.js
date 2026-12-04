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
    // Continuous systems (movement) advance by fractional days every frame.
    const flow = Math.min(seconds * rate, MAX_DAYS_PER_FRAME);
    for (const s of this.systems) s.step?.(this.world, flow, this);
    for (let d = 0; d < days; d++) this.tick();
    return days;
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
