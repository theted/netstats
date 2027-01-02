import { el } from '../dom.ts';
import type { Flow } from '../feed/feed.ts';
import { flowName, type Row } from '../feed/rank.ts';
import { counted, countryName, formatRate } from '../format.ts';

/** Words beside the pointer, for the host or the country under it on the globe. */
export class Tip {
  private readonly box: HTMLElement;
  private readonly stage: HTMLElement;
  private of: Flow | Row | null = null;

  constructor(stage: HTMLElement) {
    this.stage = stage;
    this.box = el('div', 'tip', stage);
  }

  hide() {
    this.of = null;
    this.box.classList.remove('show');
  }

  flow(f: Flow, x: number, y: number) {
    const name = flowName(f);
    const place = [f.city, f.cc && countryName(f.cc)].filter(Boolean).join(', ');
    this.say(f, x, y, name, [
      [f.host ? f.ip : '', place].filter((s) => s && s !== name).join(', '),
      [f.proc, `${f.proto}/${f.port}`, f.rtt ? `${Math.round(f.rtt)} ms away` : ''].filter(Boolean).join(', '),
    ]);
  }

  row(r: Row, x: number, y: number) {
    this.say(r, x, y, r.name, [counted(r.ids.length, 'host')]);
  }

  /** Writes the words when they are of something else, or of a newer snapshot, and keeps them by the pointer. */
  private say(of: Flow | Row, x: number, y: number, name: string, lines: string[]) {
    if (of !== this.of) {
      this.of = of;
      this.box.replaceChildren();
      el('div', 'head', this.box, name);
      for (const line of lines) if (line) el('div', 'sub', this.box, line);
      el('div', 'down', this.box, `${formatRate(of.down)} down`);
      el('div', 'up', this.box, `${formatRate(of.up)} up`);
      this.box.classList.add('show');
    }
    // Kept inside the globe's box, on the other side of the pointer near its far edges.
    const { offsetWidth: w, offsetHeight: h } = this.box;
    const left = x + 16 + w > this.stage.clientWidth ? x - 16 - w : x + 16;
    const top = y + 16 + h > this.stage.clientHeight ? y - 16 - h : y + 16;
    this.box.style.transform = `translate(${Math.max(0, left)}px, ${Math.max(0, top)}px)`;
  }
}
