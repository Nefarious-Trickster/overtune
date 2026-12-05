// The chronicle as a book: every event of the world's history by year, with the
// ages as chapter headings, filters by kind, a search over names and places, and
// newest or oldest first. Long histories show a page at a time.
import { $, el } from './dom.js';
import { describeDate } from '../sim/simulation.js';

/** Kinds of chronicle entry, gathered into the book's sections. */
const SECTIONS = [
  { key: 'all', name: 'All' },
  { key: 'war', name: 'Wars', kinds: ['war'] },
  { key: 'realm', name: 'Realms and rulers', kinds: ['kingdom', 'leader', 'relations', 'era'] },
  { key: 'town', name: 'Towns', kinds: ['settlement', 'village', 'growth', 'building', 'road', 'ruin'] },
  { key: 'disaster', name: 'Disasters', kinds: ['disaster', 'famine', 'death'] },
  { key: 'monster', name: 'Monsters', kinds: ['monster'] },
];
const SECTION_OF = {};
for (const s of SECTIONS) for (const k of s.kinds ?? []) SECTION_OF[k] = s.key;

const PAGE = 300;

export class ChronicleBook {
  constructor() {
    this.section = 'all';
    this.newest = true;
    this.shown = PAGE;
    this.world = null;
    $('book-search').addEventListener('input', () => {
      this.shown = PAGE;
      this.render();
    });
    $('book-order').addEventListener('click', () => {
      this.newest = !this.newest;
      $('book-order').textContent = this.newest ? 'Newest first' : 'Oldest first';
      this.shown = PAGE;
      this.render();
    });
  }

  open(world) {
    this.world = world;
    this.shown = PAGE;
    $('book-title').textContent = `The Chronicle of ${world.name}`;
    this.render();
    $('book-pages').scrollTop = 0;
  }

  /** Entries that pass the section and search, in reading order. */
  entries() {
    const q = $('book-search').value.trim().toLowerCase();
    const list = this.world.chronicle.filter((e) => {
      if (this.section !== 'all' && SECTION_OF[e.kind] !== this.section) return false;
      return !q || e.text.toLowerCase().includes(q);
    });
    return this.newest ? list.reverse() : list;
  }

  render() {
    const world = this.world;
    if (!world) return;
    // The tabs, with how many each holds.
    const counts = { all: world.chronicle.length };
    for (const e of world.chronicle) {
      const k = SECTION_OF[e.kind];
      if (k) counts[k] = (counts[k] ?? 0) + 1;
    }
    $('book-tabs').replaceChildren(...SECTIONS.map((s) => {
      const b = el('button', { type: 'button', class: s.key === this.section ? 'on' : '' }, s.name, el('em', {}, String(counts[s.key] ?? 0)));
      b.onclick = () => {
        this.section = s.key;
        this.shown = PAGE;
        this.render();
      };
      return b;
    }));
    const list = this.entries();
    const pages = $('book-pages');
    if (!list.length) {
      pages.replaceChildren(el('p', { class: 'empty' }, world.chronicle.length ? 'Nothing here matches.' : 'Nothing has happened yet.'));
      return;
    }
    const out = [];
    let year = null;
    for (const e of list.slice(0, this.shown)) {
      const d = describeDate(e.day);
      if (e.kind === 'era') out.push(el('h3', {}, e.text.replace(/\.$/, '')));
      if (d.year !== year) {
        year = d.year;
        out.push(el('h4', {}, `Year ${year}`));
      }
      if (e.kind === 'era') continue;
      out.push(el('p', { class: SECTION_OF[e.kind] ?? '' }, el('span', { class: 'k' }), el('span', { class: 'season' }, d.season), e.text));
    }
    if (list.length > this.shown) {
      const more = el('button', { type: 'button', class: 'ghost more' }, `Show more (${list.length - this.shown} left)`);
      more.onclick = () => {
        this.shown += PAGE;
        this.render();
      };
      out.push(more);
    }
    pages.replaceChildren(...out);
  }
}
