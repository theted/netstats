import { el, setText } from '../dom.ts';
import type { Grouping } from '../feed/rank.ts';
import type { Arrival, Burst, Session } from '../feed/session.ts';
import { clockTime, formatBytes, formatRate } from '../format.ts';
import { reducedMotion } from '../motion.ts';

/** How many things the log lists, and the height of each, as in the stylesheet. */
const LISTED = 4;
const ROW = 27;
const KINDS: Record<Grouping, string> = { countries: 'country', networks: 'network', hosts: 'host' };

interface Place {
  lat: number;
  lon: number;
}

/** What has happened since the page opened: what was moved, the busiest moment, and bursts and newcomers as they came. */
export class Log {
  private readonly section: HTMLElement;
  private readonly title: HTMLElement;
  private readonly moved: HTMLElement;
  private readonly peak: HTMLElement;
  private readonly list: HTMLElement;
  private readonly none: HTMLElement;
  private readonly onPick: (to: Place) => void;
  private readonly rows = new Map<Arrival | Burst, { li: HTMLElement; say: (now: number) => void }>();
  private by: Grouping = 'countries';

  constructor(parent: HTMLElement, onPick: (to: Place) => void) {
    this.onPick = onPick;
    this.section = el('section', 'log', parent);
    this.section.hidden = true;
    this.title = el('h2', '', this.section);
    this.title.title = 'Since you opened this page';
    this.moved = el('p', '', this.section);
    this.peak = el('p', '', this.section);
    this.list = el('ol', '', this.section);
    this.none = el('p', 'none', this.section);
  }

  show(s: Session, by: Grouping, now: number) {
    this.section.hidden = !s.since;
    setText(this.title, `Since ${clockTime(s.since, now)}`);
    setText(this.moved, `${formatBytes(s.down)} down, ${formatBytes(s.up)} up`);
    const { t, rate, who } = s.peak;
    setText(this.peak, rate ? `Busiest at ${clockTime(t, now)}: ${formatRate(rate)}${who && `, mostly ${who}`}` : '');

    const news = s.news(by).slice(0, LISTED);
    setText(this.none, news.length ? '' : `No new ${KINDS[by]} or burst yet`);
    const before = by === this.by ? this.rows.size : 0;
    if (by !== this.by) {
      this.list.replaceChildren();
      this.rows.clear();
      this.by = by;
    }
    for (const [item, { li }] of this.rows) {
      if (news.includes(item)) continue;
      li.remove();
      this.rows.delete(item);
    }
    const fresh = news.filter((n) => !this.rows.has(n));
    for (const item of fresh.toReversed()) this.rows.set(item, this.row(item));
    for (const item of news) {
      const row = this.rows.get(item)!;
      row.say(now);
      if (!before || !fresh.length || reducedMotion()) continue;
      // The newcomers push the others down.
      if (fresh.includes(item)) row.li.animate({ opacity: [0, 1] }, { duration: 400, delay: 120, fill: 'backwards' });
      else row.li.animate({ transform: [`translateY(${-fresh.length * ROW}px)`, 'translateY(0)'] }, { duration: 400, easing: 'cubic-bezier(.2, .8, .2, 1)', composite: 'add' });
    }
  }

  private row(item: Arrival | Burst) {
    const li = el('li', '', this.list);
    this.list.prepend(li); // newest first
    const button = el('button', '', li);
    const [time, name, note] = ['time', 'name', 'note'].map((c) => el('span', c, button));
    const place = 'from' in item ? item.from : item;
    button.disabled = !place;
    button.addEventListener('click', () => {
      const to = 'from' in item ? item.from : item;
      if (to) this.onPick(to);
    });
    const say = (now: number) => {
      setText(time, clockTime(item.t, now));
      // A burst may still be growing.
      setText(name, 'from' in item ? `Burst of ${formatRate(item.rate)}` : item.name);
      setText(note, 'from' in item ? (item.from?.name ?? '') : item.note);
    };
    return { li, say };
  }
}
