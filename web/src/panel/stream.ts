import { el, setText, shape } from '../dom.ts';
import { ceiling, guide, History, SPAN, width, type Sample } from '../feed/history.ts';
import { formatRate } from '../format.ts';
import { clamp } from '../math.ts';
import { reducedMotion } from '../motion.ts';

/**
 * The stream shows the moment this long ago, in milliseconds, so that each new sample arrives out of
 * sight and slides in, rather than appearing as a step.
 */
const LAG = 1100;
/** Room for a line of words, in pixels: of two things that happened closer together, the older makes way. */
const LINE = 19;
/** Countries that turn up within this long of each other, in milliseconds, share a line. */
const TOGETHER = 3000;

type Way = 'down' | 'up';

interface Mark {
  t: number;
  box: HTMLElement;
  words: HTMLElement;
  /** The countries it names, if that is what it is about. */
  names: string[];
}

/**
 * The last two minutes as a stream that runs between the list and the globe, away from now: what comes
 * in swells toward the list, and what goes out toward the globe. What happened is written at its moment
 * in it. It runs down the page, or on a tall screen across it. Pointing at it, or focusing it and using
 * the arrow keys, reads out a moment.
 */
export class Stream {
  private readonly history = new History();
  private readonly box: HTMLElement;
  /** What moves with time: the picture, which is clipped, and the words, which are not. */
  private readonly flowing: HTMLElement[];
  private readonly svg: SVGSVGElement;
  private readonly areas: Record<Way, { fill: SVGElement; line: SVGElement }>;
  private readonly guides: SVGElement;
  private readonly measures: HTMLElement[];
  private readonly marked: HTMLElement;
  private readonly readout: HTMLElement;
  private readonly marks: Mark[] = [];
  /** Its length along time and half its breadth, in pixels, and whether it runs across the page. */
  private length = 1;
  private half = 1;
  private across = false;
  /** The time the picture was drawn for, and how far it has moved on since. */
  private drawn = 0;
  private moved = Number.NaN;
  private top = 0;
  /** The collector's clock less this browser's. */
  private ahead = Number.NaN;
  /** While the page is paused, the samples that have come since; null otherwise. */
  private waiting: Sample[] | null = null;
  /** The moment being read out, in milliseconds before the newest shown; null shows none. */
  private ago: number | null = null;

