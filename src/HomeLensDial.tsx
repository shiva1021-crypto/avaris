import { useEffect, useRef, useState } from 'react';
import { useStudioWebGL } from './webgl/StudioWebGLProvider';
import './homeLens/home-lens.css';
import type { StudioRoomId } from './digitalScene/config';
import { preloadHomeLensAssets } from './homeLens/assets';

interface HomeLensSceneHandle {
  dispose(): void;
  reveal(): void;
  explore(path?: string): void;
  activate(): void;
  prepareReturn(roomId: StudioRoomId): Promise<void>;
  returnFromStudio(roomId: StudioRoomId): boolean;
}

export default function HomeLensDial({
  onReady,
  onError,
  onNavigate,
  onTransitionStart,
  deferReveal = false,
  revealed = true,
  active = true,
  returnFromRoom,
  onReturnComplete,
  onReturnPrepared,
}: {
  onReady(): void;
  onError(): void;
  onNavigate?(path: string): void;
  onTransitionStart?(path: string): Promise<void> | void;
  deferReveal?: boolean;
  revealed?: boolean;
  active?: boolean;
  returnFromRoom?: StudioRoomId | null;
  onReturnComplete?(): void;
  onReturnPrepared?(): void;
}) {
  const { ensureHost } = useStudioWebGL();
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HomeLensSceneHandle | undefined>(undefined);
  const onNavigateRef = useRef(onNavigate);
  const onTransitionStartRef = useRef(onTransitionStart);
  const [transitioning, setTransitioning] = useState(false);
  const [transitionResourcesReady, setTransitionResourcesReady] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [failed, setFailed] = useState(false);
  const handledReturnRoom = useRef<StudioRoomId | null>(null);

  onNavigateRef.current = onNavigate;
  onTransitionStartRef.current = onTransitionStart;

  useEffect(() => {
    if (!active && returnFromRoom && onReturnPrepared) {
      if (failed) {
        onReturnPrepared();
        return;
      }
      const scene = sceneRef.current;
      if (!scene) return;
      let cancelled = false;
      void scene.prepareReturn(returnFromRoom).catch(() => {}).finally(() => {
        if (!cancelled) onReturnPrepared();
      });
      return () => { cancelled = true; };
    }
    if (!active || !mounted) return;
    const scene = sceneRef.current;
    if (!scene) return;
    if (returnFromRoom && handledReturnRoom.current !== returnFromRoom) {
      handledReturnRoom.current = returnFromRoom;
      setTransitioning(true);
      if (scene.returnFromStudio(returnFromRoom)) return;
      setTransitioning(false);
      onReturnComplete?.();
    }
    if (!returnFromRoom) handledReturnRoom.current = null;
    scene.activate();
    if (revealed) scene.reveal();
  }, [active, failed, mounted, onReturnComplete, onReturnPrepared, returnFromRoom, revealed]);

  useEffect(() => {
    if (!host.current) return;
    const controller = new AbortController();
    let mountedScene: HomeLensSceneHandle | undefined;
    const getRenderer = ensureHost().then(webgl => {
      void preloadHomeLensAssets().catch(() => {});
      void webgl.prepareSharedRoomEnvironment();
      return webgl;
    });
    Promise.all([getRenderer, import('./homeLens/scene')])
      .then(([webgl, module]) =>
        module.mountHomeLensScene(host.current!, controller.signal, webgl, {
          deferReveal,
          onNavigate: path => onNavigateRef.current?.(path),
          onTransitionStart: path => onTransitionStartRef.current?.(path),
          onTransitionResourcesReady: () => {
            setTransitionResourcesReady(true);
          },
          onCameraMovementStart: () => {
            setTransitioning(true);
          },
          onTransitionFailed: () => {
            setTransitioning(false);
          },
          onReturnComplete: () => {
            setTransitioning(false);
            onReturnComplete?.();
          },
        }),
      )
      .then(handle => {
        mountedScene = handle;
        sceneRef.current = handle;
        setMounted(true);
        onReady();
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.warn('The homepage lens could not load.', error);
        setFailed(true);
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

  return (
    <section
      className={`home-lens-hero ${transitioning ? 'is-transitioning' : ''}`}
      aria-label="MYBI Digital creative studio"
    >
      <div className="home-environment" aria-hidden="true" />

      <div
        ref={host}
        className="home-lens-canvas-host"
        role="img"
        aria-label="Animated MYBI cinema lens showing a 360-degree studio preview inside its aperture."
      />

      <aside className="home-hero-left">
        <p className="home-hero-kicker">01 · CREATIVE STUDIO</p>
        <h1 className="home-hero-title">
          Every frame built to <em>move attention.</em>
        </h1>
      </aside>

      <aside className="home-hero-right">
        <p className="home-hero-kicker">FILM · WEB · GROWTH</p>
        <p className="home-hero-copy">
          Cinema-grade brand films, bespoke websites and ongoing digital marketing—united inside one studio.
        </p>
        <span className="home-hero-rule" aria-hidden="true" />
      </aside>

      <button
        type="button"
        className="home-hero-explore"
        disabled={!failed && (transitioning || !transitionResourcesReady)}
        onClick={() => {
          if (failed) onNavigate?.('/services/');
          else sceneRef.current?.explore();
        }}
      >
        <span className="home-explore-dot" aria-hidden="true" />
        <span>Explore</span>
        <span className="home-explore-arrow" aria-hidden="true">↗</span>
      </button>
    </section>
  );
}
