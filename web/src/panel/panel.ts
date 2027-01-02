import { el, setText } from '../dom.ts';
import type { Snapshot, Status } from '../feed/feed.ts';
import { groupOf, type Row } from '../feed/rank.ts';
import { Session, type Burst, type Happened } from '../feed/session.ts';
import { countryName, formatRate } from '../format.ts';
import type { Pointed, View } from '../globe/view.ts';
import { Link } from './link.ts';
import { List } from './list.ts';
import { Log } from './log.ts';
import type { Caption } from './picture.ts';
import { Speeds } from './speeds.ts';
import { words } from './state.ts';
import { Stream } from './stream.ts';
import { Tip } from './tip.ts';

/** How long a passing message stays over the globe. */
const NOTICE = 4000;

/** What the panel asks of the globe. */
type Globe = Pick<View, 'light' | 'held' | 'outline' | 'announce' | 'place' | 'lookAt'>;

/**
 * Everything beside and over the globe: who it is, the speeds and the stream of the last two minutes, who the
 * traffic is with, and what happened since the page opened. It also ties the list to the globe. Everything
 * is set with textContent: host names come off the wire and are not to be trusted as markup.
 */
export class Panel {
  private readonly app: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly globe: Globe;
  private readonly where: HTMLElement;
  private readonly state: HTMLElement;
  private readonly notes: HTMLElement[];
  private readonly speeds: Speeds;
  private readonly stream: Stream;
  private readonly body: HTMLElement;
  private readonly list: List;
  private readonly log: Log;
  private readonly privacy: HTMLElement;
  private readonly over: HTMLElement;
  private readonly tip: Tip;
  private readonly link: Link;
  private readonly session = new Session(countryName);
  private status_: Status = 'connecting';
  private last: Snapshot | null = null;
  /** When the figures are next to change. */
  private due = 0;
  /** The time the page was paused at, by the collector's clock; null while it runs. */
  private pausedAt: number | null = null;
  /** A passing message, and when it goes. */
  private notice = { text: '', until: 0 };
  /** The latest burst, and its words in the stream. */
  private burst: { it: Burst; words: HTMLElement } | null = null;
  private movedAt = 0;
  /** The country under the pointer on the globe, and the hosts lit for what is there. */
  private under: { row: Row; ids: ReadonlySet<string> } | null = null;
  /** The host at the far end of the line from the lit row. */
  private end: string | null = null;

  constructor(app: HTMLElement, stage: HTMLElement, globe: Globe) {
    this.app = app;
    this.stage = stage;
    this.globe = globe;
    const header = el('header', 'who', app);
    el('h1', '', header, 'netstats');
    this.where = el('p', 'where', header, 'Live network traffic on a globe');
    this.state = el('p', 'state', header);
    this.state.setAttribute('role', 'status');
    this.notes = [el('p', 'note', header), el('p', 'note', header)];

    this.speeds = new Speeds(app);
    this.stream = new Stream(app);
    this.body = el('div', 'body', app);
    this.list = new List(this.body, {
      point: () => this.light(),
      pin: (row) => globe.lookAt(row),
      group: () => this.last && this.log.show(this.session, this.list.grouping, this.last.t),
    });
    this.log = new Log(this.body, (to) => globe.lookAt(to));
    const footer = el('footer', '', this.body);
    this.privacy = el('p', '', footer, 'No IP addresses are shown or stored.');
    this.privacy.hidden = true;
    const link = el('a', '', el('p', '', footer), 'IP geolocation by DB-IP');
    link.href = 'https://db-ip.com';
    link.target = '_blank';
    link.rel = 'noreferrer';

    this.over = el('p', 'over', stage);
    this.tip = new Tip(stage);
    this.link = new Link(app);
    this.say();
  }

  status(s: Status) {
    this.status_ = s;
    if (!this.isLive) {
      this.due = 0;
      if (this.pausedAt === null) this.speeds.show(null);
    }
    this.say();
  }

  private get isLive() {
    return this.status_ === 'live' || this.status_ === 'demo';
  }

  /** Says how things stand: beside the globe always, and over it when there is something to know. */
  private say() {
    const at = performance.now();
    const { capture, public: isPublic, t = 0 } = this.last ?? {};
    const { over, notes, state, tone } = words({
      status: this.status_,
      capture,
      public: isPublic,
      t,
      pausedAt: this.pausedAt,
    });
    this.app.dataset.tone = tone;
    setText(this.state, state);
    this.notes.forEach((note, i) => setText(note, notes[i] ?? ''));
    setText(this.over, at < this.notice.until ? this.notice.text : over);
  }

  /** Holds what is on the page still, or lets it go on. What happens meanwhile is kept for then. */
  pause(on: boolean) {
    this.pausedAt = on ? (this.last?.t ?? Date.now()) : null;
    this.stream.hold(on);
    this.due = 0;
    if (!on && !this.isLive) this.speeds.show(null);
    this.say();
  }

