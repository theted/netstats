import { el, setText, shape } from '../dom.ts';
import { reducedMotion } from '../motion.ts';

interface Point {
  x: number;
  y: number;
}

/** How far the line runs straight out past the row, in pixels: clear of the stream. */
const OUT = 12;
/** The ring at its end. */
const RING = 7;

/**
 * A thin line from a row of the list to its place on the globe. On a narrow screen, where the list is below
 * the globe, a name beside the place stands in for it.
 */
export class Link {
  private readonly svg: SVGSVGElement;
  private readonly line: SVGPathElement;
  private readonly ring: SVGCircleElement;
  private readonly name: HTMLElement;
  private of: string | null = null;

  constructor(parent: HTMLElement) {
    this.svg = shape('svg', 'link', parent);
    this.svg.setAttribute('aria-hidden', 'true');
    this.line = shape('path', '', this.svg);
    this.line.setAttribute('pathLength', '1');
    this.ring = shape('circle', '', this.svg);
    this.ring.setAttribute('r', String(RING));
    this.name = el('div', 'link-name', parent);
    this.hide();
  }

  hide() {
    if (this.of === null && this.svg.style.display === 'none') return;
    this.of = null;
    this.svg.style.display = 'none';
    this.name.hidden = true;
  }

  /**
   * Draws the line. of says whose it is, so that a new one can be drawn out, from the end that was pointed at:
   * the row, or else the globe. from is null when the row is not beside the globe; over is how far the stream
   * reaches. front says whether the place is on the side that faces us.
   */
  show(of: string, name: string, from: Point | null, over: number, to: Point & { front: boolean }, outward: boolean) {
    const fresh = of !== this.of;
    this.of = of;
    this.svg.style.display = '';
    this.svg.classList.toggle('behind', !to.front);
    this.name.hidden = from !== null;
    this.ring.setAttribute('cx', to.x.toFixed(1));
    this.ring.setAttribute('cy', to.y.toFixed(1));
    if (!from) {
      setText(this.name, name);
      this.name.style.transform = `translate(${to.x.toFixed(1)}px, ${to.y.toFixed(1)}px)`;
      this.line.removeAttribute('d');
    } else {
      const bend = Math.max(from.x, over + OUT);
      const [dx, dy] = [to.x - bend, to.y - from.y];
      const far = Math.hypot(dx, dy);
      const end = Math.max(0, 1 - RING / far);
      this.line.setAttribute('d', `M${from.x.toFixed(1)} ${from.y.toFixed(1)}H${bend.toFixed(1)}L${(bend + dx * end).toFixed(1)} ${(from.y + dy * end).toFixed(1)}`);
    }
    if (!fresh || reducedMotion()) return;
    const timing = { duration: 260, easing: 'cubic-bezier(.3, .7, .2, 1)' };
    this.line.animate({ strokeDasharray: ['1 1', '1 1'], strokeDashoffset: [outward ? 1 : -1, 0] }, timing);
    this.ring.animate({ opacity: [0, 1] }, { ...timing, delay: outward ? 160 : 0, fill: 'backwards' });
  }
}
