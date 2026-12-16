import type { PageCalls } from '@bib/contracts';
import { useGSAP } from '@gsap/react';
import { gsap } from 'gsap';
import { StrictMode, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { frameHasSize } from './frame.ts';
import type { PageSite } from './site.ts';
import { firstVisit, milliseconds, motion, paintBar } from './wayin.ts';

gsap.registerPlugin(useGSAP);
gsap.config({ autoSleep: 12 });

/**
 * The way in, once in a session. The corner squares are there first. The bar runs up to what is really ready and
 * waits there. At 100 the bar goes, the frame opens out to the corner squares, and `done` hands over to the page,
 * whose headline then arrives. Every time comes from tokens.css.
 */
function Loader({ context, fonts, done }: { context: boolean; fonts: boolean; done: () => void }) {
  const scope = useRef<HTMLDivElement>(null);
  const shown = useRef({ percent: 0 });
  const run = useRef<gsap.core.Tween | null>(null);
  const born = useRef<number | null>(null);
  // The catalogue is bundled (40) and the frame has a size (30) before the first render.
  const progress = 70 + (context ? 15 : 0) + (fonts ? 15 : 0);
  useGSAP(() => {
    const root = scope.current!;
    const style = getComputedStyle(root);
    const seconds = (name: string) => milliseconds(style.getPropertyValue(name)) / 1000;
    const blocks = [...root.querySelectorAll<HTMLElement>('.blocks i')];
    const number = root.querySelector('.percent')!;
    const paint = () => paintBar(number, blocks, shown.current.percent);
    const bar = root.querySelector<HTMLElement>('.loading-line')!.style;
    const frame = root.querySelector<HTMLElement>('.aperture')!.style;
    const leave = () => {
      // Animate plain values so the two pages share the same frame sizes without a CSS parser.
      const view = { opacity: 1, width: '0%', height: '0%' };
      const grow = () => {
        frame.visibility = 'visible';
        frame.width = view.width;
        frame.height = view.height;
      };
      gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: done })
        .to(view, { opacity: 0, duration: seconds('--time-out'), ease: 'power1.in', onUpdate: () => { bar.opacity = String(view.opacity); } })
        .to(view, { width: '35%', height: '35%', duration: seconds('--time-open'), onUpdate: grow })
        .to(view, { width: '100%', height: '100%', duration: seconds('--time-grow'), onUpdate: grow }, '+=' + seconds('--time-pause'));
    };
    // The corner squares have the screen to themselves for a moment. Then the bar comes and starts to run.
    born.current ??= gsap.ticker.time;
    const first = Math.max(0, seconds('--time-first') - (gsap.ticker.time - born.current));
    gsap.delayedCall(first, () => { bar.visibility = 'visible'; });
    run.current?.kill();
    run.current = gsap.to(shown.current, {
      percent: progress,
      duration: (seconds('--time-run') * (progress - shown.current.percent)) / 100,
      delay: first,
      ease: 'none',
      onUpdate: paint,
      onComplete: () => {
        paint();
        if (progress >= 100) leave();
      },
    });
  }, { scope, dependencies: [progress] });
  return (
    <div className="loader" ref={scope}>
      <div className="corners" aria-hidden="true" />
      <div className="aperture-track" aria-hidden="true">
        <div className="aperture frame" />
      </div>
      <div className="loading-line" aria-hidden="true">
        <span>Before It Breaks</span>
        <span className="percent">0%</span>
        <div className="blocks">
          {Array.from({ length: 24 }, (_, i) => <i key={i} />)}
        </div>
      </div>
      <button type="button" className="act">Skip</button>
    </div>
  );
}

/** The question needs neither the project nor the fonts. Late context can arrive during a scan:
 * preserve the site and calls objects so the app keeps the same in-flight Flow. */
export async function startPage(element: HTMLElement, calls: PageCalls, site: PageSite, project: Promise<PageSite['project']>) {
  await frameHasSize();
  // The big letters wait for our typefaces, for as long as the way in may take at most. Then they show whatever happens.
  const typefaces = Promise.all([document.fonts.load('800 1em Archivo'), document.fonts.load('450 1em "Geist Mono"')]);
  const showLetters = (): void => void (element.dataset.fonts = 'ready');
  element.dataset.fonts = 'wait';
  void typefaces.then(showLetters, showLetters);
  window.setTimeout(showLetters, milliseconds(getComputedStyle(element).getPropertyValue('--time-limit')));
  const root = createRoot(element);
  const preference = matchMedia(motion);
  let loading = firstVisit();
  let contextReady = false;
  let fontsReady = false;
  let timeout: number;

  function skip() {
    if (!loading) return;
    loading = false;
    // The person asked to go on, or the way in is over: the letters show with whatever typeface is here.
    showLetters();
    clearTimeout(timeout);
    window.removeEventListener('keydown', skip);
    window.removeEventListener('click', skip);
    preference.removeEventListener('change', skip);
    render();
  }
  function render() {
    root.render(loading ? <Loader context={contextReady} fonts={fontsReady} done={skip} /> : (
      <StrictMode><App calls={calls} site={site} /></StrictMode>
    ));
  }
  if (loading) {
    timeout = window.setTimeout(skip, milliseconds(getComputedStyle(element).getPropertyValue('--time-limit')));
    window.addEventListener('keydown', skip);
    window.addEventListener('click', skip);
    preference.addEventListener('change', skip);
  }
  render();
  void project.then((found) => {
    site.project = found;
    contextReady = true;
    render();
  });
  if (!loading) return;
  void typefaces.then(() => {
    fontsReady = true;
    if (loading) render();
  }, skip);
}
