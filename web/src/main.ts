import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Arcs } from './globe/arcs.ts';
import { Callouts } from './globe/callouts.ts';
import { farSide } from './globe/far-side.ts';
import { demo } from './feed/demo.ts';
import { connect, type Snapshot, type Status } from './feed/feed.ts';
import { facing } from './globe/geo.ts';
import { Globe } from './globe/globe.ts';
import { el } from './dom.ts';
import { Hud } from './panel/hud.ts';
import { reducedMotion } from './motion.ts';
import { cornerButton, label } from './panel/panel.ts';
import { picture, save } from './panel/picture.ts';
import { Controls, type Settings } from './panel/settings.ts';
import { Spin } from './globe/spin.ts';
import { StatsPanel } from './panel/stats.ts';
import { setTheme, themeFrom, THEMES } from './theme.ts';
import './style.css';

const FOV = 40;
/**
 * Spring dynamics: the globe trailing and overshooting a drag, the tilt bouncing back to rest, zoom
 * bouncing off its stops, and arcs overshooting as they rise. Off by default; `?springs` turns it on
 * for one page load.
 */
const SPRINGS = false;
/**
 * A see-through globe: arcs and pulses on the far side show through it at
 * FAR_SIDE_BRIGHTNESS. `?solid` or `?translucent` overrides it for one page load.
 */
const TRANSLUCENT = true;
const FAR_SIDE_BRIGHTNESS = 0.2;
const params = new URLSearchParams(location.search);
const springs = SPRINGS || params.has('springs');
const translucent = params.has('solid') ? false : TRANSLUCENT || params.has('translucent');
/** Radius, in globe radii, that must fit the shorter side of the view: the globe plus most arcs. */
const FRAME_RADIUS = 1.3;
/**
 * Below this height above the ground the finer coastlines are fetched: Natural Earth's 1:50m in
 * place of 1:110m. They are seven times the data, so only those who zoom in pay for them.
 */
const FINE_LAND_HEIGHT = 0.6;
/**
 * Frames a second while nobody touches the page, and while motion is reduced or the page paused. It may be up all
 * day on a second screen, and half the frames cost half as much. For a while after the pointer moves
 * or a key is pressed, every frame of the screen is drawn.
 */
const AMBIENT_FPS = 30;
const STILL_FPS = 10;
const ATTENTION = 3000;

const icon = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const PAUSE = icon('<path d="M8.5 5.5v13M15.5 5.5v13"/>');
const PLAY = icon('<path d="M8 5l11 7-11 7z"/>');
const CAMERA = icon('<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.4"/>');

const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 1);
const side = el('aside', 'side', app);
const stage = el('main', 'stage', app);
stage.appendChild(renderer.domElement);
renderer.domElement.setAttribute('aria-label', 'Globe with an arc to each host; the list beside it says the same in words');

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 100);

const globe = new Globe(translucent);
const arcs = new Arcs(springs);
globe.group.add(arcs.ribbons, arcs.ends, arcs.pulses.mesh, arcs.dots.points);
scene.add(globe.group);
const geo = `${import.meta.env.BASE_URL}geo`;
const land = globe.loadLand(`${geo}/countries-110m.json`, 2048).catch((e) => console.error('coastlines:', e));
let fineLand = false;

/** Where the globe rests: home turned to face us, tilted part of the way toward its latitude. */
const restView = (home: { lat: number; lon: number }) => {
  const f = facing(home.lon, home.lat);
  return { yaw: f.yaw, pitch: THREE.MathUtils.clamp(f.pitch * 0.6, -0.5, 0.5) };
};

const hud = new Hud(side, stage, {
  light: (ids) => (arcs.picked = ids),
  turn: (to) => spin.lookAt(restView(to)),
  greet: (a) => callouts.show(`New: ${a.name}`, a.id),
});
const callouts = new Callouts(stage, (id, out) => arcs.endFor(id, out));
/** The buttons in the top right corner, for the panels they open. */
const corner = el('div', 'corner', stage);
const pauseButton = cornerButton(corner, 'Pause', PAUSE);
const pictureButton = cornerButton(corner, 'Save a picture', CAMERA);
const stats = new StatsPanel(corner);

let home: Snapshot['home'] | null = null;
const spin = new Spin(renderer.domElement, FOV, { ...restView({ lat: 50, lon: 10 }), dist: 4 }, springs);

/** Held still, to look at a moment: the traffic on the page stops, and the globe can still be turned. */
let paused = false;

const onSnapshot = (s: Snapshot) => {
  if (!home) spin.jumpTo(restView(s.home));
  home = s.home;
  globe.setHome(s.home.lon, s.home.lat);
  arcs.setHome(s.home.lon, s.home.lat);
  if (!paused) arcs.sync(s);
  hud.snapshot(s);
  if (s.stats) stats.update(s.stats, s.t);
};

const onStatus = (s: Status) => {
  hud.status(s);
  // What was last heard is no longer true: let the arcs fade rather than go on pulsing.
  if (s === 'lost' && !paused) arcs.sync({ flows: [] });
};

(params.has('demo') ? demo : connect)(onSnapshot, onStatus);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.32, 0.3, 0.28);
composer.addPass(bloom);
composer.addPass(new OutputPass());
let glow = true;

