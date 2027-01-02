/**
 * A ring with its longitudes made continuous, so an outline crossing the date line runs on past
 * ±180 instead of jumping back across the whole map. The world atlas closes Antarctica along the
 * bottom edge of the map, from one side to the other; that step is meant, and is left alone.
 */
export const unwrap = (ring: number[][]): number[][] => {
  let shift = 0;
  return ring.map(([lon, lat], i) => {
    if (i > 0) {
      const [prevLon, prevLat] = ring[i - 1];
      const step = lon - prevLon;
      if (Math.abs(step) > 180 && !(lat < -84 && prevLat < -84)) shift -= 360 * Math.sign(step);
    }
    return [lon + shift, lat];
  });
};
