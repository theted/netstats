import { Chart } from './chart.ts';
import { countryName, el, formatRate, setText } from '../dom.ts';
import type { Flow, Snapshot, Status } from '../feed/feed.ts';
import type { Caption } from './picture.ts';
import { flowName, rank, type Grouping, type Row } from '../feed/rank.ts';
import { arcWidth, LEGEND_RATES } from '../globe/scale.ts';
import { Session, type Arrival } from '../feed/session.ts';
import { clockTime, Visit } from './visit.ts';

/** Most rows the list shows. */
const ROWS = 8;
/** Below this total, in bytes a second, and for this long, the page says it is quiet. */
const QUIET_RATE = 500;
const QUIET_AFTER = 3000;

const GROUPS: Record<Grouping, string> = { countries: 'Countries', networks: 'Networks', hosts: 'Hosts' };

/** What the list asks of the globe: light these arcs, and turn to this place. */
export interface Picks {
  light(ids: ReadonlySet<string> | null): void;
  turn(to: { lat: number; lon: number }): void;
  /** Name a country seen for the first time. */
  greet(a: Arrival): void;
}

/**
 * The words and figures beside and over the globe: the rates and their last two minutes, where the
 * traffic is going, a key to the arcs, and a tooltip for the endpoint under the pointer. Everything
 * is set with textContent: host names come off the wire and are not to be trusted as markup.
 */
export class Hud {
  private readonly picks: Picks;
  private readonly side: HTMLElement;
  private readonly where: HTMLElement;
  private readonly state: HTMLElement;
  private readonly moved: HTMLElement;
  private readonly noNames: HTMLElement;
  private readonly down: HTMLElement;
  private readonly up: HTMLElement;
  private readonly chart: Chart;
  private readonly counts: HTMLElement;
  private readonly list: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly note: HTMLElement;
  private readonly tip: HTMLElement;
  private readonly idle: HTMLElement;
  private readonly rows = new Map<string, { li: HTMLElement; button: HTMLElement; name: HTMLElement; rate: HTMLElement; bar: HTMLElement; row: Row }>();
  private grouping: Grouping = 'countries';
  /** The row pinned by a click, and the one under the pointer or focus. */
  private pinned: string | null = null;
  private pointed: string | null = null;
  private status_: Status = 'connecting';
  private last: Snapshot | null = null;
  /** The latest snapshot's time, and when it came by this browser's clock. */
  private heard = { t: 0, at: 0 };
  /** When the figures are next to change. */
  private due = 0;
  private quietSince = Infinity;
  private readonly session = new Session(countryName);
  private readonly visit: Visit;
  /** The time the page was paused at, by the collector's clock; null while it runs. */
  private pausedAt: number | null = null;
  /** A passing message, and when it goes. */
  private notice = { text: '', until: 0 };

  constructor(side: HTMLElement, stage: HTMLElement, picks: Picks) {
    this.picks = picks;
    this.side = side;
    const header = el('header', '', side);
    el('h1', '', header, 'netstats');
    this.where = el('p', 'where', header, 'Live network traffic on a globe');
    this.state = el('p', 'state', header, 'Connecting to the collector');
    this.state.setAttribute('role', 'status');
    this.moved = el('p', 'moved-from', header);
    this.noNames = el('p', 'moved-from', header);

    const now = el('dl', 'now', side);
    const figure = (name: 'down' | 'up', label: string) => {
      const box = el('div', name, now);
      el('dt', '', box, label);
      return el('dd', '', box, '–');
    };
    this.down = figure('down', 'Download');
    this.up = figure('up', 'Upload');

    this.chart = new Chart(side);
    this.counts = el('p', 'counts', side);

    const where = el('section', 'going', side);
    const head = el('div', 'going-head', where);
    el('h2', '', head, 'Where it goes');
    const tabs = el('div', 'tabs', head);
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Group the traffic by');
    for (const [key, label] of Object.entries(GROUPS) as [Grouping, string][]) {
      const tab = el('button', '', tabs, label);
      tab.setAttribute('aria-pressed', String(key === this.grouping));
      tab.addEventListener('click', () => {
        this.grouping = key;
        for (const b of tabs.children) b.setAttribute('aria-pressed', String(b === tab));
        this.pinned = this.pointed = null;
        this.picks.light(null);
        this.drawList();
      });
    }
    this.list = el('ol', '', where);
    this.empty = el('p', 'empty', where, 'Waiting for the first packets.');

    this.visit = new Visit(side, (a) => this.picks.turn(a));

    const footer = el('footer', '', side);
    this.note = el('p', '', footer, 'Live traffic of this web server. No IP addresses are shown or stored.');
    this.note.hidden = true;
    el('p', 'keys', footer, 'Drag to turn, scroll to zoom. H goes home, S opens stats, B toggles glow, Space pauses, P saves a picture.');
    const link = el('a', '', el('p', '', footer), 'IP geolocation by DB-IP') as HTMLAnchorElement;
    link.href = 'https://db-ip.com';
    link.target = '_blank';
    link.rel = 'noreferrer';

    key(stage);
    this.idle = el('p', 'idle', stage);
    this.tip = el('div', 'tip', stage);

    // While the connection is down nothing arrives, but time still passes.
    setInterval(() => {
      if (!this.isLive && this.last) this.chart.advance(this.heard.t + performance.now() - this.heard.at);
    }, 1000);
  }

