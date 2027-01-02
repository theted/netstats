export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent: Element, text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.textContent = text;
  parent.append(e);
  return e;
};

/** A shape inside an SVG picture, or the picture itself. */
export const shape = <K extends keyof SVGElementTagNameMap>(tag: K, className: string, parent: Element): SVGElementTagNameMap[K] => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  e.setAttribute('class', className);
  parent.append(e);
  return e;
};

/** Changes an element's text only if it is another: writing the same again still costs a layout. */
export const setText = (e: Element, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};
