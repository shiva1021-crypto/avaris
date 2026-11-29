import { useEffect, useRef, useState } from 'react';
import type { PreviewId } from './homeLens/assets';
import { homeLensSegments } from './homeLens/config';
import './homeLens/home-lens.css';

interface HomeLensSceneHandle {
  dispose(): void;
  reveal(): void;
  explore(): void;
  setHoveredId(id: PreviewId | null): void;
  selectSegment(id: PreviewId): void;
  enterSegment(id?: PreviewId): void;
}

export default function HomeLensDial({
  onReady,
  onError,
  onNavigate,
  onExploreStart,
  onTransitionStart,
  deferReveal = false,
  revealed = true,
}: {
  onReady(): void;
  onError(): void;
  onNavigate?(path: string): void;
  onExploreStart?(): void;
  onTransitionStart?(path: string): Promise<void> | void;
  deferReveal?: boolean;
  revealed?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HomeLensSceneHandle | undefined>(undefined);
  const revealedRef = useRef(revealed);
  const onNavigateRef = useRef(onNavigate);
  const onExploreStartRef = useRef(onExploreStart);
  const onTransitionStartRef = useRef(onTransitionStart);

  const [exploring, setExploring] = useState(false);
  const [activeId, setActiveId] = useState<PreviewId>('business-marketing');
  const [transitioning, setTransitioning] = useState(false);

  revealedRef.current = revealed;
  onNavigateRef.current = onNavigate;
  onExploreStartRef.current = onExploreStart;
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
          onExploreStart: () => {
            setExploring(true);
            onExploreStartRef.current?.();
          },
          onActiveChange: id => {
            if (id) setActiveId(id);
          },
          onTransitionStart: path => {
            setTransitioning(true);
            return onTransitionStartRef.current?.(path);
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

  const activeSegment = homeLensSegments.find(segment => segment.id === activeId) ?? homeLensSegments[0];

  const handleSegmentClick = (id: PreviewId) => {
    if (transitioning) return;
    if (id === activeId && exploring) {
      sceneRef.current?.enterSegment(id);
    } else {
      setActiveId(id);
      sceneRef.current?.selectSegment(id);
    }
  };

  return (
    <section
      className={`home-lens-hero ${exploring ? 'is-exploring' : ''} ${transitioning ? 'is-transitioning' : ''}`}
      aria-label="MYBI Digital creative studio"
    >
      <div className="home-environment" aria-hidden="true" />

      <div
        ref={host}
        className="home-lens-canvas-host"
        role="img"
        aria-label="Animated MYBI cinema lens hovering above a reflective dark studio floor."
      />

      <aside className="home-hero-left" aria-hidden={exploring}>
        <p className="home-hero-kicker">01 · CREATIVE STUDIO</p>
        <h1 className="home-hero-title">
          Every frame built to <em>move attention.</em>
        </h1>
      </aside>

      <aside className="home-hero-right" aria-hidden={exploring}>
        <p className="home-hero-kicker">FILM · WEB · GROWTH</p>
        <p className="home-hero-copy">
          Cinema-grade brand films, bespoke websites and ongoing digital marketing—united inside one studio.
        </p>
        <span className="home-hero-rule" aria-hidden="true" />
      </aside>

      <button
        type="button"
        className="home-hero-explore"
        disabled={exploring || transitioning}
        tabIndex={exploring ? -1 : 0}
        onClick={() => sceneRef.current?.explore()}
      >
        <span className="home-explore-dot" aria-hidden="true" />
        <span>Explore</span>
        <span className="home-explore-arrow" aria-hidden="true">↗</span>
      </button>

      <div
        className="home-holo-dock"
        role="toolbar"
        aria-label="Studio destinations"
        aria-hidden={!exploring}
      >
        <div className="home-holo-pills">
          {homeLensSegments.map((segment, index) => {
            const isActive = activeId === segment.id;
            return (
              <button
                key={segment.id}
                type="button"
                disabled={!exploring || transitioning}
                tabIndex={exploring ? 0 : -1}
                aria-pressed={isActive}
                className={`home-holo-pill ${isActive ? 'is-active' : ''}`}
                onClick={() => handleSegmentClick(segment.id)}
              >
                <span className="home-holo-index">{`0${index + 1}`}</span>
                <span className="home-holo-label">{segment.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="home-holo-enter"
          disabled={!exploring || transitioning}
          tabIndex={exploring ? 0 : -1}
          aria-label={`Enter ${activeSegment.label}`}
          onClick={() => sceneRef.current?.enterSegment(activeSegment.id)}
        >
          <span>Enter</span>
          <span aria-hidden="true">↗</span>
        </button>
      </div>
    </section>
  );
}
