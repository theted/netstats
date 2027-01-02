const UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];

/** Bytes as a figure and its unit. The figure never takes more than three digits, so it keeps its place. */
export const bytesIn = (b: number): [figure: string, unit: string] => {
  let v = b;
  let u = 0;
  // Compared as they will be rounded: 999 600 B is 1.0 MB rather than 1000 kB.
  while (v >= 999.5 && u < UNITS.length - 1) {
    v /= 1000;
    u++;
  }
  return [v.toFixed(u > 0 && v < 9.95 ? 1 : 0), UNITS[u]];
};

export const formatBytes = (b: number) => bytesIn(b).join(' ');

/** Bytes per second, as formatBytes puts them. */
export const formatRate = (b: number) => `${formatBytes(b)}/s`;

/** "1 country", "16 countries". */
export const counted = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export const countryName = (cc: string) => {
  try {
    return regions.of(cc) ?? cc;
  } catch {
    return cc; // not a code Intl knows the shape of
  }
};

const DAY = 86_400_000;
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayAndTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** A moment as a clock shows it, with the day once that is no longer plain. */
export const clockTime = (t: number, now: number) => (now - t < DAY / 2 ? time : dayAndTime).format(t);

/** A span of time in its two largest units: "3 d 4 h", "5 h 12 min", "40 s". */
export const formatSpan = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  return m ? `${m} min` : `${s} s`;
};
