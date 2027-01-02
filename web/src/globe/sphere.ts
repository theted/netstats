/** Turning a globe of radius 1 under a pointer: where on it a point of the screen lies, and back. */
export type Vec3 = [number, number, number];

/**
 * Where the ray through a point of the screen, in normalised device coordinates, first meets the
 * globe, with the camera at dist and fov its height in degrees. The camera sits on +Z looking at the
 * centre, so its frame is the world's. Null if the ray misses.
 */
export const hitSphere = (x: number, y: number, dist: number, fov: number, aspect: number): Vec3 | null => {
  const t = Math.tan(((fov / 2) * Math.PI) / 180);
  const d: Vec3 = [x * t * aspect, y * t, -1];
  const n = Math.hypot(...d);
  const b = (dist * d[2]) / n;
  const disc = b * b - dist * dist + 1;
  if (disc < 0) return null;
  const s = (-b - Math.sqrt(disc)) / n;
  return [d[0] * s, d[1] * s, dist + d[2] * s];
};

/**
 * A point in view back in the globe's own frame. The globe is turned by Euler(pitch, yaw, 0), which
 * is the pitch about X applied after the yaw about Y; this undoes both.
 */
export const toGlobe = ([x, y, z]: Vec3, yaw: number, pitch: number): Vec3 => {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y1 = y * cp + z * sp;
  const z1 = -y * sp + z * cp;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  return [x * cy - z1 * sy, y1, x * sy + z1 * cy];
};

/**
 * The yaw and pitch that turn point p of the globe to point q in view, nearest the given ones.
 * The yaw has to bring p's x to q's x, since the pitch leaves x alone; that leaves two choices,
 * and the pitch then follows from each. Null if no yaw can, which happens only near the poles.
 */
export const turnTo = (p: Vec3, q: Vec3, yaw: number, pitch: number) => {
  const rho = Math.hypot(p[0], p[2]);
  if (rho < 1e-9 || Math.abs(q[0]) > rho) return null;
  const alpha = Math.atan2(p[2], p[0]);
  const spread = Math.acos(q[0] / rho);
  let best: { yaw: number; pitch: number } | null = null;
  let cost = Infinity;
  for (const theta of [alpha - spread, alpha + spread]) {
    // Ry(theta) maps p's x to rho·cos(alpha - theta) = q's x; its z is what the pitch then turns.
    const rz = -p[0] * Math.sin(theta) + p[2] * Math.cos(theta);
    const turn = {
      yaw: yaw + wrap(theta - yaw),
      pitch: wrap(Math.atan2(q[2], q[1]) - Math.atan2(rz, p[1])),
    };
    const c = Math.abs(turn.yaw - yaw) + Math.abs(turn.pitch - pitch);
    if (c < cost) {
      cost = c;
      best = turn;
    }
  }
  return best;
};

/** An angle brought into (-π, π]. */
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
