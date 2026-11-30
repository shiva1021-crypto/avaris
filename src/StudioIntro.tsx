import { useEffect, useRef, useState } from 'react';
import {
  getHomeLensProgress,
  subscribeHomeLensProgress,
  type HomeLensLoadStage,
} from './homeLens/assets';

const seenKey = 'mybi-studio-intro-v4';
const RING_RADIUS = 88;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const ACCENT_CIRCUMFERENCE = 2 * Math.PI * 72;

let introPlayedThisDocumentLoad = false;

export function markIntroHandledForSession() {
  introPlayedThisDocumentLoad = true;
}

const STAGE_LABELS: Record<HomeLensLoadStage, string> = {
  fetching: 'LOADING OPTICS',
  parsing: 'ASSEMBLING APERTURE',
  compiling: 'CALIBRATING GLASS',
  ready: 'OPTICS READY',
  error: 'LOAD INTERRUPTED',
};

export function shouldPlayIntro(isSpaNavigation = false) {
  if (isSpaNavigation || introPlayedThisDocumentLoad) return false;
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type === 'reload') return true;
  try { return !sessionStorage.getItem(seenKey); }
  catch { return true; }
}

export default function StudioIntro({
  ready,
  failed,
  reducedMotion,
  onRevealStart,
  finish,
}: {
  ready: boolean;
  failed: boolean;
  reducedMotion: boolean;
  onRevealStart?: () => void;
  finish: () => void;
}) {
  const [phase, setPhase] = useState<'load' | 'ready' | 'break'>('load');
  const [stage, setStage] = useState<HomeLensLoadStage>(() => getHomeLensProgress().stage);
  const progressCircleRef = useRef<SVGCircleElement>(null);
  const accentCircleRef = useRef<SVGCircleElement>(null);
  const percentTextRef = useRef<HTMLSpanElement>(null);

  const targetProgressRef = useRef(getHomeLensProgress().progress);
  const visualProgressRef = useRef(0);
  const fromCacheRef = useRef(getHomeLensProgress().fromCache);
  const readyRef = useRef(ready);
  const failedRef = useRef(failed);
  const breakingRef = useRef(false);
  const mountedAtRef = useRef(performance.now());
  const onRevealStartRef = useRef(onRevealStart);
  const finishRef = useRef(finish);

  readyRef.current = ready;
  failedRef.current = failed;
  onRevealStartRef.current = onRevealStart;
  finishRef.current = finish;

  useEffect(() => {
    const frame = requestAnimationFrame(() => setPhase(current => (current === 'load' ? 'ready' : current)));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    return subscribeHomeLensProgress(next => {
      targetProgressRef.current = next.progress;
      fromCacheRef.current = next.fromCache;
      setStage(next.stage);
    });
  }, []);

  useEffect(() => {
    let raf = 0;
    let finishTimer = 0;
    let lastTime = performance.now();

    const triggerBreak = () => {
      if (breakingRef.current) return;
      breakingRef.current = true;
      introPlayedThisDocumentLoad = true;
      setPhase('break');
      onRevealStartRef.current?.();
      try { sessionStorage.setItem(seenKey, '1'); } catch { /* Playback works without storage. */ }

      const exitDelay = reducedMotion ? 40 : 540;
      finishTimer = window.setTimeout(() => {
        finishRef.current();
        requestAnimationFrame(() =>
          document.querySelector<HTMLAnchorElement>('.brand')?.focus({ preventScroll: true }),
        );
      }, exitDelay);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const target = readyRef.current ? 1 : Math.max(targetProgressRef.current, 0.04);
      const current = visualProgressRef.current;

      // Ensure a composed, smooth sweep without artificial stall on fast/cached boots.
      const minSweepDuration = reducedMotion ? 0 : fromCacheRef.current ? 300 : 360;
      const elapsed = now - mountedAtRef.current;
      const maxRatePerSec = reducedMotion ? 10 : fromCacheRef.current ? 3.2 : 3.4;
      const easedTarget = current + (target - current) * (1 - Math.exp(-dt * 11));
      const nextProgress = Math.min(target, Math.min(easedTarget, current + maxRatePerSec * dt));

      visualProgressRef.current = readyRef.current && reducedMotion ? 1 : Math.max(current, nextProgress);

      const clamped = Math.max(0, Math.min(1, visualProgressRef.current));
      if (progressCircleRef.current) {
        progressCircleRef.current.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - clamped));
      }
      if (accentCircleRef.current) {
        const arcRatio = Math.min(0.28, clamped * 0.28);
        accentCircleRef.current.style.strokeDasharray = `${ACCENT_CIRCUMFERENCE * arcRatio} ${ACCENT_CIRCUMFERENCE}`;
        accentCircleRef.current.style.strokeDashoffset = String(-ACCENT_CIRCUMFERENCE * clamped * 0.85);
      }
      if (percentTextRef.current) {
        const pct = Math.round(clamped * 100);
        percentTextRef.current.textContent = `${String(pct).padStart(2, '0')}%`;
      }

      if (failedRef.current && elapsed > 300) {
        triggerBreak();
        return;
      }

      if (readyRef.current && clamped >= 0.994 && elapsed >= minSweepDuration) {
        visualProgressRef.current = 1;
        if (progressCircleRef.current) progressCircleRef.current.style.strokeDashoffset = '0';
        if (percentTextRef.current) percentTextRef.current.textContent = '100%';
        triggerBreak();
        return;
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(finishTimer);
    };
  }, [reducedMotion]);

  const statusText = ready ? STAGE_LABELS.ready : STAGE_LABELS[stage];

  return (
    <div
      className={`studio-intro is-${phase}`}
      role="dialog"
      aria-modal="true"
      aria-label="Loading MYBI Digital optical studio"
    >
      <div className="intro-veil" aria-hidden="true" />
      <div className="intro-stage">
        <div className="intro-side intro-side--left" data-preloader-anim="1">
          <span className="intro-kicker">MYBI DIGITAL</span>
          <span className="intro-sub">OPTICAL INTERFACE</span>
        </div>

        <div className="intro-reticle" aria-hidden="true">
          <svg className="intro-reticle-svg" viewBox="0 0 220 220" width="220" height="220">
            <circle className="intro-ring-guide" cx="110" cy="110" r="102" />
            <circle className="intro-ring-track" cx="110" cy="110" r={RING_RADIUS} />
            <circle
              ref={accentCircleRef}
              className="intro-ring-accent"
              cx="110"
              cy="110"
              r="72"
              strokeDasharray={`0 ${ACCENT_CIRCUMFERENCE}`}
            />
            <circle
              ref={progressCircleRef}
              className="intro-ring-progress"
              cx="110"
              cy="110"
              r={RING_RADIUS}
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE}
            />
          </svg>
          <img className="intro-emblem" src="/mybi-titanium.png" alt="" width="44" height="44" />
        </div>

        <div className="intro-side intro-side--right" data-preloader-anim="2">
          <span ref={percentTextRef} className="intro-percent" aria-live="off">00%</span>
          <span className="intro-status" role="status">{statusText}</span>
        </div>
      </div>
      <div className="intro-footer" data-preloader-anim="3">
        <span>CREATIVE PERSPECTIVE</span>
      </div>
    </div>
  );
}
