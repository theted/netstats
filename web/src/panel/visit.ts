import { el, formatBytes, formatRate, setText } from '../dom.ts';
import type { Grouping } from '../feed/rank.ts';
import type { Arrival, Session } from '../feed/session.ts';

/** How many arrivals the section lists. */
const LISTED = 3;
const KINDS: Record<Grouping, string> = { countries: 'countries', networks: 'networks', hosts: 'hosts' };

const DAY = 86_400_000;
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayAndTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** A moment as a clock shows it, with the day once that is no longer plain. */
export const clockTime = (t: number, now: number) => (now - t < DAY / 2 ? time : dayAndTime).format(t);

/** The section on what has happened since the page opened. */
export class Visit {
  private readonly section: HTMLElement;
  private readonly title: HTMLElement;
  private readonly down: HTMLElement;
  private readonly up: HTMLElement;
  private readonly peak: HTMLElement;
  private readonly lead: HTMLElement;
  private readonly list: HTMLElement;
  private readonly rows: { li: HTMLElement; time: HTMLElement; name: HTMLElement; note: HTMLElement; arrival: Arrival | null }[] = [];

  constructor(side: HTMLElement, onPick: (a: Arrival) => void) {
    this.section = el('section', 'visit', side);
    this.section.hidden = true;
    const head = el('div', 'visit-head', this.section);
    this.title = el('h2', '', head);
    this.title.title = 'Since you opened this page';
    const moved = el('p', 'moved', head);
    this.down = el('span', 'down', moved);
    this.down.title = 'Downloaded since then';
    this.up = el('span', 'up', moved);
    this.up.title = 'Uploaded since then';
    this.peak = el('p', '', this.section);
    this.lead = el('p', 'lead', this.section);
    this.list = el('ol', '', this.section);
    for (let i = 0; i < LISTED; i++) {
      const li = el('li', '', this.list);
      const button = el('button', '', li);
      const row = { li, time: el('span', 'time', button), name: el('span', 'name', button), note: el('span', 'note', button), arrival: null as Arrival | null };
      button.addEventListener('click', () => row.arrival && onPick(row.arrival));
      this.rows.push(row);
    }
  }

  show(s: Session, by: Grouping, now: number) {
    this.section.hidden = !s.since;
    setText(this.title, `Since ${clockTime(s.since, now)}`);
    setText(this.down, formatBytes(s.down));
    setText(this.up, formatBytes(s.up));
    const { t, rate, who } = s.peak;
    setText(this.peak, rate ? `Busiest at ${clockTime(t, now)}: ${formatRate(rate)}${who && `, mostly ${who}`}` : '');
    const newest = s.newest[by];
    setText(this.lead, newest.length ? `Newest ${KINDS[by]}` : `No new ${KINDS[by]} yet`);
    this.rows.forEach((row, i) => {
      const a = (row.arrival = newest[i] ?? null);
      row.li.hidden = !a;
      if (!a) return;
      setText(row.time, clockTime(a.t, now));
      setText(row.name, a.name);
      setText(row.note, a.note);
    });
  }
}
