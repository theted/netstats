import { el, setText } from '../dom.ts';
import type { Stats } from '../feed/feed.ts';
import { countryName, formatBytes, formatRate, formatSpan } from '../format.ts';
import { cornerSheet, ICONS } from './corner.ts';
import { bar } from './bar.ts';

/** How many countries and services the panel lists. */
const COUNTRIES = 6;
const SERVICES = 5;

/** Names for the services most traffic goes to, by protocol/port. */
const SERVICE_NAMES: Record<string, string> = {
  'tcp/443': 'https',
  'udp/443': 'quic',
  'tcp/80': 'http',
  'tcp/8080': 'http',
  'tcp/8443': 'https',
  'tcp/22': 'ssh',
  'udp/53': 'dns',
  'tcp/53': 'dns',
  'tcp/853': 'dns/tls',
  'udp/123': 'ntp',
  'tcp/25': 'smtp',
  'tcp/465': 'smtp',
  'tcp/587': 'smtp',
  'tcp/993': 'imap',
  'tcp/3389': 'rdp',
  'tcp/9418': 'git',
  'udp/3478': 'stun',
  'udp/1194': 'openvpn',
  'udp/51820': 'wireguard',
  'udp/27015': 'steam',
};

const count = (n: number) => n.toLocaleString('en');

/** A section with the bytes moved over a span of time: both ways together, and each way beside it. */
const totals = (parent: HTMLElement, title: string) => {
  const section = el('section', 'totals', parent);
  const name = el('h3', '', section, title);
  const span = el('p', 'span', section);
  const total = el('p', 'total', section);
  const ways = el('p', 'ways', section);
  const [down, up] = [el('span', 'down', ways), el('span', 'up', ways)];
  return {
    section,
    name,
    show(t: { up: number; down: number }, ms: number) {
      setText(span, formatSpan(ms));
      setText(total, formatBytes(t.up + t.down));
      setText(down, `${formatBytes(t.down)} down`);
      setText(up, `${formatBytes(t.up)} up`);
    },
  };
};

interface Rank {
  name: string;
  /** Dim text after the name. */
  note?: string;
  cells: [string, string];
  /** For the bar behind the row, against the longest. */
  size: number;
}

/** Rows of a ranked list: a name, two value columns, and a bar behind each row for its size. The column ranked by is the bright one. */
const ranks = (list: HTMLElement, rows: Rank[], by: 0 | 1) => {
  list.replaceChildren();
  const most = Math.max(1, ...rows.map((r) => r.size));
  for (const r of rows) {
    const li = el('li', '', list);
    bar(li)(r.size / most);
    const name = el('span', 'name', li, r.name);
    if (r.note) el('span', 'note', name, ` ${r.note}`);
    r.cells.forEach((text, i) => el('span', i === by ? 'value' : 'value dim', li, text));
  }
};

/**
 * The bars button in the top right corner and the sheet it opens: running totals since the
 * collector started and since the machine booted, and where the traffic went.
 */
export class StatsSheet {
  private readonly sheet: HTMLElement;
  private readonly waiting: HTMLElement;
  private readonly body: HTMLElement;
  private readonly start: ReturnType<typeof totals>;
  private readonly boot: ReturnType<typeof totals>;
  private readonly bootNote: HTMLElement;
  private readonly peak: HTMLElement;
  private readonly hosts: HTMLElement;
  private readonly countryCount: HTMLElement;
  private readonly farthest: HTMLElement;
  private readonly countries: HTMLElement;
  private readonly services: HTMLElement;
  private readonly sorts: HTMLButtonElement[] = [];
  /** Countries ranked by hosts (0) or by traffic (1). */
  private by: 0 | 1 = 0;
  private last: { stats: Stats; now: number } | null = null;

