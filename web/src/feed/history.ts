export interface Sample {
  t: number; // ms
  up: number; // bytes/s
  down: number; // bytes/s
}

/** How much history is shown, and the little more that is kept: it has to slide out of sight before it goes. */
export const SPAN = 120_000;
const KEPT = SPAN + 3000;
/** The longest silence a line is drawn across. */
const GAP = 2500;

/** The last two minutes of totals, one sample a second. */
export class History {
  private samples: Sample[] = [];

  push(s: Sample) {
    const last = this.samples.at(-1);
    if (last && s.t < last.t) this.samples = []; // the clock was set back
    else if (last && Math.floor(last.t / 1000) === Math.floor(s.t / 1000)) this.samples.pop();
    this.samples.push(s);
    while (this.samples[0].t < s.t - KEPT) this.samples.shift();
  }

  /** The sample taken at about t, if there is one. */
  near(t: number) {
    return this.samples.find((s) => Math.abs(s.t - t) <= 700);
  }

  /**
   * The samples still within the span at now, in unbroken runs: a hidden tab, a sleeping laptop or
   * a lost connection leaves a hole rather than a line drawn across time nobody measured.
   */
  runs(now: number): Sample[][] {
    const runs: Sample[][] = [];
    let prev = -Infinity;
    for (const s of this.samples) {
      if (s.t < now - KEPT) continue;
      if (s.t - prev > GAP) runs.push([]);
      runs.at(-1)!.push(s);
      prev = s.t;
    }
    return runs;
  }
}

/**
 * How much of its half a rate fills, against the scale's top. It goes by the square root, as the width of a
 * pipe does with what runs through it: on a plain scale one burst would flatten everything else.
 */
export const width = (rate: number, top: number) => Math.sqrt(rate / top);

/** A clean figure about halfway out on that scale, for the line that gives it its measure. */
export const guide = (top: number) => top / (String(top).startsWith('2') ? 4 : 5);

/** The next 1, 2 or 5 times a power of ten at or above v, and at least 1 kB/s. */
export const ceiling = (v: number) => {
  const base = 10 ** Math.floor(Math.log10(Math.max(v, 1000)));
  return [1, 2, 5, 10].map((m) => m * base).find((c) => c >= v)!;
};
