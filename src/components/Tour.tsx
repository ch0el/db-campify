import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

// Onboarding tour from the Figma file (Main Mockup / Onboarding 0–6, coach mark symbol 204:147):
// a welcome card, then one coach mark per dashboard widget with a spotlight around it.
// Widgets opt in with data-tour="…"; stops whose widget is hidden by the staff member's
// feature choices are left out, and the step count adjusts.
export interface TourStop { target: string; title: string; body: string }
export function tourStops(teamworksSurvey: boolean): TourStop[] {
  return [
    { target: 'stats-by', title: 'Pick your time frame', body: 'Switch between Daily and Weekly, then tap a day. Every card on the page updates to match that day or week.' },
    { target: 'enrollment', title: 'Track enrollment vs. last year', body: 'The big number shows how far ahead or behind you are compared to this time last year. Solid line = this year, dashed = last year.' },
    { target: 'new-players', title: 'Scrub through new players', body: 'Drag the slider along the timeline to see new players for any week. Use Day / Week to change how the bars are grouped.' },
    { target: 'distribution', title: 'See where sign-ups come from', body: `Click a source in the legend to highlight its slice of the chart. Click it again to reset.${teamworksSurvey ? ' Edit the survey question in Teamworks.' : ''}` },
    { target: 'feeder-schools', title: 'Know your top feeder schools', body: 'Schools are ranked by share of enrollment. Arrows show whether each one’s share went up or down compared with this time last year.' },
    { target: 'highlights', title: 'Ask Campify anything', body: 'Read this week’s highlights, tap a suggested question, or type your own.' },
  ];
}

type Rect = { top: number; left: number; width: number; height: number };
type Placement = { top: number; left: number; side: 'left' | 'right' | 'top' | 'bottom'; arrow: number };
const CARD_W = 320, GAP = 20, MARGIN = 16, PAD = 8;

function place(target: Rect, card: { width: number; height: number }): Placement {
  const vw = window.innerWidth, vh = window.innerHeight;
  const clampTop = (t: number) => Math.min(Math.max(MARGIN, t), Math.max(MARGIN, vh - card.height - MARGIN));
  const clampLeft = (l: number) => Math.min(Math.max(MARGIN, l), Math.max(MARGIN, vw - card.width - MARGIN));
  // Beside the widget, aligned near its top as in the design; else below or above it.
  const top = clampTop(target.top + 18);
  const arrowY = (t: number) => Math.min(card.height - 24, Math.max(24, target.top + 46 - t));
  if (target.left + target.width + GAP + card.width <= vw - MARGIN) return { side: 'right', left: target.left + target.width + GAP, top, arrow: arrowY(top) };
  if (target.left - GAP - card.width >= MARGIN) return { side: 'left', left: target.left - GAP - card.width, top, arrow: arrowY(top) };
  const left = clampLeft(target.left + target.width / 2 - card.width / 2);
  const arrowX = Math.min(card.width - 24, Math.max(24, target.left + target.width / 2 - left));
  if (target.top + target.height + GAP + card.height <= vh - MARGIN || target.top < card.height + GAP + MARGIN)
    return { side: 'bottom', left, top: clampTop(target.top + target.height + GAP), arrow: arrowX };
  return { side: 'top', left, top: clampTop(target.top - GAP - card.height), arrow: arrowX };
}

export function Tour({ name, stops, onClose }: { name: string; stops: TourStop[]; onClose: (completed: boolean) => void }) {
  // Widgets are on the page only after the dashboard renders, so check for them after mount.
  const [available, setAvailable] = useState<TourStop[] | null>(null);
  useLayoutEffect(() => { setAvailable(stops.filter(s => document.querySelector(`[data-tour="${s.target}"]`))); }, [stops]);
  const [step, setStep] = useState(-1); // -1 = welcome card
  const [rect, setRect] = useState<Rect | null>(null);
  const [spot, setSpot] = useState<Placement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const stop = step >= 0 && available ? available[step] : null;

  // Keep the page underneath out of reach of keyboard and screen readers while the tour is open.
  useEffect(() => {
    const app = document.querySelector('.app');
    app?.setAttribute('inert', ''); app?.setAttribute('aria-hidden', 'true');
    return () => { app?.removeAttribute('inert'); app?.removeAttribute('aria-hidden'); };
  }, []);
  useEffect(() => { primary.current?.focus(); }, [step, available]);

  // Track the highlighted widget as the page scrolls or resizes.
  useLayoutEffect(() => {
    if (!stop) { setRect(null); return; }
    const el = document.querySelector<HTMLElement>(`[data-tour="${stop.target}"]`);
    if (!el) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const r0 = el.getBoundingClientRect();
    if (r0.top < MARGIN || r0.bottom > window.innerHeight - MARGIN) el.scrollIntoView({ block: r0.height > window.innerHeight * 0.7 ? 'start' : 'center', behavior: reduced ? 'auto' : 'smooth' });
    let frame = 0;
    const measure = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { const r = el.getBoundingClientRect(); setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 }); }); };
    measure();
    window.addEventListener('scroll', measure, true); window.addEventListener('resize', measure);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', measure, true); window.removeEventListener('resize', measure); };
  }, [stop]);
  useLayoutEffect(() => {
    if (!rect || !card.current) { setSpot(null); return; }
    setSpot(place(rect, { width: card.current.offsetWidth, height: card.current.offsetHeight }));
  }, [rect, step]);

  if (!available) return null;
  const next = () => step + 1 < available.length ? setStep(step + 1) : onClose(true);
  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); onClose(false); return; }
    if (e.key !== 'Tab' || !card.current) return;
    const focusable = [...card.current.querySelectorAll<HTMLElement>('button')];
    const first = focusable[0], last = focusable.at(-1)!;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return createPortal(<div className="tour" onKeyDown={onKeyDown}>
    <div className={`tour-scrim ${stop ? 'clear' : ''}`} />
    {stop && rect && <div className="tour-spotlight" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />}
    {!stop ? <div className="tour-welcome" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" ref={card}>
      <img src="/favicon.svg" alt="" width="64" height="64" />
      <p className="tour-kicker">Quick tour · {available.length} stop{available.length === 1 ? '' : 's'}</p>
      <h2 id="tour-title">Welcome to Campify, {name}!</h2>
      <p id="tour-body">Enter the tour to learn how to navigate Campify.</p>
      <div className="tour-actions">
        <button className="tour-secondary" onClick={() => onClose(false)}>Skip for now</button>
        <button className="tour-primary" ref={primary} onClick={() => available.length ? setStep(0) : onClose(true)}>Start tour →</button>
      </div>
    </div> : <div className={`tour-coach side-${spot?.side ?? 'right'}`} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" ref={card}
      style={spot ? { top: spot.top, left: spot.left, ['--arrow' as string]: `${spot.arrow}px` } : { visibility: 'hidden' }}>
      <p className="tour-kicker">Step {step + 1} of {available.length}</p>
      <h2 id="tour-title">{stop.title}</h2>
      <p id="tour-body">{stop.body}</p>
      <div className="tour-actions">
        <button className="tour-skip" onClick={() => onClose(false)}>Skip tour</button>
        <button className="tour-primary" ref={primary} onClick={next}>{step + 1 < available.length ? 'Next →' : 'Got it ✓'}</button>
      </div>
    </div>}
  </div>, document.body);
}
