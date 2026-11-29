import { useEffect, useRef } from 'react';
import './homeLens/home-lens.css';

export default function HomeLensDial({
  onReady,
  onError,
}: {
  onReady(): void;
  onError(): void;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const controller = new AbortController();
    let scene: { dispose(): void } | undefined;
    import('./homeLens/scene')
      .then(module => module.mountHomeLensScene(host.current!, controller.signal))
      .then(handle => {
        scene = handle;
        onReady();
      })
      .catch(error => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.error('The homepage lens could not load.', error);
        onError();
      });
    return () => {
      controller.abort();
      scene?.dispose();
    };
  }, [onError, onReady]);

  return <section className="home-lens-hero" aria-label="MYBI Digital perspective selector">
    <div ref={host} className="home-lens-canvas-host" role="img" aria-label="A four-part camera lens navigation dial in the MYBI Digital studio." />
  </section>;
}

