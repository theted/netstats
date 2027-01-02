import { el } from '../dom.ts';
import { formatRate } from '../format.ts';
import { arcWidth, LEGEND_RATES } from '../globe/scale.ts';
import { cornerSheet, ICONS } from './corner.ts';

const KEYS = [
  ['Space', 'Pause, or go on'],
  ['H', 'Turn the globe home'],
  ['S', 'Stats'],
  ['B', 'Glow on or off'],
  ['P', 'Save a picture'],
  ['?', 'This help'],
];

/** How wide an arc is at a few rates. */
export const widths = (parent: HTMLElement) => {
  const box = el('p', 'widths', parent);
  for (const rate of LEGEND_RATES) {
    const item = el('span', '', box);
    el('i', '', item).style.height = `${arcWidth(rate)}px`;
    el('span', '', item, formatRate(rate).replace('.0', ''));
  }
};

/** The button and the sheet that say how to read the page and what the keys do. */
export const help = (corner: HTMLElement) => {
  const sheet = cornerSheet(corner, 'help', 'How to read this', ICONS.help);
  const say = (text: string) => el('p', '', sheet, text);
  say('Each arc is a host this machine is talking to. The wider the arc, the more it moves:');
  widths(sheet);
  const ways = el('p', 'ways', sheet);
  el('span', 'down', ways, 'mostly download');
  el('span', 'up', ways, 'mostly upload');
  say('Pulses run along it, and take longer to a host that is slow to answer. The lit side of the earth is in daylight now.');
  say('Between the list and the globe run the last two minutes: downloads on the side of the list, uploads on the side of the globe.');
  say('Point at a row, a host or a country to see where it belongs. Click a row to turn the globe there. Drag to turn it, scroll or pinch to zoom.');
  const keys = el('dl', 'keys', sheet);
  for (const [key, does] of KEYS) {
    el('kbd', '', el('dt', '', keys), key);
    el('dd', '', keys, does);
  }
  return sheet;
};
