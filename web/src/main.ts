import { el } from './dom.ts';
import { demo } from './feed/demo.ts';
import { connect, type Snapshot, type Status } from './feed/feed.ts';
import { View } from './globe/view.ts';
import { Hud } from './panel/hud.ts';
import { cornerButton, label } from './panel/panel.ts';
import { picture, save } from './panel/picture.ts';
import { Controls, type Settings } from './panel/settings.ts';
import { StatsPanel } from './panel/stats.ts';
import { setTheme, themeFrom, THEMES } from './theme.ts';
import './style.css';

const params = new URLSearchParams(location.search);

const icon = (paths: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const PAUSE = icon('<path d="M8.5 5.5v13M15.5 5.5v13"/>');
const PLAY = icon('<path d="M8 5l11 7-11 7z"/>');
const CAMERA = icon('<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.4"/>');

const app = document.getElementById('app')!;
const side = el('aside', 'side', app);
const stage = el('main', 'stage', app);
const view = new View(stage, { springs: params.has('springs'), translucent: !params.has('solid') }, (...at) => hud.hover(...at));
const hud = new Hud(side, stage, {
  light: (ids) => view.light(ids),
  turn: (to) => view.lookAt(to),
  greet: (a) => view.name(`New: ${a.name}`, a.id),
});

/** The buttons in the top right corner, for the panels they open. */
const corner = el('div', 'corner', stage);
const pauseButton = cornerButton(corner, 'Pause', PAUSE);
const pictureButton = cornerButton(corner, 'Save a picture', CAMERA);
const stats = new StatsPanel(corner);

/** Held still, to look at a moment: the traffic on the page stops, and the globe can still be turned. */
let paused = false;
let glow = true;
const apply = (s: Settings) => {
  glow = s.glow;
  view.apply(s, paused);
  setTheme(s.theme === 'custom' ? themeFrom(s.custom) : THEMES[s.theme]);
};
const controls = new Controls(corner, apply);
if (params.has('noglow')) controls.set({ glow: false }, false);
apply(controls.settings);

const onSnapshot = (s: Snapshot) => {
  view.setHome(s.home);
  view.sync(s);
  hud.snapshot(s);
  if (s.stats) stats.update(s.stats, s.t);
};
const onStatus = (s: Status) => {
  hud.status(s);
  // What was last heard is no longer true: let the arcs fade rather than go on pulsing.
  if (s === 'lost') view.sync({ flows: [] });
};
(params.has('demo') ? demo : connect)(onSnapshot, onStatus);

const pause = (on: boolean) => {
  paused = on;
  hud.pause(on);
  apply(controls.settings);
  pauseButton.innerHTML = on ? PLAY : PAUSE;
  label(pauseButton, on ? 'Go on' : 'Pause');
};
pauseButton.addEventListener('click', () => pause(!paused));

const savePicture = async () => {
  const caption = hud.caption();
  if (!caption) return;
  view.draw();
  const blob = await picture(view.canvas, view.pixelRatio, caption);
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
  if (e.key === 'h') view.lookHome();
  if (e.key === 's') stats.toggle();
});
