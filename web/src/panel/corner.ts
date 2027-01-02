import { el } from '../dom.ts';

const icon = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const ICONS = {
  pause: icon('<path d="M8.5 5.5v13M15.5 5.5v13"/>'),
  play: icon('<path d="M8 5l11 7-11 7z"/>'),
  camera: icon('<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.4"/>'),
  bars: icon('<path d="M4 20h16M7 16v-4M12 16V6M17 16V9"/>'),
  sliders: icon('<path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.6"/><circle cx="8" cy="16" r="2.6"/>'),
  help: icon('<path d="M8.6 9.2a3.5 3.5 0 1 1 5 3.2c-1 .5-1.6 1.1-1.6 2.3"/><path d="M12 18.4v.1"/>'),
};

/** A button in the top right corner. */
export const cornerButton = (corner: HTMLElement, title: string, svg: string) => {
  const button = el('button', 'tool', corner);
  button.innerHTML = svg;
  label(button, title);
  return button;
};

export const label = (button: HTMLElement, title: string) => {
  button.title = title;
  button.setAttribute('aria-label', title);
};

/**
 * A button in the top right corner and the sheet it opens. The sheet is a popover, so it closes on
 * Escape or a click elsewhere, opening it closes any other, and it leaves the globe free to drag
 * while it's open.
 */
export const cornerSheet = (corner: HTMLElement, id: string, title: string, svg: string) => {
  cornerButton(corner, title, svg).setAttribute('popovertarget', id);
  const sheet = el('div', `sheet ${id}`, corner);
  sheet.id = id;
  sheet.setAttribute('popover', '');
  const head = el('div', 'head', sheet);
  el('h2', '', head, title);
  const close = el('button', 'close', head, '×');
  close.setAttribute('aria-label', 'Close');
  close.setAttribute('popovertarget', id);
  close.setAttribute('popovertargetaction', 'hide');
  return sheet;
};
