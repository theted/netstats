import { el, setText } from '../dom.ts';
import type { Snapshot } from '../feed/feed.ts';
import { groupOf, rank, settle, type Grouping, type Row } from '../feed/rank.ts';
import { bytesIn, counted, countryName, formatRate } from '../format.ts';
import { clamp } from '../math.ts';
import { reducedMotion } from '../motion.ts';
import { bar } from './bar.ts';

/** The least height of a row, and the fewest and most the list shows. */
const ROW = 38;
const FEWEST = 5;
const MOST = 24;
/** The height of the line below them. */
const REST = 25;

/** Time constant, in seconds, of a row and its bar going to where they should be. */
const EASE = 0.08;
/** A bar this close to its length, as a share of the list's width, takes the rest in one step: some three pixels. */
const THERE = 0.01;

const GROUPS: Record<Grouping, [one: string, many: string]> = {
  countries: ['country', 'countries'],
  networks: ['network', 'networks'],
  hosts: ['host', 'hosts'],
};

interface Shown {
  li: HTMLLIElement;
  button: HTMLButtonElement;
  name: HTMLElement;
  figure: HTMLElement;
  unit: HTMLElement;
  bar: ReturnType<typeof bar>;
  row: Row;
  at: number;
  /** How far it still is from its place, in pixels, and its bar as it is drawn and as it should be. */
  off: number;
  down: number;
  up: number;
  toDown: number;
  toUp: number;
}

/** What the list tells the page. */
interface Hooks {
  /** Another row is pointed at, or pinned, or none. */
  point(): void;
  /** A row was pinned. */
  pin(row: Row): void;
  /** The traffic is grouped another way. */
  group(): void;
}

/** Who the traffic is with, busiest first. The tabs over it say how many there are, and choose how to group them. */
export class List {
  grouping: Grouping = 'countries';
  private readonly hooks: Hooks;
  private readonly tabs: Record<Grouping, HTMLElement>;
  private readonly box: HTMLElement;
  private readonly list: HTMLElement;
  private readonly rest: HTMLElement;
  private readonly rows = new Map<string, Shown>();
  private fits = FEWEST;
  /** The height of a row: a little more than the least, so that the rows fill their box. */
  private row = ROW;
  private last: Snapshot | null = null;
  private all: Row[] = [];
  /** The row pinned by a click, the one under the pointer or focus, and the one pointed at on the globe. */
  private pinned: string | null = null;
  private pointed: string | null = null;
  private marked: string | null = null;

  constructor(parent: HTMLElement, hooks: Hooks) {
    this.hooks = hooks;
    const section = el('section', 'going', parent);
    const tabs = el('div', 'tabs', section);
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Group the traffic by');
    const tab = (key: Grouping) => {
      const button = el('button', '', tabs, GROUPS[key][1]);
      button.setAttribute('aria-pressed', String(key === this.grouping));
      button.addEventListener('click', () => this.group(key));
      return button;
    };
    this.tabs = { countries: tab('countries'), networks: tab('networks'), hosts: tab('hosts') };
    this.box = el('div', 'rows', section);
    const inner = el('div', '', this.box);
    this.list = el('ol', '', inner);
    this.rest = el('p', 'rest', inner, 'Waiting for the first packets.');
    new ResizeObserver(([{ contentRect }]) => {
      // A narrow screen scrolls, so there the stylesheet says how many rows to show.
      const set = Number(getComputedStyle(this.box).getPropertyValue('--rows'));
      const height = contentRect.height - REST;
      this.fits = set || clamp(Math.floor(height / ROW), FEWEST, MOST);
      this.row = set ? ROW : clamp(height / this.fits, ROW, ROW + 6);
      this.box.style.setProperty('--row', `${this.row.toFixed(2)}px`);
      this.draw();
    }).observe(this.box);
  }

  /** The row that is lit, and its element: pointed at here or on the globe, or else pinned. */
  get lit() {
    return this.rows.get((this.pointed ?? this.marked ?? this.pinned) as string) ?? null;
  }

  /** Whether the lit row was chosen here, rather than by pointing at the globe. */
  get chosenHere() {
    return this.pointed !== null || this.marked === null;
  }

  /** Whether a row is under the pointer or has keyboard focus. */
  get isPointedAt() {
    return this.pointed !== null;
  }

  /** A row by its key, also one further down than the list goes. */
  find(key: string) {
    return this.all.find((r) => r.key === key);
  }

  show(s: Snapshot) {
    this.last = s;
    this.draw();
  }

  /** Lights the row of what is pointed at on the globe, if it is listed; null lights none. */
  mark(key: string | null) {
    if (key !== null && !this.rows.has(key)) key = null;
    if (key === this.marked) return;
    this.marked = key;
    this.light();
  }

  /** Pins a row, or lets it go if it is pinned. */
  pin(key: string) {
    const shown = this.rows.get(key);
    if (!shown) return null;
    this.pinned = this.pinned === key ? null : key;
    if (this.pinned === null) this.pointed = null;
    this.light();
    return this.pinned === null ? null : shown.row;
  }

  /** Lights a row up for a moment, as something has happened there. */
  flash(key: string) {
    this.rows.get(key)?.button.animate({ backgroundColor: ['color-mix(in srgb, var(--accent) 45%, transparent)', 'transparent'] }, { duration: 1800, easing: 'ease-out' });
  }