  /** Shows a message over the globe for a few seconds. */
  tell(text: string) {
    this.notice = { text, until: performance.now() + NOTICE };
    this.say();
    setTimeout(() => this.say(), NOTICE + 100);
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
    // The figures and the list change once a second: any faster and they can't be read. A new country can't
    // wait, or its arc would be on the globe before its name is anywhere.
    if (at < this.due && !this.session.hasNews(s.flows)) {
      this.say();
      return;
    }
    this.due = at + 800;
    // Nothing measured is not the same as nothing moving.
    const rates = s.capture?.down ? null : s;
    this.stream.push(s.t, rates);
    const happened = this.session.take(s);
    if (this.pausedAt === null) this.show(s, rates);
    this.record(happened, s);
  }

  private show(s: Snapshot, rates: Snapshot | null) {
    this.last = s;
    this.say();
    this.speeds.show(rates);
    this.privacy.hidden = !s.public;
    setText(this.where, `${s.public ? 'A web server' : 'This machine'}${s.home.city ? ` in ${s.home.city}` : ''}`);
    this.list.show(s);
    this.log.show(this.session, this.list.grouping, s.t);
  }

  /** Shows what just happened everywhere at once: in the stream, in the list and on the globe. */
  private record({ countries, burst }: Happened, { capture }: Snapshot) {
    const showing = this.pausedAt === null;
    const inList = (key: string) => showing && this.list.grouping === 'countries' && this.list.flash(key);
    for (const a of countries) {
      this.stream.arrived(a.t, a.name);
      inList(a.key);
      if (showing) this.globe.announce(`New: ${a.name}`, a.id, [a.id]);
    }
    if (burst) {
      const text = `Burst of ${formatRate(burst.rate)}`;
      if (this.burst?.it === burst) setText(this.burst.words, text);
      else {
        this.burst = { it: burst, words: this.stream.mark(burst.t, 'burst', text) };
        if (burst.from) {
          inList(burst.from.key);
          if (showing) this.globe.announce(`Burst: ${burst.from.name}`, burst.from.id, burst.from.ids);
        }
      }
    }
    if (capture?.moved && capture.moved !== this.movedAt) {
      this.movedAt = capture.moved;
      this.stream.mark(capture.moved, 'moved', `Now on ${capture.iface}`);
    }
  }

  /** Lights what is under the pointer on the globe, here and there. */
  point(at: Pointed | null): ReadonlySet<string> | null {
    const by = this.list.grouping;
    const row = at?.cc && by === 'countries' ? this.list.find(at.cc) : undefined;
    if (at?.flow) this.tip.flow(at.flow, at.x, at.y);
    else if (at && row) this.tip.row(row, at.x, at.y);
    else this.tip.hide();
    if (row !== this.under?.row) {
      this.under = row ? { row, ids: new Set(row.ids) } : null;
      this.light();
    }
    this.list.mark(at?.flow ? groupOf(at.flow, by) : (row?.key ?? null));
    return at?.flow ? new Set([at.flow.id]) : (this.under?.ids ?? null);
  }

  /** Something on the globe was clicked: its row is pinned, or let go. */
  press({ flow, cc }: Pointed) {
    const by = this.list.grouping;
    const key = flow ? groupOf(flow, by) : by === 'countries' ? cc : null;
    if (key) this.list.pin(key);
  }

  private light() {
    const { lit, grouping, chosenHere } = this.list;
    this.globe.light(lit && chosenHere ? new Set(lit.row.ids) : null);
    this.globe.held = this.list.isPointedAt;
    this.globe.outline(grouping === 'countries' ? (this.under?.row.key ?? lit?.row.key ?? null) : null);
  }

  /** Runs after each frame of the globe: what has to keep up with it. */
  frame(dt: number) {
    this.stream.flow();
    this.list.ease(dt);
    const { lit, chosenHere } = this.list;
    if (!lit) return this.link.hide();
    // A row's busiest host may change by the second. The line stays at the one it went to.
    if (this.end === null || !lit.row.ids.includes(this.end)) this.end = lit.row.id;
    const to = this.globe.place(this.end);
    if (!to) return this.link.hide();
    const stage = this.stage.getBoundingClientRect();
    const row = lit.button.getBoundingClientRect();
    const body = this.body.getBoundingClientRect();
    const beside = stage.left >= row.right;
    const y = row.top + row.height / 2;
    if (beside && (y < body.top || y > body.bottom)) return this.link.hide(); // scrolled out of sight
    const place = { x: stage.left + to.x, y: stage.top + to.y, front: to.front };
    this.link.show(lit.row.key, lit.row.name, beside ? { x: row.right, y } : null, 2 * stage.left - body.right, place, chosenHere);
  }
}
