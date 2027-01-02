import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Flow, Snapshot } from '../feed/feed.ts';
import { clamp } from '../math.ts';
import { reducedMotion } from '../motion.ts';
import type { Settings } from '../panel/settings.ts';
import { Arcs } from './arcs.ts';
import { Callouts } from './callouts.ts';
import { farSide } from './far-side.ts';
import { facing, vec3ToLonLat } from './geo.ts';
import { Globe } from './globe.ts';
import { hitSphere, toGlobe } from './sphere.ts';
import { Spin } from './spin.ts';

const FOV = 40;
/** How brightly arcs and pulses on the far side show through a see-through globe. */
const FAR_SIDE_BRIGHTNESS = 0.2;
/** Radius, in globe radii, that must fit the shorter side of the view: the globe plus most arcs. */
const FRAME_RADIUS = 1.3;
/**
 * Below this height above the ground the finer coastlines are fetched: Natural Earth's 1:50m in
 * place of 1:110m. They are seven times the data, so only those who zoom in pay for them.
 */
const FINE_LAND_HEIGHT = 0.6;
/**
 * Frames a second while nobody touches the page, and while motion is reduced or the page paused. It
 * may be up all day on a second screen, and half the frames cost half as much. For a while after the
 * pointer moves or a key is pressed, every frame of the screen is drawn.
 */
const AMBIENT_FPS = 30;
const STILL_FPS = 10;
const ATTENTION = 3000;
const ATTENTIVE = ['pointermove', 'pointerdown', 'wheel', 'keydown'];

const GEO = `${import.meta.env.BASE_URL}geo`;

interface Place {
  lat: number;
  lon: number;
}

/** Where the globe rests: a place turned to face us, tilted part of the way toward its latitude. */
const restView = ({ lat, lon }: Place) => {
  const f = facing(lon, lat);
  return { yaw: f.yaw, pitch: clamp(f.pitch * 0.6, -0.5, 0.5) };
};

/** What is under the pointer: a host at the end of its arc, or else the country there. */
export interface Pointed {
  flow: Flow | null;
  cc: string | null;
  /** Where the pointer is on the canvas. */
  x: number;
  y: number;
}

interface Hooks {
  /** Told each frame what is under the pointer, if it is on the globe. Returns the hosts to light for it. */
  point(at: Pointed | null): ReadonlySet<string> | null;
  /** What is under the pointer was clicked or tapped. */
  press(at: Pointed): void;
  /** Runs after each frame is drawn, dt seconds after the last. */
  frame(dt: number): void;
}

/** How far the pointer may move, in pixels, for a press to be a click and not a drag. */
const CLICK = 5;
/** How long, in seconds, a host's arc is lit for something that just happened. */
const FLASH = 1.8;