const apply = (s: Settings) => {
  const still = reducedMotion();
  spin.still = arcs.still = globe.still = still;
  spin.autospin = s.autospin && !still && !paused;
  arcs.trail = s.trail;
  arcs.flight = s.flight;
  arcs.dots.points.visible = s.dots;
  glow = s.glow;
  setTheme(s.theme === 'custom' ? themeFrom(s.custom) : THEMES[s.theme]);
};
const controls = new Controls(corner, apply);
if (params.has('noglow')) controls.set({ glow: false }, false);
apply(controls.settings);

/** When someone last did something here. */
let attended = -Infinity;

let width = 1;
let height = 1;
let pixelRatio = 1;
const resize = () => {
  width = stage.clientWidth;
  height = stage.clientHeight;
  pixelRatio = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  const halfFov = THREE.MathUtils.degToRad(FOV / 2);
  spin.setFramedDistance(FRAME_RADIUS / Math.sin(halfFov) / Math.min(1, camera.aspect));
  attended = performance.now(); // a resized canvas is empty until it is drawn again
};
new ResizeObserver(resize).observe(stage);
resize();

let pointer: { x: number; y: number } | null = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect();
  pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
});
canvas.addEventListener('pointerleave', () => (pointer = null));

const pause = (on: boolean) => {
  paused = arcs.paused = on;
  hud.pause(on);
  apply(controls.settings);
  if (on) spin.stop();
  pauseButton.innerHTML = on ? PLAY : PAUSE;
  label(pauseButton, on ? 'Go on' : 'Pause');
};
pauseButton.addEventListener('click', () => pause(!paused));

const savePicture = async () => {
  const caption = hud.caption();
  if (!caption) return;
  render(0, clock);
  const blob = await picture(canvas, pixelRatio, caption);
  if (blob) save(blob, caption.file);
  hud.tell(blob ? `Saved ${caption.file}` : 'The picture could not be saved.');
};
pictureButton.addEventListener('click', savePicture);

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // On a button or a field, Space is for that.
  if (e.key === ' ' && !(e.target as Element).closest('button, input, a')) {
    e.preventDefault();
    if (!e.repeat) pause(!paused);
  }
  if (e.key === 'p' && !e.repeat) savePicture();
  if (e.key === 'b') controls.set({ glow: !glow });
  if (e.key === 'h' && home) spin.lookAt(restView(home));
  if (e.key === 's') stats.toggle();
});

for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown']) {
  addEventListener(type, () => (attended = performance.now()), { capture: true, passive: true });
}

let last = performance.now();
let clock = 0;
const frame = (now: number) => {
  requestAnimationFrame(frame);
  const fps = spin.isDragging || now - attended < ATTENTION ? Infinity : reducedMotion() || paused ? STILL_FPS : AMBIENT_FPS;
  if (now - last < 1000 / fps - 4) return; // the screen's own frames never come quite on time
  const dt = Math.min((now - last) / 1000, 0.25);
  last = now;
  if (!paused) clock += dt;
  render(dt, clock);
};
const render = (dt: number, time: number) => {
  spin.update(dt);
  globe.group.rotation.set(spin.pitch, spin.yaw, 0);
  // Up close the near plane comes down with the camera, or it would cut into the ground, and the
  // far side fades out: it would fill the whole view, mirrored through the ground.
  camera.near = Math.min(0.05, (spin.dist - 1) * 0.5);
  camera.updateProjectionMatrix();
  farSide.value = translucent ? FAR_SIDE_BRIGHTNESS * THREE.MathUtils.smoothstep(spin.dist - 1, 0.2, 0.6) : 0;
  if (!fineLand && spin.dist - 1 < FINE_LAND_HEIGHT) {
    fineLand = true;
    // After the coarse ones, so they can't land last and replace these.
    const sharp = Math.min(4096, renderer.capabilities.maxTextureSize);
    land.then(() => globe.loadLand(`${geo}/countries-50m.json`, sharp)).catch((e) => console.error('fine coastlines:', e));
  }
  camera.position.set(0, 0, spin.dist);
  camera.lookAt(0, 0, 0);
  scene.updateMatrixWorld();

  const hovered = pointer && !spin.isDragging ? arcs.pick(pointer.x, pointer.y, camera, globe.group, width, height) : null;
  arcs.hovered = hovered?.id ?? null;
  hud.hover(hovered, pointer?.x, pointer?.y);
  canvas.className = spin.isDragging ? 'dragging' : hovered ? 'pointing' : '';

  arcs.update(dt, time, width, height, pixelRatio);
  callouts.update(paused ? 0 : dt, camera, globe.group, width, height);
  globe.update(time, pixelRatio);
  if (glow) composer.render(dt);
  else renderer.render(scene, camera);
};

requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // Lets a hidden automation tab, where requestAnimationFrame never fires, be stepped by hand.
  let debugTime = 0;
  const step = (frames = 1, dt = 1 / 60) => {
    for (let i = 0; i < frames; i++) render(dt, (debugTime += dt));
  };
  Object.assign(window, { netstats: { arcs, renderer, scene, camera, spin, controls, step } });
}
