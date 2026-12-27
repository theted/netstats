/** The rates the arc legend shows. */
export const LEGEND_RATES = [1e3, 1e5, 1e7];

/**
 * An arc's width in CSS pixels, by the log of its traffic: hairline at 1 kB/s and below, and
 * widest from 10 MB/s.
 */
export const arcWidth = (bytesPerSec: number) => 1.2 + 4.8 * Math.min(1, Math.max(0, Math.log10(Math.max(bytesPerSec, 1) / 1000) / 4));
