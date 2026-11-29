import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import gsap from 'gsap';
import StudioIntro, { shouldPlayIntro } from './StudioIntro';
import HomeLensDial from './HomeLensDial';
import StudioAtmosphere from './StudioAtmosphere';
import { preloadHomeLensAssets } from './homeLens/assets';
import { pages } from './pages';
import type { StudioRoomId } from './digitalScene/config';

const DigitalMarketingPage = lazy(() => import('./DigitalMarketingPage'));
let destinationStudioPreload: Promise<void> | null = null;

function preloadDestinationStudio(): Promise<void> {
  if (!destinationStudioPreload) {
    destinationStudioPreload = Promise.all([
      import('./DigitalMarketingPage'),
      import('./digitalScene'),
    ])
      .then(() => {})
      .catch(() => {
        destinationStudioPreload = null;
      });
  }
  return destinationStudioPreload;
}

const STUDIO_ROUTES: Record<string, StudioRoomId> = {
  '/services/': 'marketing',
  '/brand-films/': 'brand-films',
  '/weddings-events/': 'weddings-events',
  '/work/': 'work',
  '/about/': 'about',
};

function normalizePath(pathname: string) {
  return pathname.replace(/\/index\.html$/, '/').replace(/\/?$/, '/');
}

type Navigate = (href: string) => void;

function handleInternalLink(event: MouseEvent<HTMLAnchorElement>, href: string, navigate: Navigate) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  navigate(href);
}

function StudioApp({
  pathname,
  navigate,
  transitioning = false,
  onPrepareRouteTransition,
}: {
  pathname: string;
  navigate: Navigate;
  transitioning?: boolean;
  onPrepareRouteTransition?: (path: string) => Promise<void>;
}) {
  const currentPage = pages.find(page => page.path === pathname);
  const isServicesPage = Boolean(currentPage);
  const arrival = useRef<HTMLDivElement>(null);
  const [arriving] = useState(() => {
    try { return isServicesPage && sessionStorage.getItem('avaris-lens-transition') === '1'; }
    catch { return false; }
  });
  const shell = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 767px), (pointer: coarse)').matches);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [intro, setIntro] = useState(() => !isServicesPage && shouldPlayIntro());
  const [deferLensReveal] = useState(() => !isServicesPage && shouldPlayIntro());
  const [introRevealing, setIntroRevealing] = useState(false);
  const finishIntro = useRef(() => setIntro(false)).current;
  const startLensReveal = useRef(() => setIntroRevealing(true)).current;
  const playingIntro = intro;
  const ready = useRef(() => setLoaded(true)).current;
  const fail = useRef(() => setFailed(true)).current;
  const startLensTransition = useCallback((path: string) => {
    if (onPrepareRouteTransition) {
      return onPrepareRouteTransition(path);
    }
    try { sessionStorage.setItem('avaris-lens-transition', '1'); } catch { /* Storage may be unavailable. */ }
    return preloadDestinationStudio();
  }, [onPrepareRouteTransition]);

  const startExploreMode = useCallback(() => {
    void preloadDestinationStudio();
  }, []);

  useEffect(() => {
    if (!isServicesPage) {
      void preloadHomeLensAssets().catch(() => {});
    }
  }, [isServicesPage]);

  useEffect(() => {
    const mobileLayout = matchMedia('(max-width: 767px), (pointer: coarse)');
    const updateLayout = () => setMobile(mobileLayout.matches);
    mobileLayout.addEventListener('change', updateLayout);
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReducedMotion(media.matches);
    media.addEventListener('change', change);
    const context = gsap.context(() => {
      if (arrival.current) {
        sessionStorage.removeItem('avaris-lens-transition');
        gsap.to(arrival.current, { opacity: 0, duration: media.matches ? 0 : .62, ease: 'power2.out' });
      }
      if (media.matches || mobileLayout.matches) return;
      if (isServicesPage) gsap.from('.services-opening', { opacity: 0, y: 18, duration: 1.2, delay: .15, ease: 'power3.out' });
    }, shell);
    return () => { context.revert(); media.removeEventListener('change', change); mobileLayout.removeEventListener('change', updateLayout); };
  }, []);

  useEffect(() => {
    if (playingIntro || reducedMotion || mobile || !shell.current) return;
    const context = gsap.context(() => {
      gsap.from('.site-header', { opacity: 0, y: -12, duration: 0.9, ease: 'power2.out' });
    }, shell);
    return () => context.revert();
  }, [mobile, playingIntro, reducedMotion]);

  return <><main inert={playingIntro} ref={shell} id={isServicesPage ? 'services' : 'home'} className={isServicesPage ? 'services-page' : `homepage ${loaded ? 'is-ready' : ''} ${mobile ? 'is-static-mobile' : ''} ${transitioning ? 'is-transitioning' : ''}`}>
    {isServicesPage && <div className="services-ambience" aria-hidden="true"><div className="studio-background" /><StudioAtmosphere reducedMotion={reducedMotion || mobile} fullBackdrop /></div>}
    <header className="site-header">
      <a className="brand" href="/" aria-label="MYBI Digital home" onClick={event => handleInternalLink(event, '/', navigate)}><img className="brand-mark" src="/mybi-titanium.png" alt="" /></a>
      {isServicesPage && <nav className="desktop-nav" aria-label="Desktop navigation">
        {pages.slice(0, -1).map(page => <a key={page.path} href={page.path} onClick={event => handleInternalLink(event, page.path, navigate)} aria-current={currentPage === page ? 'page' : undefined}>{page.title}</a>)}
      </nav>}
      <button className="contact-button site-menu-toggle" aria-haspopup="dialog" onClick={() => menu.current?.showModal()}><span>Menu</span><span className="menu-lines" aria-hidden="true" /></button>
    </header>
    {currentPage ? <section className="services-opening page-copy">
      <h1>{currentPage.title}</h1>
      <p>{currentPage.description}</p>
      {currentPage.details && <p>{currentPage.details}</p>}
      {currentPage.path !== '/contact/' && <a href="/contact/">Contact us ↗</a>}
    </section> : <>
      <HomeLensDial
        onReady={ready}
        onError={fail}
        onNavigate={navigate}
        onExploreStart={startExploreMode}
        onTransitionStart={startLensTransition}
        deferReveal={deferLensReveal}
        revealed={!playingIntro || introRevealing}
      />
      {failed && <div className="loading-label" role="status">The studio could not load.<button onClick={() => location.reload()}>Try again</button></div>}
    </>}
    {arriving && <div ref={arrival} className="lens-blackout lens-arrival" aria-hidden="true" />}
    <dialog ref={menu} className="chapter-dialog site-menu" aria-label="Site menu" onClick={event => { if (event.target === event.currentTarget) menu.current?.close(); }}>
      <button className="close-dialog" aria-label="Close menu" onClick={() => menu.current?.close()}>×</button>
      <nav aria-label="Main navigation">
        <a href="/" onClick={event => handleInternalLink(event, '/', navigate)} aria-current={currentPage ? undefined : 'page'}>Home</a>
        {pages.map(page => <a key={page.path} href={page.path} onClick={event => handleInternalLink(event, page.path, navigate)} aria-current={currentPage === page ? 'page' : undefined}>{page.title}</a>)}
      </nav>
    </dialog>
  </main>{playingIntro && <StudioIntro ready={loaded} failed={failed} finish={finishIntro} onRevealStart={startLensReveal} reducedMotion={reducedMotion} />}</>;
}

