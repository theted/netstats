import type { Flow, Snapshot, Stats } from './feed.ts';
import { rank, type Grouping, type Row } from './rank.ts';

/** A country, network or host the page had not seen before. */
export interface Arrival {
  key: string;
  name: string;
  /** More about it: a country's city, or the country of anything else. */
  note: string;
  /** When it was first seen, in unix milliseconds by the collector's clock. */
  t: number;
  /** The host that brought it, for finding its arc. */
  id: string;
  lat: number;
  lon: number;
}

/** A while in which far more was moved than usual. */
export interface Burst {
  t: number;
  /** Its highest rate so far. */
  rate: number;
  /** The country that made up at least half of it, if one did. */
  from: Row | null;
}

/** What one snapshot brought: countries not seen before, and the burst it began or took higher. */
export interface Happened {
  countries: Arrival[];
  burst: Burst | null;
}

const GROUPINGS: Grouping[] = ['countries', 'networks', 'hosts'];
/** Whatever shows up this soon after the page opened, in milliseconds, was already there. */
const SETTLE = 5000;
/** Most arrivals and bursts kept to show, and most names remembered as seen, of each kind. */
const KEPT = 10;
const REMEMBERED = 20_000;

/** What is usual is the middle one of this many totals, a second apart, and takes this many to know. */
const USUAL = 30;
const KNOWN = 8;
/** A burst is this many times the usual, and at least this much more of it, in bytes a second. */
const TIMES = 2.5;
const MORE = 50_000;
/** What goes on for longer than this, in milliseconds, is the new usual. */
const LONGEST = 30_000;

const total = (r: { up: number; down: number }) => r.up + r.down;
const median = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1];

/**
 * What has happened since the page opened: the bytes moved, the busiest moment, the bursts, and who showed
 * up for the first time. It is worked out here from what the collector sends anyway, and goes with the page.
 */
export class Session {
  /** When the first snapshot came; 0 before that. */
  since = 0;
  up = 0;
  down = 0;
  /** The highest total rate. who made up at least half of it, if anyone did. */
  peak = { t: 0, rate: 0, who: '' };
  /** The latest of each, newest first. */
  readonly newest: Record<Grouping, Arrival[]> = { countries: [], networks: [], hosts: [] };
  bursts: Burst[] = [];
  private readonly seen: Record<Grouping, Set<string>> = { countries: new Set(), networks: new Set(), hosts: new Set() };
  /** Where the collector's own totals stood when this page began counting them. */
  private base: { since: number; up: number; down: number } | null = null;
  private readonly recent: number[] = [];
  /** The burst that is still going on. */
  private going: Burst | null = null;
  private readonly country: (cc: string) => string;

  constructor(country: (cc: string) => string) {
    this.country = country;
  }

  /**
   * Takes the collector's running totals. They go on while the tab is hidden, so what was moved then
   * counts too. A collector that has been restarted counts from zero again; this goes on from there.
   */
  count(s: Stats) {
    if (!this.base) this.base = { since: s.since, up: s.up, down: s.down };
    else if (this.base.since !== s.since) this.base = { since: s.since, up: -this.up, down: -this.down };
    this.up = s.up - this.base.up;
    this.down = s.down - this.base.down;
  }

  /** Whether a snapshot holds a country not seen before, so the page need not wait to take it. */
  hasNews(flows: Flow[]) {
    return flows.some((f) => f.cc && !this.seen.countries.has(f.cc) && total(f) >= 1);
  }

  /** Takes a snapshot, about once a second. */
  take(s: Pick<Snapshot, 't' | 'up' | 'down' | 'flows'>): Happened {
    if (!this.since) this.since = s.t;
    const settled = s.t - this.since >= SETTLE;
    const rows = Object.fromEntries(GROUPINGS.map((g) => [g, rank(s.flows, g, this.country)])) as Record<Grouping, Row[]>;
    const rate = total(s);
    const half = (r?: Row) => (r?.key && total(r) >= rate / 2 ? r : null);
    if (rate > this.peak.rate) {
      this.peak = { t: s.t, rate, who: (half(rows.networks[0]) ?? half(rows.countries[0]))?.name ?? '' };
    }
    const fresh: Record<Grouping, Arrival[]> = { countries: [], networks: [], hosts: [] };
    for (const g of GROUPINGS) {
      const seen = this.seen[g];
      for (const row of rows[g]) {
        if (!row.key || seen.has(row.key)) continue; // no key: hosts nobody knows the country or name of
        seen.add(row.key);
        if (seen.size > REMEMBERED) seen.delete(seen.values().next().value!);
        if (settled) fresh[g].push(this.arrival(g, row, s.flows, s.t));
      }
      this.newest[g] = [...fresh[g], ...this.newest[g]].slice(0, KEPT);
    }
    return { countries: fresh.countries, burst: this.burst(s.t, rate, half(rows.countries[0])) };
  }

  /** Arrivals of one kind and bursts together, newest first. */
  news(by: Grouping): (Arrival | Burst)[] {
    return [...this.newest[by], ...this.bursts].toSorted((a, b) => b.t - a.t);
  }

  /** Follows the total rate. Returns the burst it just began, or took higher. */
  private burst(t: number, rate: number, from: Row | null): Burst | null {
    const usual = this.recent.length >= KNOWN ? median(this.recent) : Infinity;
    this.recent.push(rate);
    if (this.recent.length > USUAL) this.recent.shift();
    const now = this.going;
    if (!now) {
      if (rate < Math.max(usual * TIMES, usual + MORE)) return null;
      this.going = { t, rate, from };
      this.bursts = [this.going, ...this.bursts].slice(0, KEPT);
      return this.going;
    }
    if (rate < now.rate / 2 || t - now.t > LONGEST) this.going = null;
    if (rate <= now.rate) return null;
    now.rate = rate;
    now.from = from ?? now.from;
    return now;
  }

  private arrival(g: Grouping, row: Row, flows: Flow[], t: number): Arrival {
    const f = flows.find((x) => x.id === row.id)!;
    const note = g === 'countries' ? f.city : f.cc && this.country(f.cc);
    return { key: row.key, name: row.name, note: note ?? '', t, id: f.id, lat: row.lat, lon: row.lon };
  }
}
