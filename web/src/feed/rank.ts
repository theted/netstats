import type { Flow } from './feed.ts';

export type Grouping = 'countries' | 'networks' | 'hosts';

export interface Row {
  key: string;
  name: string;
  up: number;
  down: number;
  /** The hosts in the row, for lighting up their arcs. */
  ids: string[];
  /** Where the row's busiest host is, to turn the globe to. */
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

/** The flows summed by country, network or host, busiest first. Silent rows are left out. */
export const rank = (flows: Flow[], by: Grouping, country: (cc: string) => string): Row[] => {
  const rows = new Map<string, Row & { most: number }>();
  for (const f of flows) {
    let key: string;
    let name: string;
    if (by === 'countries') {
      key = f.cc ?? '';
      name = f.cc ? country(f.cc) : 'Unknown country';
    } else if (by === 'networks') {
      key = f.host ? network(f.host) : '';
      name = key || 'No name seen';
    } else {
      key = f.id;
      name = f.proc ? `${flowName(f)} (${f.proc})` : flowName(f);
    }
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { key, name, up: 0, down: 0, ids: [], lat: f.lat, lon: f.lon, most: -1 }));
    row.up += f.up;
    row.down += f.down;
    row.ids.push(f.id);
    if (f.up + f.down > row.most) {
      row.most = f.up + f.down;
      row.lat = f.lat;
      row.lon = f.lon;
    }
  }
  return [...rows.values()]
    .filter((r) => r.up + r.down >= 1)
    .sort((a, b) => b.up + b.down - (a.up + a.down) || a.key.localeCompare(b.key));
};
