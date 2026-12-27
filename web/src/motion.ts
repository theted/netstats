/** The system's "reduce motion" setting, followed while the page is open. */
const query = matchMedia('(prefers-reduced-motion: reduce)');

export const reducedMotion = () => query.matches;
export const onMotionChange = (f: () => void) => query.addEventListener('change', f);