  status(s: Status) {
    this.status_ = s;
    if (!this.isLive) {
      this.quietSince = Infinity;
      this.due = 0;
      if (this.pausedAt === null) this.blank();
    }
    this.say();
  }

  private get isLive() {
    return this.status_ === 'live' || this.status_ === 'demo';
  }

  private blank() {
    setText(this.down, '–');
    setText(this.up, '–');
  }

  /** Says how things stand: beside the globe always, and over it when there is something to know. */
  private say() {
    const c = this.last?.capture;
    const down = this.isLive && c?.down;
    const why = this.last?.public ? '' : `: ${c?.down}`;
    this.side.dataset.status = down ? 'lost' : this.status_;
    const state = {
      connecting: 'Connecting to the collector',
      live: c?.iface ? `Live on ${c.iface}` : 'Live',
      lost: 'Connection lost. Trying again.',
      demo: 'Demo with made-up traffic',
    }[this.status_];
    setText(this.state, down ? `Not capturing${why}. Trying again.` : state);
    setText(this.moved, c?.from && c.moved ? `Moved from ${c.from} to ${c.iface} at ${clockTime(c.moved, this.last!.t)}` : '');
    setText(this.noNames, c?.names && !down ? `No new host names: ${c.names}` : '');

    const at = performance.now();
    let over = '';
    if (at < this.notice.until) over = this.notice.text;
    else if (this.pausedAt !== null) over = `Paused at ${new Date(this.pausedAt).toLocaleTimeString()}`;
    else if (this.status_ === 'lost') over = 'No word from the collector. Trying again.';
    else if (down) over = 'No traffic is being captured right now. Trying again.';
    else if (at - this.quietSince >= QUIET_AFTER) over = 'All quiet. Nothing much is moving right now.';
    setText(this.idle, over);
  }

  /** Holds what is on the page still, or lets it go on. What happens meanwhile is kept for then. */
  pause(on: boolean) {
    this.pausedAt = on ? (this.last?.t ?? Date.now()) : null;
    this.chart.hold(on);
    this.due = 0;
    if (!on && !this.isLive) this.blank();
    this.say();
  }

  /** Shows a message over the globe for a few seconds. */
  tell(text: string) {
    this.notice = { text, until: performance.now() + 4000 };
    this.say();
    setTimeout(() => this.say(), 4100);
  }

  /** What a picture of this moment says; null before there is anything to say. */
  caption(): Caption | null {
    const s = this.last;
    if (!s) return null;
    const whose = this.status_ === 'demo' ? 'Made-up traffic of a machine' : s.public ? 'Traffic of a web server' : 'Traffic of a machine';
    const when = new Date(s.t);
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = [when.getFullYear(), when.getMonth() + 1, when.getDate()].map(pad).join('-');
    return {
      down: formatRate(s.down),
      up: formatRate(s.up),
      line: `${whose}${s.home.city ? ` in ${s.home.city}` : ''}, ${when.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}`,
      file: `netstats-${stamp}-${[when.getHours(), when.getMinutes(), when.getSeconds()].map(pad).join('')}.png`,
    };
  }

  snapshot(s: Snapshot) {
    if (s.stats) this.session.count(s.stats);
    const at = performance.now();
    if (s.up + s.down >= QUIET_RATE) this.quietSince = Infinity;
    else this.quietSince = Math.min(this.quietSince, at);
    // The figures and the list change once a second: any faster and they can't be read.
    if (at < this.due) {
      this.say();
      return;
    }
    this.due = at + 800;
    this.heard = { t: s.t, at };
    const measured = !s.capture?.down;
    if (s.capture?.moved) this.chart.moved(s.capture.moved);
    if (measured) this.chart.push({ t: s.t, up: s.up, down: s.down });
    else this.chart.advance(s.t); // nothing was measured, which is not the same as nothing moving
    const fresh = this.session.take(s);
    if (this.pausedAt !== null) return;
    this.last = s;
    this.say();
    for (const a of fresh) this.picks.greet(a);

    if (measured) {
      setText(this.down, formatRate(s.down));
      setText(this.up, formatRate(s.up));
    } else this.blank();
    this.note.hidden = !s.public;
    const server = s.public ? 'A web server' : 'This machine';
    this.where.textContent = s.home.city ? `${server} in ${s.home.city}, live` : `${server}, live`;
    const hosts = s.hosts ?? s.flows.length + s.unlocated;
    const countries = new Set(s.flows.map((f) => f.cc).filter(Boolean)).size;
    this.counts.textContent = !measured
      ? 'Nothing is being measured.'
      : !hosts
      ? 'Not talking to anyone just now.'
      : `Talking to ${hosts} host${hosts === 1 ? '' : 's'} in ${countries} ${countries === 1 ? 'country' : 'countries'}` +
      (s.unlocated ? `, ${s.unlocated} not on the map` : '');
    this.drawList();
  }

