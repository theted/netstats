import { el, formatRate } from '../dom.ts';
import { ceiling, History, SPAN, type Sample } from '../feed/history.ts';

const W = 300;
const H = 96;
const SVG = 'http://www.w3.org/2000/svg';

const shape = (parent: SVGElement, name: string, className: string) => {
  const e = document.createElementNS(SVG, name);
  e.setAttribute('class', className);
  parent.appendChild(e);
  return e;
};

/**
 * The last two minutes: downloads above the middle line and uploads below it, both on one scale.
 * Pointing at it, or focusing it and using the arrow keys, reads out a moment.
 */
export class Chart {
  private readonly history = new History();
  private readonly svg: SVGSVGElement;
  private readonly areas: Record<'down' | 'up', { fill: SVGElement; line: SVGElement }>;
  private readonly cursor: SVGElement;
  private readonly scale: HTMLElement;
  private readonly readout: HTMLElement;
  private readonly mark: SVGElement;
  private now = 0;
  private markAt = -Infinity;
  /** While the page is paused, the samples that have come since; null otherwise. */
  private waiting: Sample[] | null = null;
  /** The moment being read out, as milliseconds before now; null shows none. */
  private ago: number | null = null;

  constructor(parent: HTMLElement) {
    const figure = el('figure', 'chart', parent);
    this.scale = el('div', 'scale', figure);
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.setAttribute('preserveAspectRatio', 'none');
    this.svg.setAttribute('role', 'img');
    this.svg.setAttribute('tabindex', '0');
    figure.appendChild(this.svg);
    const series = (name: 'down' | 'up') => ({ fill: shape(this.svg, 'path', `fill ${name}`), line: shape(this.svg, 'path', `line ${name}`) });
    this.areas = { down: series('down'), up: series('up') };
    shape(this.svg, 'path', 'axis').setAttribute('d', `M0 ${H / 2}H${W}`);
    this.mark = shape(this.svg, 'path', 'mark');
    this.cursor = shape(this.svg, 'path', 'cursor');
    const times = el('figcaption', '', figure);
    el('span', '', times, '2 min ago');
    this.readout = el('span', 'readout', times);
    el('span', '', times, 'now');

    this.svg.addEventListener('pointermove', (e) => {
      const r = this.svg.getBoundingClientRect();
      this.ago = (1 - (e.clientX - r.left) / r.width) * SPAN;
      this.draw();
    });
    const clear = () => {
      this.ago = null;
      this.draw();
    };
    this.svg.addEventListener('pointerleave', clear);
    this.svg.addEventListener('blur', clear);
    this.svg.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: 1000, ArrowRight: -1000 }[e.key];
      if (!step) return;
      e.preventDefault();
      this.ago = Math.min(SPAN, Math.max(0, (this.ago ?? 0) + step));
      this.draw();
    });
  }

  /** Holds the chart still, and afterwards brings it up to date with what it missed. */
  hold(on: boolean) {
    const missed = this.waiting ?? [];
    this.waiting = on ? [] : null;
    for (const s of missed) this.history.push(s);
    if (missed.length) this.advance(missed.at(-1)!.t);
  }

  /** Marks the moment the capture moved to another interface. */
  moved(t: number) {
    this.markAt = t;
  }

  push(s: Sample) {
    if (this.waiting) {
      this.waiting.push(s);
      if (this.waiting.length > SPAN / 1000) this.waiting.shift();
      return;
    }
    this.history.push(s);
    this.now = s.t;
    this.draw();
  }

  /** Moves time on with nothing to add, as while the connection is down. */
  advance(now: number) {
    if (this.waiting) return;
    this.now = now;
    this.draw();
  }

  private draw() {
    const runs = this.history.runs(this.now);
    const all = runs.flat();
    const top = ceiling(Math.max(0, ...all.map((s) => Math.max(s.up, s.down))));
    this.scale.textContent = formatRate(top);
    const x = (s: Sample) => (1 - (this.now - s.t) / SPAN) * W;
    for (const name of ['down', 'up'] as const) {
      const y = (s: Sample) => H / 2 + ((name === 'down' ? -1 : 1) * (s[name] / top) * (H - 2)) / 2;
      let line = '';
      let fill = '';
      for (const run of runs) {
        const points = run.map((s) => `${x(s).toFixed(1)} ${y(s).toFixed(1)}`).join('L');
        line += `M${points}`;
        fill += `M${x(run[0]).toFixed(1)} ${H / 2}L${points}L${x(run.at(-1)!).toFixed(1)} ${H / 2}Z`;
      }
      this.areas[name].line.setAttribute('d', line);
      this.areas[name].fill.setAttribute('d', fill);
    }

    const since = this.now - this.markAt;
    this.mark.setAttribute('d', since < SPAN ? `M${((1 - since / SPAN) * W).toFixed(1)} 0V${H}` : '');

    const peak = (name: 'up' | 'down') => formatRate(Math.max(0, ...all.map((s) => s[name])));
    this.svg.setAttribute('aria-label', `Traffic over the last two minutes. Peak download ${peak('down')}, peak upload ${peak('up')}.`);

    const at = this.ago === null ? null : this.now - this.ago;
    const picked = at === null ? undefined : all.find((s) => Math.abs(s.t - at) <= 700);
    this.cursor.setAttribute('d', at === null ? '' : `M${((1 - this.ago! / SPAN) * W).toFixed(1)} 0V${H}`);
    this.readout.textContent =
      at === null ? '' : picked ? `↓ ${formatRate(picked.down)}  ↑ ${formatRate(picked.up)}` : 'nothing measured';
  }
}
