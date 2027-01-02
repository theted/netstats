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

const GROUPINGS: Grouping[] = ['countries', 'networks', 'hosts'];
/** Whatever shows up this soon after the page opened, in milliseconds, was already there. */
const SETTLE = 5000;
/** Most arrivals kept to show, and most names remembered as seen, of each kind. */
const KEPT = 10;
const REMEMBERED = 20_000;

/**
 * What has happened since the page opened: the bytes moved, the busiest moment, and who showed up for
 * the first time. It is worked out here from what the collector sends anyway, and goes with the page.
 */
export class Session {
  /** When the first snapshot came; 0 before that. */
  since = 0;
  up = 0;
  down = 0;
  /** The highest total rate. who made up at least half of it, if anyone did. */
  peak = { t: 0, rate: 0, who: '' };
  readonly newest: Record<Grouping, Arrival[]> = { countries: [], networks: [], hosts: [] };
  private readonly seen: Record<Grouping, Set<string>> = { countries: new Set(), networks: new Set(), hosts: new Set() };
  /** Where the collector's own totals stood when this page began counting them. */
  private base: { since: number; up: number; down: number } | null = null;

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

  /** Takes a snapshot, about once a second. Returns the countries that were new. */
  take(s: Pick<Snapshot, 't' | 'up' | 'down' | 'flows'>): Arrival[] {
    if (!this.since) this.since = s.t;
    const settled = s.t - this.since >= SETTLE;
    const rows = Object.fromEntries(GROUPINGS.map((g) => [g, rank(s.flows, g, this.country)])) as Record<Grouping, Row[]>;
    const rate = s.up + s.down;
    if (rate > this.peak.rate) {
      const half = (r?: Row) => (r?.key && r.up + r.down >= rate / 2 ? r.name : '');
      this.peak = { t: s.t, rate, who: half(rows.networks[0]) || half(rows.countries[0]) };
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
    return fresh.countries;
  }

  private arrival(g: Grouping, row: Row, flows: Flow[], t: number): Arrival {
    const f = flows.find((x) => x.id === row.ids[0])!;
    const note = g === 'countries' ? f.city : f.cc && this.country(f.cc);
    return { key: row.key, name: row.name, note: note ?? '', t, id: f.id, lat: row.lat, lon: row.lon };
  }
}
