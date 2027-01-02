import { el, setText } from '../dom.ts';
import { bytesIn } from '../format.ts';

/** The two live speeds, at the head of the stream: each stands on its own side, as its traffic does. */
export class Speeds {
  private readonly figures: Record<'down' | 'up', { figure: HTMLElement; unit: HTMLElement }>;

  constructor(parent: HTMLElement) {
    const list = el('dl', 'speeds', parent);
    const side = (name: 'down' | 'up') => {
      const box = el('div', name, list);
      el('dt', '', box, name);
      const value = el('dd', '', box);
      return { figure: el('span', 'figure', value), unit: el('span', 'unit', value) };
    };
    this.figures = { down: side('down'), up: side('up') };
    this.show(null);
  }

  /** Shows the rates, or dashes when nobody knows them. */
  show(rates: { up: number; down: number } | null) {
    for (const way of ['down', 'up'] as const) {
      const [figure, unit] = rates ? bytesIn(rates[way]) : ['–'];
      setText(this.figures[way].figure, figure);
      setText(this.figures[way].unit, unit ? ` ${unit}/s` : '');
    }
  }
}
