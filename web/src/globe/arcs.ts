import * as THREE from 'three';
import type { Flow, Snapshot } from '../feed/feed.ts';
import { hash01, lonLatToVec3 } from './geo.ts';
import { endMaterial, ribbonGeometry, ribbonMaterial, SEGMENTS } from './arc-materials.ts';
import { flightPath } from './arc-shader.ts';
import { Dots } from './dots.ts';
import { Pulses } from './pulses.ts';
import { arcWidth } from './scale.ts';
import { clamp } from '../math.ts';

/** What is left of the other arcs while a row of the list picks some out. */
const UNPICKED = 0.1;

/** Arc slots. The collector sends at most 300 flows; the rest is room for arcs fading out. */
const MAX_ARCS = 512;
/** A freed slot rests this long before reuse, so no pulse still in flight jumps to a new arc. */
const SLOT_COOLDOWN = 5;
/** Seconds for an arc to draw itself out from home. */
const GROW_TIME = 0.7;
/** With springs on, the spring that lifts a new arc out of the surface; d < 2√k (≈12.6), so it overshoots. */
const LIFT_K = 40;
const LIFT_D = 5;
/** Time constant, in seconds, of the change between bows and flight paths. */
const FLIGHT_TAU = 0.3;

interface Arc {
  slot: number;
  flow: Flow;
  end: THREE.Vector3;
  omega: number;
  /** How far the arc has risen out of the surface: 0 flat, 1 at rest. Its height is the shader's. */
  rise: number;
  riseVel: number;
  age: number;
  activity: number;
  width: number;
  share: number;
  /** 1, or less while other arcs are picked out. */
  weight: number;
  fade: number;
  highlight: number;
  alive: boolean;
  /** Seconds left of being lit up on its own, for something that just happened. */
  flash: number;
  /** Seconds since the host dropped out of the feed. */
  gone: number;
  upDue: number;
  downDue: number;
}

/**
 * One arc per remote host, from home to wherever the host is registered. Arcs draw themselves out
 * and spring up when a host first appears, glow with its traffic, and fade when it goes quiet.
 * The arcs are a single draw: a ribbon of SEGMENTS quads per slot whose shape the vertex shader
 * reads from the arc texture, widened in screen space so lines stay crisp at any zoom.
 */
export class Arcs {
  readonly texture: THREE.DataTexture;
  readonly ribbons: THREE.Mesh;
  readonly ends: THREE.Points;
  readonly pulses: Pulses;
  readonly dots: Dots;
  /** The hosts pointed at on the globe: their arcs light up, and the rest stay as they are. */
  hovered: ReadonlySet<string> | null = null;
  /** Seconds an arc takes to fade once its host has dropped out of the feed. */
  trail = 0;
  /** Draw arcs as flight paths, low over the ground like a plane's route, rather than as bows. */
  flight = false;
  /** The hosts picked out in the list: their arcs light up and the rest step back. */
  picked: ReadonlySet<string> | null = null;
  /** Motion is reduced: arcs appear whole and nothing travels along them. */
  still = false;
  /** The page is paused: no arc fades and no pulse leaves. The caller stops the clock. */
  paused = false;

  private readonly springs: boolean;
  private readonly data = new Float32Array(MAX_ARCS * 4 * 4);
  private readonly arcs = new Map<string, Arc>();
  private readonly free: number[] = [];
  private readonly cooling: { slot: number; until: number }[] = [];
  private readonly home = new THREE.Vector3(0, 0, 1);
  private homeLonLat = { lon: 0, lat: 0 };
  private readonly ribbonMaterial: THREE.ShaderMaterial;
  private readonly endMaterial: THREE.ShaderMaterial;

