import { firstVisit, milliseconds } from '../ui/src/wayin.ts';

const root = document.documentElement;

// This runs before the first paint. It says whether this visit gets the way in, so the page never shows first and
// is then covered. Without it, and without JavaScript, the style sheet keeps the way in out of sight.
if (firstVisit()) root.dataset.wayIn = 'wait';

// The page waits for our typefaces, for as long as the way in may take at most, the way the big letters of the app
// do. Until then it is laid out and not drawn, so it is never drawn in a face of the system first and then moved
// when ours arrive. A machine without the faces that our stand-ins are sized from would show that move.
root.dataset.fonts = 'wait';
const show = () => void delete root.dataset.fonts;
// One frame is laid out with our typefaces while the page is still out of sight. On the next one it is drawn, in place.
const settled = () => void requestAnimationFrame(() => requestAnimationFrame(show));
void Promise.all([document.fonts.load('800 1em Archivo'), document.fonts.load('450 1em "Geist Mono"')]).then(settled, show);
setTimeout(show, milliseconds(getComputedStyle(root).getPropertyValue('--time-limit')));
