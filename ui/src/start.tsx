import type { PageCalls } from '@bib/contracts';
import { useGSAP } from '@gsap/react';
import { gsap } from 'gsap';
import { StrictMode, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { frameHasSize } from './frame.ts';
import type { PageSite } from './site.ts';

gsap.registerPlugin(useGSAP);
gsap.config({ autoSleep: 12 });

const motion = '(prefers-reduced-motion: no-preference)';

function firstVisit() {
  if (!matchMedia(motion).matches) return false;
  try {
    const key = 'bib:opened';
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, 'yes');
    return true;
  } catch {
    // A frame without session storage can't promise to show this only once.
    return false;
  }
}

function Loader({ context, fonts }: { context: boolean; fonts: boolean }) {
  const scope = useRef<HTMLDivElement>(null);
  // The catalogue is bundled (40) and the frame has a size (30) before the first render.
  const progress = 70 + (context ? 15 : 0) + (fonts ? 15 : 0);
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add(motion, () => {
      const style = getComputedStyle(scope.current!);
      const seconds = (name: string) => parseFloat(style.getPropertyValue(name)) / 1000;
      gsap.timeline({ defaults: { ease: 'power3.out' } })
        .from('.loading-line', { opacity: 0, duration: seconds('--time-state') })
        .fromTo('.aperture', { width: 0, height: 0 }, {
          width: '35%', height: '35%', duration: seconds('--time-open'),
        }, 0)
        .to('.aperture', { width: '100%', height: '100%', duration: seconds('--time-grow') }, '+=' + seconds('--time-pause'));
    });
    return () => media.revert();
  }, { scope });
  return (
    <div className="loader" ref={scope}>
      <div className="aperture-track" aria-hidden="true">
        <div className="aperture frame" />
      </div>
      <div className="loading-line" aria-hidden="true">
        <span>Before It Breaks</span>
        <span>{context ? 'Loading fonts' : 'Reading Jira'}</span>
        <span>{progress}%</span>
        <div className="blocks">
          {Array.from({ length: 24 }, (_, i) => <i key={i} data-done={(i + 1) * 100 <= progress * 24} />)}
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
  const root = createRoot(element);
  const preference = matchMedia(motion);
  let loading = firstVisit();
  let contextReady = false;
  let fontsReady = false;
  let timeout: number;

  function skip() {
    if (!loading) return;
    loading = false;
    clearTimeout(timeout);
    window.removeEventListener('keydown', skip);
    window.removeEventListener('click', skip);
    preference.removeEventListener('change', skip);
    render();
  }
  function render() {
    if (loading && contextReady && fontsReady) return skip();
    root.render(loading ? <Loader context={contextReady} fonts={fontsReady} /> : (
      <StrictMode><App calls={calls} site={site} /></StrictMode>
    ));
  }
  if (loading) {
    timeout = window.setTimeout(skip, parseFloat(getComputedStyle(element).getPropertyValue('--time-limit')));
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
  const fonts = Promise.all([document.fonts.load('800 1em Archivo'), document.fonts.load('450 1em "Geist Mono"')]);
  void fonts.then(() => {
    fontsReady = true;
    if (loading) render();
  }, skip);
}