  /** springs: a new arc's height overshoots and settles, rather than rising as the arc draws out. */
  constructor(springs: boolean) {
    this.springs = springs;
    for (let i = MAX_ARCS - 1; i >= 0; i--) this.free.push(i);
    this.texture = new THREE.DataTexture(this.data, MAX_ARCS, 4, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.needsUpdate = true;
    this.pulses = new Pulses(this.texture);
    this.dots = new Dots((flow, out) => this.endOf(flow, out));

    this.ribbonMaterial = ribbonMaterial(this.texture);
    this.ribbons = new THREE.Mesh(ribbonGeometry(MAX_ARCS), this.ribbonMaterial);
    this.ribbons.frustumCulled = false;
    this.ribbons.renderOrder = 2;

    this.endMaterial = endMaterial(this.texture);
    const slots = new Float32Array(MAX_ARCS * 3);
    for (let i = 0; i < MAX_ARCS; i++) slots[i * 3] = i;
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(slots, 3));
    this.ends = new THREE.Points(g, this.endMaterial);
    this.ends.frustumCulled = false;
    this.ends.renderOrder = 3;
  }

  setHome(lon: number, lat: number) {
    if (lon === this.homeLonLat.lon && lat === this.homeLonLat.lat) return;
    this.homeLonLat = { lon, lat };
    lonLatToVec3(lon, lat, 1, this.home);
    for (const arc of this.arcs.values()) this.place(arc);
    this.dots.replace();
  }

  /** Takes the latest snapshot: new hosts get arcs, missing ones start to fade. */
  sync(snap: Pick<Snapshot, 'flows'>) {
    const seen = new Set<string>();
    for (const flow of snap.flows) {
      seen.add(flow.id);
      const arc = this.arcs.get(flow.id);
      if (arc) {
        arc.flow = flow;
        arc.alive = true;
        arc.gone = 0;
        continue;
      }
      this.dots.add(flow);
      const slot = this.free.pop() ?? this.evict();
      if (slot === undefined) continue; // full: the host gets an arc once one frees up
      const fresh: Arc = {
        slot,
        flow,
        end: new THREE.Vector3(),
        omega: 0,
        rise: 0,
        riseVel: 0,
        age: 0,
        activity: 0,
        width: arcWidth(flow.up + flow.down),
        share: flow.up / Math.max(1, flow.up + flow.down),
        weight: 1,
        fade: 0,
        highlight: 0,
        alive: true,
        flash: 0,
        gone: 0,
        upDue: 0.7, // most of the way to the first pulse, so a new host shows traffic quickly
        downDue: 0.7,
      };
      this.place(fresh);
      this.arcs.set(flow.id, fresh);
    }
    for (const [id, arc] of this.arcs) if (!seen.has(id)) arc.alive = false;
  }