export default function App() {
  const [pathname, setPathname] = useState(() => normalizePath(window.location.pathname));
  const [transitionTarget, setTransitionTarget] = useState<{ path: string; room: StudioRoomId } | null>(null);
  const overlayReadyResolver = useRef<(() => void) | null>(null);

  const handleOverlaySceneReady = useCallback(() => {
    overlayReadyResolver.current?.();
    overlayReadyResolver.current = null;
  }, []);

  const startOverlayTransition = useCallback((href: string) => {
    const nextPath = normalizePath(new URL(href, window.location.href).pathname);
    const targetRoom = STUDIO_ROUTES[nextPath];
    if (!targetRoom) {
      return preloadDestinationStudio();
    }
    const sceneReadyPromise = new Promise<void>(resolve => {
      overlayReadyResolver.current?.();
      overlayReadyResolver.current = resolve;
    });
    setTransitionTarget({ path: nextPath, room: targetRoom });
    return Promise.all([preloadDestinationStudio(), sceneReadyPromise]).then(() => {});
  }, []);

  const navigate = useCallback<Navigate>(href => {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) {
      window.location.assign(url.href);
      return;
    }
    const nextPath = normalizePath(url.pathname);
    setTransitionTarget(null);
    overlayReadyResolver.current?.();
    overlayReadyResolver.current = null;
    if (nextPath === normalizePath(window.location.pathname) && url.search === window.location.search && url.hash === window.location.hash) return;
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setPathname(nextPath);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const nextPath = normalizePath(window.location.pathname);
      setTransitionTarget(null);
      overlayReadyResolver.current?.();
      overlayReadyResolver.current = null;
      setPathname(currentPath => STUDIO_ROUTES[currentPath] && STUDIO_ROUTES[nextPath] ? currentPath : nextPath);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const initialStudioRoom = STUDIO_ROUTES[pathname];
  const activeStudioRoom = transitionTarget?.room ?? initialStudioRoom;
  const isStudioRoomPage = Boolean(initialStudioRoom);

  return (
    <>
      {activeStudioRoom && (
        <Suspense fallback={isStudioRoomPage ? <div className="lens-blackout lens-arrival" aria-hidden="true" /> : null}>
          <DigitalMarketingPage
            key="studio-room"
            initialRoom={activeStudioRoom}
            navigate={navigate}
            suppressArrivalVeil={Boolean(transitionTarget)}
            onSceneReady={handleOverlaySceneReady}
          />
        </Suspense>
      )}
      {!isStudioRoomPage && (
        <StudioApp
          pathname={pathname}
          navigate={navigate}
          transitioning={Boolean(transitionTarget)}
          onPrepareRouteTransition={startOverlayTransition}
        />
      )}
    </>
  );
}