  constructor(corner: HTMLElement) {
    this.sheet = cornerSheet(corner, 'stats', 'Stats', ICONS.bars);
    this.sheet.addEventListener('toggle', () => this.render());
    this.waiting = el('p', 'note', this.sheet, 'Waiting for the first totals.');
    this.body = el('div', '', this.sheet);
    this.body.hidden = true;

    this.start = totals(this.body, 'Since the collector started');
    this.start.name.title = 'Traffic with internet hosts since the collector started';
    const facts = el('dl', '', this.body);
    const fact = (term: string) => {
      el('dt', '', facts, term);
      return el('dd', '', facts);
    };
    this.peak = fact('Peak');
    this.hosts = fact('Hosts');
    this.hosts.title = 'Distinct remote hosts, estimated';
    this.countryCount = fact('Countries');
    this.farthest = fact('Farthest');

    this.boot = totals(this.body, 'Since the machine booted');
    this.bootNote = el('p', 'note', this.boot.section);

    const countries = el('section', '', this.body);
    const head = el('div', 'ranked', countries);
    el('h3', '', head, 'Countries');
    for (const [i, text] of ['hosts', 'traffic'].entries()) {
      const sort = el('button', 'sort', head, text);
      sort.title = `Rank by ${text}`;
      sort.addEventListener('click', () => {
        this.by = i as 0 | 1;
        this.render();
      });
      this.sorts.push(sort);
    }
    this.countries = el('ol', 'ranks', countries);

    const services = el('section', '', this.body);
    el('h3', '', services, 'Services');
    this.services = el('ol', 'ranks', services);
  }

  /** Takes the latest totals; now is the collector's clock, so spans of time ignore this one's. */
  update(stats: Stats, now: number) {
    this.last = { stats, now };
    this.render();
  }

  toggle() {
    this.sheet.togglePopover();
  }

  private render() {
    if (!this.last || !this.sheet.matches(':popover-open')) return;
    const { stats: s, now } = this.last;
    this.waiting.hidden = true;
    this.body.hidden = false;

    this.start.show(s, now - s.since);
    setText(this.peak, `${formatRate(s.peakDown)} down, ${formatRate(s.peakUp)} up`);
    setText(this.hosts, count(s.hosts));
    setText(this.countryCount, count(s.countryCount));
    const far = s.farthest;
    const place = far && [far.city, far.cc && countryName(far.cc)].filter(Boolean).join(', ');
    setText(this.farthest, far ? [`${count(far.km)} km`, place].filter(Boolean).join(', ') : 'Not known yet');

    this.boot.section.hidden = !s.iface || !s.boot;
    if (s.iface && s.boot) {
      this.boot.show(s.iface, now - s.boot);
      setText(this.bootNote, `All of ${s.iface.name ?? 'its network interface'}, the LAN included`);
    }

    const bytes = s.up + s.down || 1;
    const metric = (c: Stats['countries'][number]) => (this.by === 0 ? c.hosts : c.bytes);
    const countries = s.countries.toSorted((a, b) => metric(b) - metric(a) || b.bytes - a.bytes).slice(0, COUNTRIES);
    ranks(
      this.countries,
      countries.map((c) => ({ name: countryName(c.cc), cells: [count(c.hosts), formatBytes(c.bytes)], size: metric(c) })),
      this.by,
    );
    for (const [i, b] of this.sorts.entries()) b.setAttribute('aria-pressed', String(i === this.by));

    const services = s.services.toSorted((a, b) => b.bytes - a.bytes).slice(0, SERVICES);
    ranks(
      this.services,
      services.map((v) => {
        const key = `${v.proto}/${v.port}`;
        const known = SERVICE_NAMES[key];
        const percent = (v.bytes / bytes) * 100;
        const share = percent < 1 ? '<1%' : `${Math.round(percent)}%`;
        return { name: known ?? (v.port ? key : 'other ip'), note: known && key, cells: [formatBytes(v.bytes), share], size: v.bytes };
      }),
      0,
    );
  }
}