  update(dt: number, time: number, width: number, height: number, pixelRatio: number) {
    for (let i = this.cooling.length - 1; i >= 0; i--) {
      if (time >= this.cooling[i].until) {
        this.free.push(this.cooling[i].slot);
        this.cooling.splice(i, 1);
      }
    }

    let top = 0; // every slot in use is below this one
    const ease = (tau: number) => 1 - Math.exp(-dt / tau);
    flightPath.value += ((this.flight ? 1 : 0) - flightPath.value) * ease(FLIGHT_TAU);
    for (const [id, arc] of this.arcs) {
      arc.age += this.still ? GROW_TIME + dt : dt;
      const grown = 1 - (1 - Math.min(1, arc.age / GROW_TIME)) ** 3;
      if (this.springs && !this.still) {
        // Semi-implicit Euler is only stable in small steps, and a throttled tab hands us big ones.
        const steps = Math.ceil(dt * 120);
        for (let i = 0; i < steps; i++) {
          const h = dt / steps;
          arc.riseVel += (LIFT_K * (1 - arc.rise) - LIFT_D * arc.riseVel) * h;
          arc.rise += arc.riseVel * h;
        }
      } else {
        arc.rise = grown;
      }

      const rate = arc.flow.up + arc.flow.down;
      const activity = arc.alive ? Math.min(1, Math.log10(1 + rate / 300) / 4) : 0;
      arc.activity += (activity - arc.activity) * ease(0.5);
      if (!arc.alive && !this.paused) arc.gone += dt;
      const fade = arc.alive ? 1 : Math.max(0, 1 - arc.gone / Math.max(this.trail, 1e-3));
      arc.fade += (fade - arc.fade) * ease(arc.alive ? 0.25 : 0.6);
      const lit = this.hovered?.has(id) || this.picked?.has(id);
      arc.flash = Math.max(0, arc.flash - dt);
      arc.highlight += ((lit || arc.flash > 0 ? 1 : 0) - arc.highlight) * ease(0.12);
      arc.weight += ((this.picked && !lit ? UNPICKED : 1) - arc.weight) * ease(0.12);
      arc.width += (arcWidth(rate) - arc.width) * ease(0.5);
      if (rate >= 1) arc.share += (arc.flow.up / rate - arc.share) * ease(0.5);

      if (!arc.alive && arc.fade < 0.01) {
        this.arcs.delete(id);
        this.write(arc.slot, null);
        this.pulses.clearSlot(arc.slot);
        this.cooling.push({ slot: arc.slot, until: time + SLOT_COOLDOWN });
        continue;
      }

      if (!this.still && !this.paused && arc.alive && arc.age >= GROW_TIME) this.emit(arc, dt, time);
      this.write(arc.slot, arc, grown);
      top = Math.max(top, arc.slot + 1);
    }
    this.texture.needsUpdate = true;
    this.ribbons.geometry.setDrawRange(0, top * SEGMENTS * 6);
    this.ends.geometry.setDrawRange(0, top);

    this.ribbonMaterial.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    this.ribbonMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.pulses.mesh.visible = !this.still;
    this.endMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.pulses.update(time, width, height, pixelRatio);
    this.dots.update(pixelRatio);
  }

