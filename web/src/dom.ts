const UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];

/** Bytes, in the largest unit that keeps the number under a thousand. */
export const formatBytes = (b: number) => {
  let v = b;
  let u = 0;
  while (v >= 1000 && u < UNITS.length - 1) {
    v /= 1000;
    u++;
  }
  return u === 0 ? `${Math.round(v)} B` : `${v.toFixed(v < 10 ? 1 : 0)} ${UNITS[u]}`;
};

/** Bytes per second, as formatBytes puts them. */
export const formatRate = (b: number) => `${formatBytes(b)}/s`;

export const el = (tag: string, className: string, parent: HTMLElement, text = '') => {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  parent.appendChild(e);
  return e;
};

/** Changes an element's text only if it is another: writing the same again still costs a layout. */
export const setText = (e: HTMLElement, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export const countryName = (cc: string) => {
  try {
    return regions.of(cc) ?? cc;
  } catch {
    return cc; // not a code Intl knows the shape of
  }
};
