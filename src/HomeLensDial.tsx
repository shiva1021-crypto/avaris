import { useEffect, useRef, useState } from 'react';
import type { PreviewId } from './homeLens/assets';
import { homeLensSegments } from './homeLens/config';
import './homeLens/home-lens.css';

interface HomeLensSceneHandle {
  dispose(): void;
  reveal(): void;
  setHoveredId(id: PreviewId | null): void;
  selectSegment(id: PreviewId): void;
}

export default function HomeLensDial({
  onReady,
  onError,
  onNavigate,
  onTransitionStart,
  deferReveal = false,
  revealed = true,
}: {
  onReady(): void;
  onError(): void;
  onNavigate?(path: string): void;
  onTransitionStart?(path: string): Promise<void> | void;
  deferReveal?: boolean;
  revealed?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HomeLensSceneHandle | undefined>(undefined);
  const revealedRef = useRef(revealed);
  const onNavigateRef = useRef(onNavigate);
  const onTransitionStartRef = useRef(onTransitionStart);
  const [activeId, setActiveId] = useState<PreviewId | null>(null);
  const [mobileIndex, setMobileIndex] = useState(0);
  const [transitioning, setTransitioning] = useState(false);

  revealedRef.current = revealed;
  onNavigateRef.current = onNavigate;
  onTransitionStartRef.current = onTransitionStart;

  useEffect(() => {
    if (revealed) {
      sceneRef.current?.reveal();
    }
  }, [revealed]);

  useEffect(() => {
    if (!host.current) return;
    const controller = new AbortController();
    let mountedScene: HomeLensSceneHandle | undefined;
    import('./homeLens/scene')
      .then(module =>
        module.mountHomeLensScene(host.current!, controller.signal, {
          deferReveal,
          onNavigate: path => onNavigateRef.current?.(path),
          onTransitionStart: path => {
            setTransitioning(true);
            return onTransitionStartRef.current?.(path);
          },
          onActiveChange: id => {
            setActiveId(id);
            if (id) {
              const found = homeLensSegments.findIndex(segment => segment.id === id);
              if (found >= 0) setMobileIndex(found);
            }
          },
        }),
      )
      .then(handle => {
        mountedScene = handle;
        sceneRef.current = handle;
        if (revealedRef.current) {
          handle.reveal();
        }
        onReady();
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.error('The homepage lens could not load.', error);
        onError();
      });
    return () => {
      controller.abort();
      mountedScene?.dispose();
      if (sceneRef.current === mountedScene) {
        sceneRef.current = undefined;
      }
    };
  }, [deferReveal, onError, onReady]);

  const currentMobileSegment = homeLensSegments[mobileIndex] ?? homeLensSegments[0];

  const stepMobileSegment = (direction: -1 | 1) => {
    if (transitioning) return;
    const nextIndex = (mobileIndex + direction + homeLensSegments.length) % homeLensSegments.length;
    setMobileIndex(nextIndex);
    const nextSegment = homeLensSegments[nextIndex];
    setActiveId(nextSegment.id);
    sceneRef.current?.setHoveredId(nextSegment.id);
  };

  return (
    <section
      className={`home-lens-hero ${transitioning ? 'is-transitioning' : ''}`}
      aria-label="MYBI Digital perspective selector"
    >
      <div
        ref={host}
        className="home-lens-canvas-host"
        role="img"
        aria-label="A four-part camera lens navigation dial in the MYBI Digital studio."
      />

      <nav
        className="home-lens-desktop-nav"
        aria-label="Studio destinations"
        onMouseLeave={() => !transitioning && sceneRef.current?.setHoveredId(null)}
      >
        {homeLensSegments.map((segment, index) => {
          const isActive = activeId === segment.id;
          return (
            <button
              key={segment.id}
              type="button"
              disabled={transitioning}
              className={`home-lens-nav-link ${isActive ? 'is-active' : ''}`}
              onMouseEnter={() => !transitioning && sceneRef.current?.setHoveredId(segment.id)}
              onFocus={() => !transitioning && sceneRef.current?.setHoveredId(segment.id)}
              onBlur={() => !transitioning && sceneRef.current?.setHoveredId(null)}
              onClick={() => sceneRef.current?.selectSegment(segment.id)}
            >
              <span className="home-lens-nav-index">{`0${index + 1}`}</span>
              <span className="home-lens-nav-label">{segment.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="home-lens-mobile-bar" role="region" aria-label="Destination selector">
        <button
          type="button"
          className="home-lens-mobile-arrow"
          aria-label="Previous destination"
          disabled={transitioning}
          onClick={() => stepMobileSegment(-1)}
        >
          ←
        </button>

        <button
          type="button"
          disabled={transitioning}
          className={`home-lens-mobile-pill ${activeId === currentMobileSegment.id ? 'is-active' : ''}`}
          onClick={() => sceneRef.current?.selectSegment(currentMobileSegment.id)}
        >
          <span className="home-lens-mobile-index">{`0${mobileIndex + 1} / 0${homeLensSegments.length}`}</span>
          <span className="home-lens-mobile-label">
            {currentMobileSegment.label} <span aria-hidden="true">↗</span>
          </span>
        </button>

        <button
          type="button"
          className="home-lens-mobile-arrow"
          aria-label="Next destination"
          disabled={transitioning}
          onClick={() => stepMobileSegment(1)}
        >
          →
        </button>
      </div>

      <div className="home-lens-transition-veil" aria-hidden="true" />
    </section>
  );
}
