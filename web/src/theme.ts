import * as THREE from 'three';

export interface Theme {
  /** Home, the rim of the atmosphere, dawn and dusk, and the controls. */
  accent: string;
  /** Traffic sent and received: arcs, pulses, figures and the history chart. */
  up: string;
  down: string;
}

export const THEMES = {
  ice: { accent: '#7fd4ff', up: '#d9702b', down: '#2b97d8' },
  phosphor: { accent: '#5dff9d', up: '#c85a9a', down: '#12a152' },
  amber: { accent: '#ffc247', up: '#3f86e0', down: '#b98200' },
  synth: { accent: '#ff7ad9', up: '#d4557c', down: '#8f6ae8' },
  mono: { accent: '#e6eef5', up: '#7d8998', down: '#dce5ee' },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;

/** The theme until one is picked: blue for downloads, orange for uploads. */
export const DEFAULT_THEME: ThemeName = 'ice';

/**
 * The scene's colours. Every material holds these objects themselves as uniform values, so
 * setTheme changes them in place and the next frame draws in the new colours. The HUD follows
 * through CSS variables.
 */
export const ACCENT = new THREE.Color(THEMES[DEFAULT_THEME].accent);
export const UP_COLOR = new THREE.Color(THEMES[DEFAULT_THEME].up);
export const DOWN_COLOR = new THREE.Color(THEMES[DEFAULT_THEME].down);

/**
 * A theme for any colour: it becomes the accent and, deepened, the download colour, with uploads
 * from the far side of the colour wheel so the two stay apart.
 */
export const themeFrom = (color: string): Theme => {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(color).getHSL(hsl, THREE.SRGBColorSpace);
  const { h, s } = hsl;
  const shade = (turn: number, light: number) =>
    `#${new THREE.Color().setHSL((h + turn) % 1, s, light, THREE.SRGBColorSpace).getHexString()}`;
  return { accent: shade(0, Math.min(Math.max(hsl.l, 0.6), 0.8)), up: shade(0.5, 0.56), down: shade(0, 0.54) };
};

export const setTheme = (t: Theme) => {
  ACCENT.set(t.accent);
  UP_COLOR.set(t.up);
  DOWN_COLOR.set(t.down);
  const css = document.documentElement.style;
  css.setProperty('--accent', t.accent);
  css.setProperty('--up', t.up);
  css.setProperty('--down', t.down);
};
