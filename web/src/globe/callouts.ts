import * as THREE from 'three';
import { el } from '../dom.ts';

/** How long a callout stays, in seconds, and the most shown at once. */
const STAY = 7;
const MOST = 3;

/** Names put on the globe for a moment, beside the end of an arc. */
export class Callouts {
  private readonly stage: HTMLElement;
  private readonly where: (id: string, out: THREE.Vector3) => boolean;
  private readonly shown: { label: HTMLElement; id: string; left: number }[] = [];
  private readonly at = new THREE.Vector3();

  /** where puts the end of a host's arc in out, or reports false when it has none. */
  constructor(stage: HTMLElement, where: (id: string, out: THREE.Vector3) => boolean) {
    this.stage = stage;
    this.where = where;
  }

  show(text: string, id: string) {
    if (this.shown.length === MOST) this.shown.shift()!.label.remove();
    this.shown.push({ label: el('div', 'callout', this.stage, text), id, left: STAY });
  }

  update(dt: number, camera: THREE.Camera, globe: THREE.Object3D, width: number, height: number) {
    for (const c of [...this.shown]) {
      c.left -= dt;
      const found = this.where(c.id, this.at);
      if (c.left <= 0 || !found) {
        c.label.remove();
        this.shown.splice(this.shown.indexOf(c), 1);
        continue;
      }
      this.at.applyMatrix4(globe.matrixWorld);
      const hidden = this.at.dot(camera.position) <= this.at.lengthSq(); // over the horizon
      c.label.classList.toggle('show', !hidden && c.left > 0.6 && c.left < STAY - 0.8);
      if (hidden) continue;
      this.at.project(camera);
      const x = ((this.at.x + 1) / 2) * width;
      // Left of its place where it would run off the right edge.
      const flip = x + 16 + c.label.offsetWidth > width;
      c.label.style.transform = `translate(${x.toFixed(1)}px, ${(((1 - this.at.y) / 2) * height).toFixed(1)}px)${flip ? ' translateX(-100%)' : ''}`;
    }
  }
}