  /** Brings the list up to date, keeping each row's element so focus and the pointer stay put. */
  private drawList() {
    if (!this.last) return;
    this.visit.show(this.session, this.grouping, this.last.t);
    const ranked = rank(this.last.flows, this.grouping, countryName).slice(0, ROWS);
    const most = ranked.length ? ranked[0].up + ranked[0].down : 1;
    this.empty.hidden = ranked.length > 0;
    this.empty.textContent = 'No traffic on the map in the last few seconds.';
    const seen = new Set(ranked.map((r) => r.key));
    for (const [k, v] of this.rows) {
      if (seen.has(k)) continue;
      v.li.remove();
      this.rows.delete(k);
    }
    // Rows stay where they are while one is pointed at or has keyboard focus: moving it would pull
    // it from under the pointer, and take its focus away.
    const held = this.pointed !== null || this.list.querySelector(':focus-visible') !== null;
    ranked.forEach((row, i) => {
      const view = this.rows.get(row.key) ?? this.addRow(row);
      view.row = row;
      setText(view.name, row.name);
      setText(view.rate, formatRate(row.up + row.down));
      view.bar.style.setProperty('--share', String((row.up + row.down) / most));
      view.bar.style.setProperty('--up-share', String(row.up / (row.up + row.down)));
      view.button.title = `Download ${formatRate(row.down)}, upload ${formatRate(row.up)}, ${row.ids.length} host${row.ids.length === 1 ? '' : 's'}`;
      view.button.setAttribute('aria-pressed', String(this.pinned === row.key));
      if (!held && this.list.children[i] !== view.li) this.list.insertBefore(view.li, this.list.children[i] ?? null);
    });
    // A row that has left the list can't be left holding the globe.
    if (this.pinned !== null && !seen.has(this.pinned)) this.pinned = null;
    if (this.pointed !== null && !seen.has(this.pointed)) this.pointed = null;
    this.light();
  }

  private addRow(row: Row) {
    const li = el('li', '', this.list);
    const button = el('button', '', li);
    const view = { li, button, name: el('span', 'name', button), rate: el('span', 'rate', button), bar: el('span', 'bar', button), row };
    el('i', '', view.bar);
    this.rows.set(row.key, view);
    const point = (on: boolean) => {
      this.pointed = on ? view.row.key : null;
      this.light();
    };
    button.addEventListener('pointerenter', () => point(true));
    button.addEventListener('pointerleave', () => point(false));
    button.addEventListener('focus', () => point(button.matches(':focus-visible')));
    button.addEventListener('blur', () => point(false));
    button.addEventListener('click', () => {
      this.pinned = this.pinned === view.row.key ? null : view.row.key;
      if (this.pinned !== null) this.picks.turn(view.row);
      else this.pointed = null;
      this.drawList();
    });
    return view;
  }

  private light() {
    const view = this.rows.get((this.pointed ?? this.pinned) as string);
    this.picks.light(view ? new Set(view.row.ids) : null);
  }

  hover(f: Flow | null, x = 0, y = 0) {
    if (!f) {
      this.tip.classList.remove('show');
      return;
    }
    this.tip.replaceChildren();
    const name = flowName(f);
    el('div', 'head', this.tip, name);
    const place = [f.city, f.cc && countryName(f.cc)].filter(Boolean).join(', ');
    el('div', 'sub', this.tip, [f.host ? f.ip : '', place].filter((s) => s && s !== name).join(' · '));
    const what = [f.proc, `${f.proto}/${f.port}`, f.rtt ? `${Math.round(f.rtt)} ms away` : ''].filter(Boolean).join(' · ');
    el('div', 'sub', this.tip, what);
    el('div', 'down', this.tip, `Download ${formatRate(f.down)}`);
    el('div', 'up', this.tip, `Upload ${formatRate(f.up)}`);
    this.tip.classList.add('show');
    // Kept inside the globe's box, on the other side of the pointer near its far edges.
    const box = this.tip.parentElement!;
    const left = x + 14 + this.tip.offsetWidth > box.clientWidth ? x - 14 - this.tip.offsetWidth : x + 14;
    const top = y + 14 + this.tip.offsetHeight > box.clientHeight ? y - 14 - this.tip.offsetHeight : y + 14;
    this.tip.style.left = `${Math.max(0, left)}px`;
    this.tip.style.top = `${Math.max(0, top)}px`;
  }
}

/** The key to the globe: what an arc's width and colour say, and what the light means. */
const key = (parent: HTMLElement) => {
  const box = el('div', 'key', parent);
  const widths = el('div', 'widths', box);
  for (const rate of LEGEND_RATES) {
    const item = el('span', '', widths);
    el('i', '', item).style.height = `${arcWidth(rate)}px`;
    el('span', '', item, formatRate(rate).replace('.0', ''));
  }
  const colours = el('div', 'colours', box);
  el('span', 'down', colours, 'mostly download');
  el('span', 'up', colours, 'mostly upload');
  el('p', '', box, 'The lit side of the earth is in daylight now. Pulses take longer to reach farther hosts.');
};
