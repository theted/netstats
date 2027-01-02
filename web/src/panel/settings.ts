import { el } from '../dom.ts';
import { onMotionChange, reducedMotion } from '../motion.ts';
import { colorField } from './color-field.ts';
import { cornerSheet, ICONS } from './corner.ts';
import { DEFAULT_THEME, THEMES, type ThemeName } from '../theme.ts';

export interface Settings {
  /** The globe turns by itself when left alone. */
  autospin: boolean;
  /** Seconds an arc takes to fade once its host has dropped out of the feed. */
  trail: number;
  /** Show a dot wherever a host has been seen since the page opened. */
  dots: boolean;
  glow: boolean;
  /** Arcs fly low, like a plane's route, rather than bowing up off the globe. */
  flight: boolean;
  /** A preset, or the colour picked in `custom`. */
  theme: ThemeName | 'custom';
  custom: string;
}

type Toggle = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
const TOGGLES: Toggle[] = ['autospin', 'glow', 'dots', 'flight'];

/** The trail slider's stops, in seconds. */
const TRAILS = [0, 10, 30, 60, 120, 300, 600];
const DEFAULTS: Settings = {
  autospin: true,
  trail: 0,
  dots: false,
  glow: true,
  flight: false,
  theme: DEFAULT_THEME,
  custom: '#ff6a3d',
};
const KEY = 'netstats:settings';

const trailText = (seconds: number) => {
  if (seconds === 0) return 'none';
  return seconds < 60 ? `${seconds} s` : `${seconds / 60} min`;
};

/** Saved settings over the defaults, ignoring anything that isn't a valid value. */
const load = (): Settings => {
  const s = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const key of TOGGLES) if (typeof saved[key] === 'boolean') s[key] = saved[key];
    if (TRAILS.includes(saved.trail)) s.trail = saved.trail;
    if (saved.theme === 'custom' || Object.hasOwn(THEMES, saved.theme)) s.theme = saved.theme;
    if (/^#[0-9a-f]{6}$/i.test(saved.custom)) s.custom = saved.custom;
  } catch {
    // no storage, or something unreadable in it: start from the defaults
  }
  return s;
};

const save = (s: Settings) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // no storage: the settings last as long as the page
  }
};

/** The button in the top right corner and the sheet it opens. Settings are kept in this browser's localStorage. */
export class Controls {
  settings = load();
  private readonly onChange: (s: Settings) => void;
  /** Puts each input in step with the settings. */
  private readonly refresh: (() => void)[] = [];

  constructor(corner: HTMLElement, onChange: (s: Settings) => void) {
    this.onChange = onChange;
    const sheet = cornerSheet(corner, 'settings', 'Settings', ICONS.sliders);

    this.check(sheet, 'autospin', 'Spin by itself');
    const still = el('div', 'note', sheet, 'Your system asks for reduced motion, so the globe holds still.');
    this.refresh.push(() => (still.hidden = !reducedMotion()));
    onMotionChange(() => this.set({}, false));
    this.check(sheet, 'glow', 'Glow');
    this.check(sheet, 'dots', 'Keep a dot where hosts were');
    this.check(sheet, 'flight', 'Flight paths instead of arcs');

    const trail = el('label', 'slider', sheet);
    const row = el('div', 'row', trail);
    el('span', '', row, 'Trail');
    const value = el('span', 'value', row);
    const range = el('input', '', trail);
    range.type = 'range';
    range.min = '0';
    range.max = String(TRAILS.length - 1);
    range.addEventListener('input', () => this.set({ trail: TRAILS[Number(range.value)] }));
    el('div', 'note', trail, 'How long an arc fades after its host leaves');
    this.refresh.push(() => {
      range.value = String(TRAILS.indexOf(this.settings.trail));
      value.textContent = trailText(this.settings.trail);
    });

    const colors = el('fieldset', 'colors', sheet);
    el('legend', '', colors, 'Colour');
    const swatches = el('div', 'swatches', colors);
    const swatch = (theme: Settings['theme'], title: string) => {
      const label = el('label', `swatch ${theme}`, swatches);
      label.title = title;
      const input = el('input', '', label);
      input.type = 'radio';
      input.name = 'theme';
      input.setAttribute('aria-label', title);
      input.addEventListener('change', () => this.set({ theme }));
      this.refresh.push(() => (input.checked = this.settings.theme === theme));
      return (part: string, color: string) => label.style.setProperty(`--of-${part}`, color);
    };
    for (const [name, colours] of Object.entries(THEMES)) {
      const paint = swatch(name as ThemeName, `${name[0].toUpperCase()}${name.slice(1)}`);
      for (const [part, color] of Object.entries(colours)) paint(part, color);
    }
    // Any colour: choosing it brings back the last one picked, and a field to pick another.
    const paint = swatch('custom', 'Any colour');
    const field = colorField(colors, (color) => this.set({ theme: 'custom', custom: color }));
    this.refresh.push(() => {
      paint('accent', this.settings.custom);
      field.show(this.settings.theme === 'custom' ? this.settings.custom : null);
    });

    const reset = el('button', 'reset', sheet, 'Restore defaults');
    reset.addEventListener('click', () => this.set({ ...DEFAULTS, custom: this.settings.custom }));

    for (const r of this.refresh) r();
  }

  /**
   * Changes settings, from the panel or a keyboard shortcut, and keeps the panel in step. With keep
   * false the change lasts only for this page load, as for a URL switch.
   */
  set(change: Partial<Settings>, keep = true) {
    this.settings = { ...this.settings, ...change };
    for (const r of this.refresh) r();
    if (keep) save(this.settings);
    this.onChange(this.settings);
  }

  private check(sheet: HTMLElement, key: Toggle, text: string) {
    const label = el('label', 'check', sheet);
    el('span', '', label, text);
    const input = el('input', '', label);
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.addEventListener('change', () => this.set({ [key]: input.checked }));
    this.refresh.push(() => (input.checked = this.settings[key]));
  }
}