  /**
   * Moves each row and its bar on toward where they should be. They move with the globe's own frames, not as
   * CSS transitions: those would have the browser draw the page twice as often. They are soon there, so that
   * for most of every second nothing but the globe moves.
   */
  ease(dt: number) {
    const part = reducedMotion() ? 1 : 1 - Math.exp(-dt / EASE);
    for (const v of this.rows.values()) {
      if (v.off) {
        v.off = Math.abs(v.off) < 1 || part === 1 ? 0 : v.off * (1 - part);
        v.li.style.transform = v.off ? `translateY(${v.off.toFixed(1)}px)` : '';
      }
      const [down, up] = [v.toDown - v.down, v.toUp - v.up];
      if (!down && !up) continue;
      const near = Math.max(Math.abs(down), Math.abs(up)) < THERE;
      v.down = near ? v.toDown : v.down + down * part;
      v.up = near ? v.toUp : v.up + up * part;
      v.bar(v.down, v.up);
    }
  }

  private group(key: Grouping) {
    if (key === this.grouping) return;
    this.grouping = key;
    for (const [k, tab] of Object.entries(this.tabs)) tab.setAttribute('aria-pressed', String(k === key));
    this.pinned = this.pointed = this.marked = null;
    this.list.replaceChildren();
    this.rows.clear();
    this.draw();
    this.list.animate({ opacity: [0, 1] }, { duration: 200 });
    this.hooks.group();
  }

  /** Brings the list up to date, keeping each row's element so focus and the pointer stay put. */
  private draw() {
    const s = this.last;
    if (!s) return;
    const groups = { countries: new Set<string>(), networks: new Set<string>() };
    for (const f of s.flows) for (const by of ['countries', 'networks'] as const) groups[by].add(groupOf(f, by));
    const counts = { countries: 0, networks: 0, hosts: s.hosts ?? s.flows.length + s.unlocated };
    for (const by of ['countries', 'networks'] as const) counts[by] = groups[by].size - Number(groups[by].has(''));
    for (const [by, tab] of Object.entries(this.tabs) as [Grouping, HTMLElement][]) setText(tab, counted(counts[by], ...GROUPS[by]));

    const before = [...this.rows.values()].toSorted((a, b) => a.at - b.at).map((v) => v.row.key);
    const all = (this.all = settle(rank(s.flows, this.grouping, countryName), before));
    // Rows stay where they are while one is pointed at or has keyboard focus: moving it would pull
    // it from under the pointer, and take its focus away.
    const held = this.pointed !== null || this.list.querySelector(':focus-visible') !== null;
    const ranked = held ? this.inPlace(all, before) : all.slice(0, this.fits);
    const most = ranked.reduce((m, r) => Math.max(m, r.up + r.down), 1);
    const keys = new Set(ranked.map((r) => r.key));
    for (const [key, shown] of this.rows) if (!keys.has(key)) this.drop(key, shown);
    ranked.forEach((row, i) => {
      const known = this.rows.get(row.key);
      const shown = known ?? this.add(row, i);
      shown.row = row;
      setText(shown.name, row.name);
      const [figure, unit] = bytesIn(row.up + row.down);
      setText(shown.figure, figure);
      setText(shown.unit, `${unit}/s`);
      [shown.toDown, shown.toUp] = [row.down / most, row.up / most];
      if (!known) {
        // A new row's bar has nothing to grow from.
        [shown.down, shown.up] = [shown.toDown, shown.toUp];
        shown.bar(shown.down, shown.up);
      }
      shown.button.title = `${row.name}: ${formatRate(row.down)} down, ${formatRate(row.up)} up, ${counted(row.ids.length, 'host')}`;
      if (this.list.children[i] !== shown.li) this.list.insertBefore(shown.li, this.list.children[i] ?? null);
      shown.off += (shown.at - i) * this.row;
      shown.at = i;
    });

    const more = all.length - ranked.length;
    setText(this.rest, all.length
      ? [more > 0 && `${more} more`, s.unlocated > 0 && `${counted(s.unlocated, 'host')} not on the map`].filter(Boolean).join(', ')
      : s.capture?.down ? ''
      : counts.hosts ? 'No traffic on the map in the last few seconds.' : 'Not talking to anyone just now.');
    this.light();
  }

  /** The rows as they stand now with their new figures; those that fell silent go, and new ones come last. */
  private inPlace(all: Row[], before: string[]) {
    const byKey = new Map(all.map((r) => [r.key, r]));
    const kept = before.flatMap((k) => byKey.get(k) ?? []);
    return [...kept, ...all.filter((r) => !this.rows.has(r.key))].slice(0, Math.max(this.fits, kept.length));
  }

  private add(row: Row, at: number): Shown {
    const li = el('li', '', this.list);
    const button = el('button', '', li);
    const shown: Shown = { li, button, bar: bar(button), name: el('span', 'name', button), figure: el('span', 'figure', button), unit: el('span', 'unit', button), row, at, off: 0, down: 0, up: 0, toDown: 0, toUp: 0 };
    this.rows.set(row.key, shown);
    const point = (on: boolean) => {
      this.pointed = on ? shown.row.key : null;
      this.light();
    };
    button.addEventListener('pointerenter', (e) => e.pointerType !== 'touch' && point(true));
    button.addEventListener('pointerleave', () => point(false));
    button.addEventListener('focus', () => point(button.matches(':focus-visible')));
    button.addEventListener('blur', () => point(false));
    button.addEventListener('click', () => {
      const pinned = this.pin(shown.row.key);
      if (pinned) this.hooks.pin(pinned);
    });
    return shown;
  }

  private drop(key: string, { li }: Shown) {
    this.rows.delete(key);
    li.remove();
    // A row that has left the list can't be left holding the globe.
    if (this.pinned === key) this.pinned = null;
    if (this.pointed === key) this.pointed = null;
    if (this.marked === key) this.marked = null;
  }

  private light() {
    const { lit } = this;
    for (const shown of this.rows.values()) {
      shown.button.classList.toggle('lit', shown === lit);
      shown.button.setAttribute('aria-pressed', String(this.pinned === shown.row.key));
    }
    this.hooks.point();
  }
}
