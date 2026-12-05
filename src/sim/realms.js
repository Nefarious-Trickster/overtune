// Kingdoms as more than a big town: a realm with a name and a banner, a royal house
// whose heirs take the crown, settlers sent out to found towns sworn to it, and
// lesser places drawn in. War (war.js) is how realms grow by force.
import { RACES } from './races.js';

/** What a realm is called, by its people. */
const REALM_WORDS = { human: 'Kingdom of', elf: 'Realm of', dwarf: 'Hold of', orc: 'Horde of' };
/** What its ruler is called: [man, woman]. */
const ROYAL_TITLES = { human: ['King', 'Queen'], elf: ['High King', 'High Queen'], dwarf: ['Thane-King', 'Thane-Queen'], orc: ['Warlord', 'Warlord'] };
const LORD_TITLES = { human: ['Lord', 'Lady'], elf: ['Lord', 'Lady'], dwarf: ['Thane', 'Thane'], orc: ['Chieftain', 'Chieftain'] };

export const BANNERS = ['#e0b040', '#d0604a', '#5aa0d8', '#9ad060', '#c070c8', '#e08a3a', '#48c0b0', '#e0e0e0', '#8a7ae0', '#d05a8a'];

/** A settlement's colours: its own, or those of the realm it is sworn to. */
export function bannerOf(s) {
  return s.colours ?? BANNERS[s.id % BANNERS.length];
}

const NUMERALS = ['', '', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X', ' XI', ' XII'];

/** A person's sex, as their body is drawn: odd seeds are women. */
export const isWoman = (c) => c?.seed % 2 === 1;

export function realmName(s) {
  return `${REALM_WORDS[s.race ?? 'human'] ?? 'Kingdom of'} ${s.name}`;
}

/** The ruler's title, for their people and sex, and the place they rule. */
export function rulerTitle(s, rank, woman = s.ruler?.woman) {
  const race = s.race ?? 'human';
  const set = rank >= 5 ? ROYAL_TITLES[race] : rank >= 3 ? LORD_TITLES[race] : null;
  if (!set) return null;
  return set[woman ? 1 : 0];
}

/**
 * Who comes next: in a realm, the late ruler's own children first, eldest first, then
 * others of their house; anywhere else, the eldest. Returns [heir, sameHouse].
 */
export function chooseHeir(s, adults) {
  if (!adults.length) return [null, false];
  const eldest = (list) => list.reduce((a, c) => (c.age > a.age ? c : a), list[0]);
  const ruler = s.ruler;
  if (ruler?.house) {
    const children = adults.filter((c) => c.parent === ruler.id);
    if (children.length) return [eldest(children), true];
    const kin = adults.filter((c) => c.house === ruler.house);
    if (kin.length) return [eldest(kin), true];
  }
  return [eldest(adults), false];
}

/** The name a ruler reigns by: the same name again gets a number. */
export function regnalName(s, name) {
  const used = (s.regnal ??= {});
  used[name] = (used[name] ?? 0) + 1;
  return `${name}${NUMERALS[Math.min(used[name], NUMERALS.length - 1)] ?? ''}`;
}

/** The settlement at the top of a chain of fealty. */
export function crownOf(world, s, byId) {
  let top = s;
  for (let k = 0; k < 6 && top.liege; k++) {
    const up = byId(top.liege);
    if (!up) break;
    top = up;
  }
  return top;
}

/** A people's word for its members, for the chronicle. */
export function peopleWord(race) {
  return (RACES[race ?? 'human'] ?? RACES.human).plural;
}
