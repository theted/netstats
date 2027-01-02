const RAD = Math.PI / 180;

/**
 * Where the sun is straight overhead at a moment, from the Astronomical Almanac's low-precision
 * formulas: good to well under a degree, far finer than the soft edge of night on the globe.
 */
export const subsolar = (ms: number) => {
  const d = ms / 86_400_000 - 10957.5; // days since 2000-01-01 12:00 UTC
  const g = (357.529 + 0.98560028 * d) * RAD;
  const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = (23.439 - 3.6e-7 * d) * RAD;
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(L), Math.cos(L)) / RAD;
  const siderealHours = 18.697374558 + 24.06570982441908 * d;
  const lon = rightAscension - siderealHours * 15;
  return { lat: Math.asin(Math.sin(tilt) * Math.sin(L)) / RAD, lon: lon - 360 * Math.round(lon / 360) };
};
