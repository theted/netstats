/** What a saved picture says of the moment it shows. */
export interface Caption {
  down: string;
  up: string;
  /** Whose traffic it is, and when. */
  line: string;
  file: string;
}

/**
 * The globe as it stands, with the rates and the time under it, as a PNG. Call it right after
 * drawing: the browser empties the globe's canvas once the frame is on the screen.
 */
export const picture = (globe: HTMLCanvasElement, scale: number, c: Caption): Promise<Blob | null> => {
  const canvas = document.createElement('canvas');
  canvas.width = globe.width;
  canvas.height = globe.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(globe, 0, 0);
  ctx.scale(scale, scale);
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const font = getComputedStyle(document.body).fontFamily;
  const bottom = canvas.height / scale - 24;
  ctx.shadowColor = '#000';
  ctx.shadowBlur = 8 * scale;
  let x = 24;
  for (const [name, text] of [['--down', c.down], ['--up', c.up]]) {
    ctx.fillStyle = color(name);
    ctx.fillRect(x, bottom - 34, 14, 4);
    ctx.fillStyle = color('--ink');
    ctx.font = `300 26px ${font}`;
    ctx.fillText(text, x + 21, bottom - 23);
    x += 21 + ctx.measureText(text).width + 24;
  }
  ctx.fillStyle = color('--muted');
  ctx.font = `13px ${font}`;
  ctx.fillText(c.line, 24, bottom);
  return new Promise((done) => canvas.toBlob(done, 'image/png'));
};

/** Hands a file to the browser to save. */
export const save = (blob: Blob, file: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
};