  constructor(parent: HTMLElement) {
    this.box = el('section', 'stream', parent);
    this.box.tabIndex = 0;
    this.box.setAttribute('role', 'img');
    const clip = el('div', 'clip', this.box);
    const picture = el('div', 'flow', clip);
    this.svg = shape('svg', '', picture);
    const series = (way: Way) => ({ fill: shape('path', `fill ${way}`, this.svg), line: shape('path', `line ${way}`, this.svg) });
    this.areas = { down: series('down'), up: series('up') };
    this.guides = shape('path', 'guides', shape('svg', 'still', clip));
    this.marked = el('div', 'flow', this.box);
    this.flowing = [picture, this.marked];
    for (const minutes of [1, 2]) el('span', 'ago', this.box, `${minutes} min ago`).style.setProperty('--at', String((minutes * 60_000) / SPAN));
    this.measures = ['down', 'up'].map((way) => el('span', `measure ${way}`, this.box));
    this.readout = el('div', 'readout', this.box);
    this.readout.hidden = true;

    new ResizeObserver(([{ contentRect: r }]) => {
      this.across = r.width > r.height;
      this.length = Math.max(1, this.across ? r.width : r.height);
      this.half = (this.across ? r.height : r.width) / 2;
      this.box.classList.toggle('across', this.across);
      this.top = 0;
      this.draw();
    }).observe(this.box);

    this.box.addEventListener('pointermove', (e) => {
      const r = this.box.getBoundingClientRect();
      this.ago = clamp(((this.across ? r.right - e.clientX : e.clientY - r.top) / this.length) * SPAN, 0, SPAN);
      this.read();
    });
    const clear = () => {
      this.ago = null;
      this.read();
    };
    this.box.addEventListener('pointerleave', clear);
    this.box.addEventListener('blur', clear);
    this.box.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: 1000, ArrowDown: 1000, ArrowRight: -1000, ArrowUp: -1000 }[e.key];
      if (!step) return;
      e.preventDefault();
      this.ago = clamp((this.ago ?? 0) + step, 0, SPAN);
      this.read();
    });
  }

  /** Holds the stream still, and afterwards brings it up to date with what it missed. */
  hold(on: boolean) {
    const missed = this.waiting ?? [];
    this.waiting = on ? [] : null;
    for (const s of missed) this.history.push(s);
    if (missed.length) this.draw(missed.at(-1)!.t);
  }

  /** Takes a sample of the rates, or with null the word that at t nothing was measured. */
  push(t: number, rates: { up: number; down: number } | null) {
    const ahead = t - performance.now();
    // Messages come a little early and a little late: follow their clock gently, and the stream runs evenly.
    this.ahead = Math.abs(ahead - this.ahead) < 1000 ? this.ahead + (ahead - this.ahead) * 0.2 : ahead;
    const sample = rates && { t, up: rates.up, down: rates.down };
    if (this.waiting) {
      if (sample) this.waiting.push(sample);
      if (this.waiting.length > SPAN / 1000) this.waiting.shift();
      return;
    }
    if (sample) this.history.push(sample);
    this.draw(t);
  }

  /** Writes something at its moment. The words can be changed while it goes on. */
  mark(t: number, kind: 'burst' | 'moved', text: string) {
    return this.add(t, kind, text).words;
  }

  /** Writes a country seen for the first time at its moment, on one line with others that just came. */
  arrived(t: number, name: string) {
    const last = this.marks[0];
    const mark = last?.names.length && t - last.t < TOGETHER ? last : this.add(t, 'new', '');
    mark.names.push(name);
    setText(mark.words, mark.names.length > 2 ? `${mark.names.length} new countries` : `New: ${mark.names.join(', ')}`);
  }

  private add(t: number, kind: string, text: string) {
    const box = el('div', `mark ${kind}`, this.marked);
    this.marked.prepend(box); // newest first, as they stand
    const mark: Mark = { t, box, words: el('span', '', box, text), names: [] };
    this.marks.unshift(mark);
    this.arrange();
    return mark;
  }

  /** Moves the stream on, each frame. */
  flow() {
    if (this.waiting || Number.isNaN(this.ahead)) return;
    const now = performance.now() + this.ahead - LAG;
    // With reduced motion it goes by the second.
    const time = reducedMotion() ? Math.floor(now / 1000) * 1000 : now;
    // By whole pixels of the screen: the words stay sharp, and most frames have nothing to move.
    const moved = Math.round((time - this.drawn) * this.scale * devicePixelRatio) / devicePixelRatio;
    if (moved === this.moved) return;
    this.moved = moved;
    for (const e of this.flowing) e.style.transform = this.along(moved);
    if (this.ago !== null) this.read();
  }

  private get scale() {
    return this.length / SPAN;
  }

  /** A shift by this many pixels away from now. */
  private along(px: number) {
    return this.across ? `translateX(${(-px).toFixed(2)}px)` : `translateY(${px.toFixed(2)}px)`;
  }

  private draw(now = this.drawn) {
    this.drawn = now;
    this.moved = Number.NaN;
    const { across, half, length, scale } = this;
    const runs = this.history.runs(now);
    const all = runs.flat();
    const top = ceiling(Math.max(0, ...all.map((s) => Math.max(s.up, s.down))));
    /** A point so many pixels from now, and out from the middle: positive toward the globe. */
    const at = (age: number, out: number) =>
      across ? `${(length - age).toFixed(1)} ${(half - out).toFixed(1)}` : `${(half + out).toFixed(1)} ${age.toFixed(1)}`;
    for (const way of ['down', 'up'] as const) {
      const out = (rate: number) => (way === 'up' ? 1 : -1) * width(rate, top) * (half - 1);
      const age = (s: Sample) => (now - s.t) * scale;
      const lines = runs.map((run) => run.map((s) => at(age(s), out(s[way]))).join('L'));
      // Where nothing at all went this way, a line would only thicken the middle one.
      this.areas[way].line.setAttribute('d', lines.map((l, i) => (runs[i].some((s) => s[way] >= 1) ? `M${l}` : '')).join(''));
      this.areas[way].fill.setAttribute('d', lines.map((l, i) => `M${at(age(runs[i][0]), 0)}L${l}L${at(age(runs[i].at(-1)!), 0)}Z`).join(''));
    }
    if (top !== this.top) this.measure(top, at);
    const peak = (way: Way) => formatRate(Math.max(0, ...all.map((s) => s[way])));
    this.box.setAttribute('aria-label', `Traffic over the last two minutes. Peak download ${peak('down')}, peak upload ${peak('up')}.`);
    this.arrange();
    this.flow();
  }

  /** Draws the measuring lines for a new scale, and lets the picture grow or shrink into it. */
  private measure(top: number, at: (age: number, out: number) => string) {
    const line = width(guide(top), top) * (this.half - 1);
    this.guides.setAttribute('d', [-line, 0, line].map((out) => `M${at(0, out)}L${at(this.length, out)}`).join(''));
    this.box.style.setProperty('--measure', `${line.toFixed(1)}px`);
    for (const m of this.measures) setText(m, formatRate(guide(top)).replace('.0', ''));
    if (this.top && !reducedMotion()) {
      const axis = this.across ? 'scaleY' : 'scaleX';
      this.svg.animate({ transform: [`${axis}(${width(top, this.top).toFixed(3)})`, `${axis}(1)`] }, { duration: 400, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
    this.top = top;
  }

  /** Puts each mark at its moment, its words clear of the ones after it, and drops those gone by. */
  private arrange() {
    let free = -Infinity;
    for (const [i, m] of [...this.marks.entries()]) {
      const age = (this.drawn - m.t) * this.scale;
      if (age > this.length + LINE * 2) {
        m.box.remove();
        this.marks.splice(i, 1);
        continue;
      }
      m.box.hidden = age < 0; // it came while the page was paused
      m.box.style.transform = this.along(age);
      const clear = this.across ? 0 : Math.max(0, free - age);
      m.words.style.translate = `0 ${clear.toFixed(1)}px`;
      free = age + clear + LINE;
    }
  }

  /** Reads out the moment pointed at. */
  private read() {
    this.readout.hidden = this.ago === null;
    if (this.ago === null) return;
    const shown = this.drawn + (Number.isNaN(this.moved) ? 0 : this.moved / this.scale);
    const t = shown - this.ago;
    const s = this.history.near(t);
    this.readout.style.setProperty('--at', (this.ago / SPAN).toFixed(4));
    setText(this.readout, `${Math.round(this.ago / 1000)} s ago: ${s ? `${formatRate(s.down)} down, ${formatRate(s.up)} up` : 'nothing measured'}`);
  }
}
