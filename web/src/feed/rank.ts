import type { Flow } from './feed.ts';

export type Grouping = 'countries' | 'networks' | 'hosts';

export interface Row {
  key: string;
  name: string;
  up: number;
  down: number;
  /** The hosts in the row, for lighting up their arcs. */
  ids: string[];
  /** The row's busiest host, and where it is, to point at and to turn the globe to. */
  id: string;
  lat: number;
  lon: number;
}

/** Endings under which names are registered one label further down, as in example.co.uk. */
const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gov', 'net', 'or', 'org']);

/** The domain a host name belongs to: who it is, without which of their machines. */
export const network = (host: string) => {
  const labels = host.toLowerCase().split('.');
  const take = labels.length > 2 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-take).join('.');
};

const place = (f: Flow) => [f.city, f.cc].filter(Boolean).join(', ') || 'unknown place';

/** The label a person would recognise: the DNS name if one was seen, else the address, else the place. */
export const flowName = (f: Flow) => f.host || f.ip || place(f);

/** The key of the row a host belongs in: a country's code, a domain or its own id. Empty for a country or name nobody knows. */
export const groupOf = (f: Flow, by: Grouping) => {
  if (by === 'hosts') return f.id;
  return (by === 'countries' ? f.cc : f.host && network(f.host)) || '';
};

/** The flows summed by country, network or host, busiest first. Silent rows are left out. */
export const rank = (flows: Flow[], by: Grouping, country: (cc: string) => string): Row[] => {
  const rows = new Map<string, Row & { most: number }>();
  for (const f of flows) {
    const key = groupOf(f, by);
    const name = {
      countries: () => (key ? country(key) : 'Unknown country'),
      networks: () => key || 'No name seen',
      hosts: () => (f.proc ? `${flowName(f)} (${f.proc})` : flowName(f)),
    }[by]();
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { key, name, up: 0, down: 0, ids: [], id: f.id, lat: f.lat, lon: f.lon, most: -1 }));
    row.up += f.up;
    row.down += f.down;
    row.ids.push(f.id);
    if (f.up + f.down > row.most) {
      row.most = f.up + f.down;
      row.id = f.id;
      row.lat = f.lat;
      row.lon = f.lon;
    }
  }
  return [...rows.values()]
    .filter((r) => r.up + r.down >= 1)
    .toSorted((a, b) => b.up + b.down - (a.up + a.down) || a.key.localeCompare(b.key));
};

/** A row takes another's place once it is this many times as busy. */
const CLEARLY = 1.25;

/**
 * Ranked rows in an order close to the one before, so that two that are about as busy don't trade places
 * every second: a row moves up only when it is clearly ahead of one above it.
 */
export const settle = (rows: Row[], before: string[]): Row[] => {
  const place = new Map(before.map((key, i) => [key, i]));
  const order = rows.filter((r) => place.has(r.key)).toSorted((a, b) => place.get(a.key)! - place.get(b.key)!);
  for (const row of rows) if (!place.has(row.key)) order.push(row);
  const rate = (r: Row) => r.up + r.down;
  for (const [i, row] of [...order.entries()]) {
    const to = order.findIndex((r) => rate(row) > rate(r) * CLEARLY);
    if (to < 0 || to >= i) continue;
    order.splice(i, 1);
    order.splice(to, 0, row);
  }
  return order;
};
