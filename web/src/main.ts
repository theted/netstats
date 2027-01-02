import { el } from './dom.ts';
import { demo } from './feed/demo.ts';
import { connect, type Snapshot, type Status } from './feed/feed.ts';
import { View } from './globe/view.ts';
import { cornerButton, ICONS, label } from './panel/corner.ts';
import { help, widths } from './panel/help.ts';
import { Panel } from './panel/panel.ts';
import { picture, save } from './panel/picture.ts';
import { Controls, type Settings } from './panel/settings.ts';
import { StatsSheet } from './panel/stats.ts';
import { setTheme, themeFrom, THEMES } from './theme.ts';
import './styles/index.css';

const params = new URLSearchParams(location.search);

const app = document.getElementById('app')!;
const stage = el('main', 'stage', app);
const view = new View(
  stage,
  { springs: params.has('springs'), translucent: !params.has('solid') },
  {
    point: (at) => panel.point(at),
    press: (at) => panel.press(at),
    frame: (dt) => panel.frame(dt),
  },
);
const panel = new Panel(app, stage, view);
app.append(stage); // after the words in reading order
widths(el('div', 'key', stage));

/** The buttons in the top right corner, and the sheets some of them open. */
const corner = el('div', 'corner', stage);
const pauseButton = cornerButton(corner, 'Pause', ICONS.pause);
const pictureButton = cornerButton(corner, 'Save a picture', ICONS.camera);
const stats = new StatsSheet(corner);

/** Held still, to look at a moment: the traffic on the page stops, and the globe can still be turned. */
let paused = false;
const apply = (s: Settings) => {
  view.apply(s, paused);
  setTheme(s.theme === 'custom' ? themeFrom(s.custom) : THEMES[s.theme]);
};
const controls = new Controls(corner, apply);
const helpSheet = help(corner);
if (params.has('noglow')) controls.set({ glow: false }, false);
apply(controls.settings);

const onSnapshot = (s: Snapshot) => {
  view.setHome(s.home);
  view.sync(s);
  panel.snapshot(s);
  if (s.stats) stats.update(s.stats, s.t);
};
const onStatus = (s: Status) => {
  panel.status(s);
  // What was last heard is no longer true: let the arcs fade rather than go on pulsing.
  if (s === 'lost') view.sync({ flows: [] });
};
(params.has('demo') ? demo : connect)(onSnapshot, onStatus);

const pause = (on: boolean) => {
  paused = on;
  panel.pause(on);
  apply(controls.settings);
  pauseButton.innerHTML = on ? ICONS.play : ICONS.pause;
  label(pauseButton, on ? 'Go on' : 'Pause');
};
pauseButton.addEventListener('click', () => pause(!paused));

const savePicture = async () => {
  const caption = panel.caption();
  if (!caption) return;
  view.draw();
  const blob = await picture(view.canvas, view.pixelRatio, caption);
  if (blob) save(blob, caption.file);
  panel.tell(blob ? `Saved ${caption.file}` : 'The picture could not be saved.');
};
pictureButton.addEventListener('click', savePicture);

const KEYS: Record<string, () => void> = {
  ' ': () => pause(!paused),
  p: savePicture,
  b: () => controls.set({ glow: !controls.settings.glow }),
  h: () => view.lookHome(),
  s: () => stats.toggle(),
  '?': () => helpSheet.togglePopover(),
};
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  // On a button or a field, Space is for that.
  if (e.key === ' ' && (e.target as Element).closest('button, input, a')) return;
  if (!(e.key in KEYS)) return;
  e.preventDefault();
  KEYS[e.key]();
});