/** The globe on its canvas: the scene and the camera, the pointer, and when a frame is drawn. */
export class View {
  readonly canvas: HTMLCanvasElement;
  /** Device pixels to a CSS pixel on the canvas. */
  pixelRatio = 1;
  private readonly translucent: boolean;
  private readonly hooks: Hooks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100);
  private readonly globe: Globe;
  private readonly arcs: Arcs;
  private readonly spin: Spin;
  private readonly callouts: Callouts;
  private readonly land: Promise<void>;
  private fineLand = false;
  private home: Place | null = null;
  private glow = true;
  private paused = false;
  private width = 1;
  private height = 1;
  private readonly at = new THREE.Vector3();
  private pointer: { x: number; y: number } | null = null;
  /** Something is pointed at beside the globe that is shown on it. */
  held = false;
  /** When someone last did something here. */
  private attended = -Infinity;
  private last = performance.now();
  /** Seconds of motion so far: it stands still while the page is paused. */
  private clock = 0;

  /**
   * springs: dragging, zooming and new arcs overshoot a little and settle. translucent: arcs on the far
   * side show faintly through the globe, instead of being hidden by it.
   */
  constructor(stage: HTMLElement, { springs, translucent }: { springs: boolean; translucent: boolean }, hooks: Hooks) {
    this.translucent = translucent;
    this.hooks = hooks;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 1);
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('aria-label', 'Globe with an arc to each host; the list beside it says the same in words');
    stage.append(this.canvas);

    this.globe = new Globe(translucent);
    this.arcs = new Arcs(springs);
    this.globe.group.add(this.arcs.ribbons, this.arcs.ends, this.arcs.pulses.mesh, this.arcs.dots.points);
    this.scene.add(this.globe.group);
    this.land = this.globe.loadLand(`${GEO}/countries-110m.json`, 2048).catch((e) => console.error('coastlines:', e));
    this.spin = new Spin(this.canvas, FOV, { ...restView({ lat: 50, lon: 10 }), dist: 4 }, springs);
    this.callouts = new Callouts(stage, (id, out) => this.arcs.endFor(id, out));

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.3, 0.28));
    this.composer.addPass(new OutputPass());

    const resize = () => this.resize(stage.clientWidth, stage.clientHeight);
    new ResizeObserver(resize).observe(stage);
    resize();

    const follow = (e: PointerEvent) => {
      const r = this.canvas.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    let down = { x: 0, y: 0 };
    this.canvas.addEventListener('pointermove', follow);
    this.canvas.addEventListener('pointerdown', (e) => {
      follow(e);
      down = this.pointer!;
    });
    this.canvas.addEventListener('pointerup', (e) => {
      follow(e);
      const { x, y } = this.pointer!;
      if (Math.hypot(x - down.x, y - down.y) < CLICK) hooks.press(this.under(x, y));
    });
    this.canvas.addEventListener('pointerleave', () => (this.pointer = null));
    for (const type of ATTENTIVE) {
      addEventListener(type, () => (this.attended = performance.now()), { capture: true, passive: true });
    }
    requestAnimationFrame(this.frame);

    if (import.meta.env.DEV) {
      // Lets a hidden automation tab, where requestAnimationFrame never fires, be stepped by hand.
      const step = (frames = 1, dt = 1 / 60) => {
        for (let i = 0; i < frames; i++) this.draw(dt);
      };
      Object.assign(window, { netstats: { view: this, step } });
    }
  }

  /** Takes the latest snapshot, or an empty one once what was last heard is no longer true. */
  sync(s: Pick<Snapshot, 'flows'>) {
    if (!this.paused) this.arcs.sync(s);
  }

  /** Says where this machine is. The first time, the globe turns to it at once. */
  setHome(home: Place) {
    if (!this.home) this.spin.jumpTo(restView(home));
    this.home = home;
    this.globe.setHome(home.lon, home.lat);
    this.arcs.setHome(home.lon, home.lat);
  }

  lookAt(place: Place) {
    this.spin.lookAt(restView(place));
  }

  lookHome() {
    if (this.home) this.lookAt(this.home);
  }

  /** Lights these hosts' arcs and dims the rest; null lights none. */
  light(ids: ReadonlySet<string> | null) {
    this.arcs.picked = ids;
  }

  /** Outlines a country; null outlines none. */
  outline(cc: string | null) {
    this.globe.pick(cc);
  }

  /** Something happened at a host: its arc and its country's other ones light up, and it is named, for a moment. */
  announce(text: string, id: string, ids: Iterable<string>) {
    this.callouts.show(text, id);
    this.arcs.flash(ids, FLASH);
  }

  /** Where the end of a host's arc is on the canvas, and whether it is on the side that faces us. Null if it has none. */
  place(id: string) {
    const { at, camera, globe, height, width } = this;
    if (!this.arcs.endFor(id, at)) return null;
    at.applyMatrix4(globe.group.matrixWorld);
    const front = at.dot(camera.position) > at.lengthSq();
    at.project(camera);
    return { x: ((at.x + 1) / 2) * width, y: ((1 - at.y) / 2) * height, front };
  }

  private under(x: number, y: number): Pointed {
    const { arcs, camera, globe, height, spin, width } = this;
    const flow = arcs.pick(x, y, camera, globe.group, width, height);
    const hit = flow ? null : hitSphere((x / width) * 2 - 1, 1 - (y / height) * 2, spin.dist, FOV, width / height);
    const place = hit && vec3ToLonLat(toGlobe(hit, spin.yaw, spin.pitch));
    return { flow, cc: place && globe.countryAt(place.lon, place.lat), x, y };
  }

  /** Follows the settings, and holds still while paused: the globe can still be turned. */
  apply(s: Settings, paused: boolean) {
    const still = reducedMotion();
    this.spin.still = this.arcs.still = this.globe.still = still;
    this.spin.autospin = s.autospin && !still && !paused;
    if (paused && !this.paused) this.spin.stop();
    this.paused = this.arcs.paused = paused;
    this.arcs.trail = s.trail;
    this.arcs.flight = s.flight;
    this.arcs.dots.points.visible = s.dots;
    this.glow = s.glow;
  }

  private resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixelRatio = Math.min(devicePixelRatio, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const halfFov = THREE.MathUtils.degToRad(FOV / 2);
    this.spin.setFramedDistance(FRAME_RADIUS / Math.sin(halfFov) / Math.min(1, this.camera.aspect));
    this.attended = performance.now(); // a resized canvas is empty until it is drawn again
  }

  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const attentive = this.spin.isDragging || now - this.attended < ATTENTION;
    const fps = attentive ? Infinity : reducedMotion() || this.paused ? STILL_FPS : AMBIENT_FPS;
    if (now - this.last < 1000 / fps - 4) return; // the screen's own frames never come quite on time
    const dt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    this.draw(dt);
  };

  /** Draws the globe as it is dt seconds on; without dt, as it is now. */
  draw(dt = 0) {
    const { arcs, camera, globe, height, pixelRatio, pointer, spin, width } = this;
    if (!this.paused) this.clock += dt;
    spin.held = this.held || arcs.hovered !== null;
    spin.update(dt);
    globe.group.rotation.set(spin.pitch, spin.yaw, 0);
    // Up close the near plane comes down with the camera, or it would cut into the ground, and the
    // far side fades out: it would fill the whole view, mirrored through the ground.
    const above = spin.dist - 1;
    camera.near = Math.min(0.05, above * 0.5);
    camera.updateProjectionMatrix();
    farSide.value = this.translucent ? FAR_SIDE_BRIGHTNESS * THREE.MathUtils.smoothstep(above, 0.2, 0.6) : 0;
    if (!this.fineLand && above < FINE_LAND_HEIGHT) this.loadFineLand();
    camera.position.set(0, 0, spin.dist);
    camera.lookAt(0, 0, 0);
    this.scene.updateMatrixWorld();

    arcs.hovered = this.hooks.point(pointer && !spin.isDragging ? this.under(pointer.x, pointer.y) : null);
    this.canvas.className = spin.isDragging ? 'dragging' : arcs.hovered ? 'pointing' : '';

    arcs.update(dt, this.clock, width, height, pixelRatio);
    this.callouts.update(this.paused ? 0 : dt, camera, globe.group, width, height);
    globe.update(dt, this.clock, pixelRatio);
    if (this.glow) this.composer.render(dt);
    else this.renderer.render(this.scene, camera);
    this.hooks.frame(dt);
  }

  private loadFineLand() {
    this.fineLand = true;
    // After the coarse ones, so they can't land last and replace these.
    const sharp = Math.min(4096, this.renderer.capabilities.maxTextureSize);
    this.land
      .then(() => this.globe.loadLand(`${GEO}/countries-50m.json`, sharp))
      .catch((e) => console.error('fine coastlines:', e));
  }
}
