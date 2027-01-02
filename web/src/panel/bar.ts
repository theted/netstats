import { el } from '../dom.ts';

/** A bar as long as a share of the list's width, behind a row's words: download first, then upload. */
export const bar = (parent: HTMLElement) => {
  const box = el('span', 'bar', parent);
  const [down, up] = [el('i', 'down', box), el('i', 'up', box)];
  return (downShare: number, upShare = 0) => {
    down.style.transform = `scaleX(${downShare.toFixed(4)})`;
    up.style.transform = `translateX(${(downShare * 100).toFixed(2)}%) scaleX(${upShare.toFixed(4)})`;
  };
};
