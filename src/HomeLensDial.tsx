import { useEffect, useRef } from 'react';
import './homeLens/home-lens.css';

export default function HomeLensDial({
  onReady,
  onError,
  onNavigate,
  deferReveal = false,
  revealed = true,
}: {
  onReady(): void;
  onError(): void;
  onNavigate?(path: string): void;
  deferReveal?: boolean;
  revealed?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<{ dispose(): void; reveal(): void } | undefined>(undefined);
  const revealedRef = useRef(revealed);
  const onNavigateRef = useRef(onNavigate);
  revealedRef.current = revealed;
  onNavigateRef.current = onNavigate;

  useEffect(() => {
    if (revealed) {
      sceneRef.current?.reveal();
    }
  }, [revealed]);

  useEffect(() => {
    if (!host.current) return;
    const controller = new AbortController();
    let mountedScene: { dispose(): void; reveal(): void } | undefined;
    import('./homeLens/scene')
      .then(module =>
        module.mountHomeLensScene(host.current!, controller.signal, {
          deferReveal,
          onNavigate: path => onNavigateRef.current?.(path),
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

  return <section className="home-lens-hero" aria-label="MYBI Digital perspective selector">
    <div ref={host} className="home-lens-canvas-host" role="img" aria-label="A four-part camera lens navigation dial in the MYBI Digital studio." />
  </section>;
}

