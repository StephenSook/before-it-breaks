import { firstVisit } from '../ui/src/wayin.ts';
// The wait for our typefaces. Every page of the site has it. Only this page also has the way in.
import './fonts.ts';

// This runs before the first paint. It says whether this visit gets the way in, so the page never shows first and
// is then covered. Without it, and without JavaScript, the style sheet keeps the way in out of sight.
if (firstVisit()) document.documentElement.dataset.wayIn = 'wait';
