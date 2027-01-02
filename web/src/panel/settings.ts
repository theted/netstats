import { el } from '../dom.ts';
import { onMotionChange, reducedMotion } from '../motion.ts';
import { colorField } from './color-field.ts';
import { cornerPanel } from './panel.ts';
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

const COG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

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

/** The cog in the top right corner and the panel it opens. Settings are kept in this browser's localStorage. */
export class Controls {
  settings = load();
  private readonly onChange: (s: Settings) => void;
  /** Puts each input in step with the settings. */
  private readonly refresh: (() => void)[] = [];

  constructor(corner: HTMLElement, onChange: (s: Settings) => void) {
    this.onChange = onChange;
    const { button, panel } = cornerPanel(corner, 'settings', 'Settings', COG);
    button.classList.add('cog');

    this.check(panel, 'autospin', 'Spin by itself');
    const still = el('div', 'note', panel, 'Your system asks for reduced motion, so the globe holds still.');
    this.refresh.push(() => (still.hidden = !reducedMotion()));
    onMotionChange(() => this.set({}, false));
    this.check(panel, 'glow', 'Glow');
    this.check(panel, 'dots', 'Keep a dot where hosts were');
    this.check(panel, 'flight', 'Flight paths instead of arcs');

    const trail = el('label', 'slider', panel);
    const row = el('div', 'row', trail);
    el('span', '', row, 'Trail');
    const value = el('span', 'value', row);
    const range = el('input', '', trail) as HTMLInputElement;
    range.type = 'range';
    range.min = '0';
    range.max = String(TRAILS.length - 1);
    range.addEventListener('input', () => this.set({ trail: TRAILS[Number(range.value)] }));
    el('div', 'note', trail, 'How long an arc fades after its host leaves');
    this.refresh.push(() => {
      range.value = String(TRAILS.indexOf(this.settings.trail));
      value.textContent = trailText(this.settings.trail);
    });

    const colors = el('fieldset', 'colors', panel);
    el('legend', '', colors, 'Colour');
    const swatches = el('div', 'swatches', colors);
    for (const [name, theme] of Object.entries(THEMES)) {
      const swatch = el('label', 'swatch', swatches);
      swatch.title = name;
      swatch.style.setProperty('--swatch', theme.accent);
      const input = el('input', '', swatch) as HTMLInputElement;
      input.type = 'radio';
      input.name = 'theme';
      input.setAttribute('aria-label', name);
      input.addEventListener('change', () => this.set({ theme: name as ThemeName }));
      this.refresh.push(() => (input.checked = this.settings.theme === name));
    }
    // Any colour: choosing the swatch brings back the last one picked, and a field to pick another.
    const custom = el('label', 'swatch custom', swatches);
    custom.title = 'any color';
    const choose = el('input', '', custom) as HTMLInputElement;
    choose.type = 'radio';
    choose.name = 'theme';
    choose.setAttribute('aria-label', 'any color');
    choose.addEventListener('change', () => this.set({ theme: 'custom' }));
    const field = colorField(colors, (color) => this.set({ theme: 'custom', custom: color }));
    this.refresh.push(() => {
      choose.checked = this.settings.theme === 'custom';
      custom.style.setProperty('--swatch', this.settings.custom);
      field.show(this.settings.theme === 'custom' ? this.settings.custom : null);
    });

    const reset = el('button', 'reset', panel, 'Restore defaults');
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

  private check(panel: HTMLElement, key: Toggle, text: string) {
    const label = el('label', 'check', panel);
    const input = el('input', '', label) as HTMLInputElement;
    input.type = 'checkbox';
    el('span', '', label, text);
    input.addEventListener('change', () => this.set({ [key]: input.checked }));
    this.refresh.push(() => (input.checked = this.settings[key]));
  }
}
