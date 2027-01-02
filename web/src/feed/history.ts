export interface Sample {
  t: number; // ms
  up: number; // bytes/s
  down: number; // bytes/s
}

/** How much history is kept, and the longest silence a line is drawn across. */
export const SPAN = 120_000;
const GAP = 2500;

/** The last two minutes of totals, one sample a second. */
export class History {
  private samples: Sample[] = [];

  push(s: Sample) {
    const last = this.samples.at(-1);
    if (last && s.t < last.t) this.samples = []; // the clock was set back
    else if (last && Math.floor(last.t / 1000) === Math.floor(s.t / 1000)) this.samples.pop();
    this.samples.push(s);
    while (this.samples[0].t < s.t - SPAN) this.samples.shift();
  }

  /**
   * The samples still within the span at now, in unbroken runs: a hidden tab, a sleeping laptop or
   * a lost connection leaves a hole rather than a line drawn across time nobody measured.
   */
  runs(now: number): Sample[][] {
    const runs: Sample[][] = [];
    let prev = -Infinity;
    for (const s of this.samples) {
      if (s.t < now - SPAN) continue;
      if (s.t - prev > GAP) runs.push([]);
      runs.at(-1)!.push(s);
      prev = s.t;
    }
    return runs;
  }
}

/** The next 1, 2 or 5 times a power of ten at or above v, and at least 1 kB/s. */
export const ceiling = (v: number) => {
  const base = 10 ** Math.floor(Math.log10(Math.max(v, 1000)));
  return [1, 2, 5, 10].map((m) => m * base).find((c) => c >= v)!;
};