  /**
   * The flow whose endpoint is nearest the pointer, within a few pixels, on the visible side of the
   * globe. Coordinates are CSS pixels relative to the canvas.
   */
  pick(x: number, y: number, camera: THREE.Camera, globe: THREE.Object3D, width: number, height: number): Flow | null {
    const p = new THREE.Vector3();
    const cam = camera.position;
    let best: Flow | null = null;
    let bestDist = 14 * 14;
    for (const arc of this.arcs.values()) {
      if (!arc.alive || arc.age < GROW_TIME) continue;
      p.copy(arc.end).multiplyScalar(1.003).applyMatrix4(globe.matrixWorld);
      if (p.dot(cam) <= p.lengthSq()) continue; // over the horizon
      p.project(camera);
      const dx = ((p.x + 1) / 2) * width - x;
      const dy = ((1 - p.y) / 2) * height - y;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        best = arc.flow;
      }
    }
    return best;
  }

  /** Lights these hosts' arcs for a moment. */
  flash(ids: Iterable<string>, seconds: number) {
    for (const id of ids) {
      const arc = this.arcs.get(id);
      if (arc) arc.flash = seconds;
    }
  }

  /** Puts the end of a host's arc in out, a little above the ground. False if it has none. */
  endFor(id: string, out: THREE.Vector3) {
    const arc = this.arcs.get(id);
    if (arc) out.copy(arc.end).multiplyScalar(1.003);
    return arc !== undefined;
  }

  /** Spawns this frame's pulses: more of them, and fatter, the busier the host. */
  private emit(arc: Arc, dt: number, time: number) {
    const duration = arc.flow.rtt
      ? clamp(0.7 + arc.flow.rtt / 90, 0.7, 4)
      : clamp(0.9 + arc.omega * 0.8, 0.9, 3.5);
    arc.upDue += pulsesPerSecond(arc.flow.up) * dt;
    arc.downDue += pulsesPerSecond(arc.flow.down) * dt;
    while (arc.upDue >= 1) {
      arc.upDue -= 1;
      this.pulses.spawn(arc.slot, time - Math.random() * dt, duration, 1, pulseSize(arc.flow.up));
    }
    while (arc.downDue >= 1) {
      arc.downDue -= 1;
      this.pulses.spawn(arc.slot, time - Math.random() * dt, duration, -1, pulseSize(arc.flow.down));
    }
  }

  /**
   * Frees the slot of the arc that has been gone longest, for a new host when every slot is taken.
   * A long trail can fill them all. Its pulses are long over, so the slot needs no cooldown.
   */
  private evict(): number | undefined {
    let oldest: Arc | undefined;
    for (const arc of this.arcs.values()) if (!arc.alive && (!oldest || arc.gone > oldest.gone)) oldest = arc;
    if (!oldest) return undefined;
    this.arcs.delete(oldest.flow.id);
    this.pulses.clearSlot(oldest.slot);
    return oldest.slot;
  }

  private place(arc: Arc) {
    this.endOf(arc.flow, arc.end);
    arc.omega = Math.min(arc.end.angleTo(this.home), Math.PI - 1e-3);
  }

  /**
   * Where a host goes on the map. Hosts are jittered a little so the many addresses one provider
   * registers at a single spot fan out instead of drawing one line; hosts in home's own city are
   * pushed out into a small ring, since an arc of zero length can't be seen.
   */
  private endOf(flow: Flow, out: THREE.Vector3) {
    let lat = flow.lat + (hash01(flow.id, 1) - 0.5) * 0.8;
    let lon = flow.lon + ((hash01(flow.id, 2) - 0.5) * 0.8) / Math.max(0.2, Math.cos((flow.lat * Math.PI) / 180));
    lonLatToVec3(lon, lat, 1, out);
    const minAngle = THREE.MathUtils.degToRad(1.6);
    if (out.angleTo(this.home) < minAngle) {
      const bearing = hash01(flow.id, 3) * Math.PI * 2;
      const dist = 1.6 + hash01(flow.id, 4) * 1.6;
      const home = this.homeLonLat;
      lat = home.lat + dist * Math.cos(bearing);
      lon = home.lon + (dist * Math.sin(bearing)) / Math.max(0.2, Math.cos((home.lat * Math.PI) / 180));
      lonLatToVec3(lon, lat, 1, out);
    }
    return out;
  }

  private write(slot: number, arc: Arc | null, grown = 0) {
    const d = this.data;
    const row = (r: number) => (r * MAX_ARCS + slot) * 4;
    if (!arc) {
      d.fill(0, row(2), row(2) + 4);
      return;
    }
    d[row(0)] = this.home.x;
    d[row(0) + 1] = this.home.y;
    d[row(0) + 2] = this.home.z;
    d[row(0) + 3] = Math.max(0, arc.rise);
    d[row(1)] = arc.end.x;
    d[row(1) + 1] = arc.end.y;
    d[row(1) + 2] = arc.end.z;
    d[row(1) + 3] = arc.omega;
    d[row(2)] = grown;
    d[row(2) + 1] = arc.fade * arc.weight * (0.45 + 0.55 * arc.activity);
    d[row(2) + 2] = arc.highlight;
    d[row(2) + 3] = arc.activity;
    d[row(3)] = arc.width;
    d[row(3) + 1] = arc.share;
  }
}

/** Pulse rate grows with the log of throughput: about 1/s at 1.5 kB/s, 3/s at 150 kB/s. */
const pulsesPerSecond = (bytesPerSec: number) => (bytesPerSec < 150 ? 0 : Math.min(7, 1.1 * Math.log10(bytesPerSec / 150)));

/** Half-width of a pulse in CSS pixels. */
const pulseSize = (bytesPerSec: number) => 1.7 + 0.4 * Math.log10(1 + bytesPerSec / 1000);
