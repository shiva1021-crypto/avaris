import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import gsap from 'gsap';
import StudioIntro, { shouldPlayIntro } from './StudioIntro';
import HomeLensDial from './HomeLensDial';
import StudioAtmosphere from './StudioAtmosphere';
import { pages } from './pages';
import type { StudioRoomId } from './digitalScene/config';
import { StudioWebGLProvider, useStudioWebGL } from './webgl/StudioWebGLProvider';

type DigitalMarketingPageProps = {
  initialRoom?: StudioRoomId;
  navigate: (href: string) => void;
  suppressArrivalVeil?: boolean;
  onRoomChange?: (room: StudioRoomId) => void;
};

let CachedDigitalMarketingPage: ComponentType<DigitalMarketingPageProps> | null = null;
const DigitalMarketingPage = lazy(() =>
  import('./DigitalMarketingPage').then(module => {
    CachedDigitalMarketingPage = module.default;
    return module;
  }),
);
let destinationStudioPreload: Promise<void> | null = null;

const TransitionLabPanel = import.meta.env.DEV
  ? lazy(() => import('./dev/TransitionLabPanel'))
  : null;

function preloadDestinationStudio(): Promise<void> {
  if (!destinationStudioPreload) {
    destinationStudioPreload = import('./DigitalMarketingPage')
      .then(async module => {
        CachedDigitalMarketingPage = module.default;
        await module.preloadDigitalScene();
      })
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
  spaNavigated = false,
  onPrepareRouteTransition,
  active = true,
  returnFromRoom = null,
  onReturnComplete,
  onReturnPrepared,
}: {
  pathname: string;
  navigate: Navigate;
  spaNavigated?: boolean;
  onPrepareRouteTransition?: (path: string) => Promise<void>;
  active?: boolean;
  returnFromRoom?: StudioRoomId | null;
  onReturnComplete?: () => void;
  onReturnPrepared?: () => void;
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
  const [intro, setIntro] = useState(() => !isServicesPage && shouldPlayIntro(spaNavigated));
  const [deferLensReveal] = useState(() => !isServicesPage && shouldPlayIntro(spaNavigated));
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

  return <><main
    inert={playingIntro || !active}
    aria-hidden={!active}
    style={active ? undefined : { visibility: 'hidden', pointerEvents: 'none' }}
    ref={shell}
    id={isServicesPage ? 'services' : 'home'}
    className={isServicesPage ? 'services-page' : `homepage ${loaded ? 'is-ready' : ''} ${mobile ? 'is-static-mobile' : ''}`}
  >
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
        onTransitionStart={startLensTransition}
        deferReveal={deferLensReveal}
        revealed={!playingIntro || introRevealing}
        active={active}
        returnFromRoom={returnFromRoom}
        onReturnComplete={onReturnComplete}
        onReturnPrepared={onReturnPrepared}
      />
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

function AppRouter() {
  const { ensureHost, getHost } = useStudioWebGL();
  const [pathname, setPathname] = useState(() => normalizePath(window.location.pathname));
  const [spaNavigated, setSpaNavigated] = useState(false);
  const [homeMounted, setHomeMounted] = useState(() => !STUDIO_ROUTES[normalizePath(window.location.pathname)]);
  const [returnFromRoom, setReturnFromRoom] = useState<StudioRoomId | null>(null);
  const pendingReturn = useRef<(() => void) | null>(null);
  const liveRoom = useRef<StudioRoomId | null>(STUDIO_ROUTES[pathname] ?? null);
  const routeRef = useRef(pathname);
  routeRef.current = pathname;
  const onRoomChange = useCallback((room: StudioRoomId) => { liveRoom.current = room; }, []);
  const onReturnComplete = useCallback(() => setReturnFromRoom(null), []);
  const onReturnPrepared = useCallback(() => {
    const finish = pendingReturn.current;
    if (!finish) return;
    pendingReturn.current = null;
    finish();
  }, []);
  const requestReturn = useCallback((room: StudioRoomId, updateHistory?: () => void) => {
    if (pendingReturn.current) return;
    pendingReturn.current = () => {
      getHost()?.beginHandover('home');
      updateHistory?.();
      setPathname('/');
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    setSpaNavigated(true);
    setHomeMounted(true);
    setReturnFromRoom(room);
  }, [getHost]);
  const [transitionLabActive] = useState(() => (
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get('transitionLab') === '1'
  ));

  const prepareRouteTransition = useCallback(() => (
    Promise.all([ensureHost(), preloadDestinationStudio()]).then(() => {})
  ), [ensureHost]);

  const navigate = useCallback<Navigate>(href => {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) {
      window.location.assign(url.href);
      return;
    }
    const nextPath = normalizePath(url.pathname);
    const searchParams = new URLSearchParams(url.search);
    const currentSearchParams = new URLSearchParams(window.location.search);
    if (
      currentSearchParams.get('transitionPreview') === 'steven' &&
      !searchParams.has('transitionPreview')
    ) {
      searchParams.set('transitionPreview', 'steven');
    }
    if (transitionLabActive && !url.search && !searchParams.has('transitionLab')) {
      searchParams.set('transitionLab', '1');
    }
    const searchQuery = searchParams.toString();
    const search = searchQuery ? `?${searchQuery}` : '';
    if (nextPath === normalizePath(window.location.pathname) && search === window.location.search && url.hash === window.location.hash) return;
    const currentRoom = STUDIO_ROUTES[normalizePath(window.location.pathname)];
    if (nextPath === '/' && currentRoom) {
      requestReturn(currentRoom, () => window.history.pushState({}, '', '/' + search + url.hash));
      return;
    }
    pendingReturn.current = null;
    setReturnFromRoom(null);
    if (nextPath === '/') setHomeMounted(true);
    window.history.pushState({}, '', `${url.pathname}${search}${url.hash}`);
    if (STUDIO_ROUTES[nextPath] && CachedDigitalMarketingPage) {
      // Synchronous flush commits destination UI on the exact handover frame (zero 1-frame DOM lag).
      flushSync(() => {
        setSpaNavigated(true);
        setPathname(nextPath);
      });
    } else {
      setSpaNavigated(true);
      setPathname(nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [requestReturn, transitionLabActive]);

  useEffect(() => {
    const onPopState = () => {
      const nextPath = normalizePath(window.location.pathname);
      if (nextPath === '/' && STUDIO_ROUTES[routeRef.current]) {
        requestReturn(liveRoom.current ?? STUDIO_ROUTES[routeRef.current]);
        return;
      }
      pendingReturn.current = null;
      setReturnFromRoom(null);
      if (nextPath === '/') setHomeMounted(true);
      setSpaNavigated(true);
      setPathname(currentPath => STUDIO_ROUTES[currentPath] && STUDIO_ROUTES[nextPath] ? currentPath : nextPath);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [requestReturn]);

  const initialStudioRoom = STUDIO_ROUTES[pathname];
  const labOverlay =
    import.meta.env.DEV && transitionLabActive && TransitionLabPanel ? (
      <Suspense fallback={null}>
        <TransitionLabPanel pathname={pathname} navigate={navigate} />
      </Suspense>
    ) : null;

  let studioPage: ReactNode = null;
  if (initialStudioRoom) {
    if (CachedDigitalMarketingPage) {
      const SyncDigitalMarketingPage = CachedDigitalMarketingPage;
      studioPage = (
          <SyncDigitalMarketingPage
            key="studio-room"
            initialRoom={initialStudioRoom}
            navigate={navigate}
            suppressArrivalVeil={spaNavigated}
            onRoomChange={onRoomChange}
          />
      );
    } else {
      studioPage = (
        <Suspense fallback={spaNavigated ? null : <div className="lens-blackout lens-arrival" aria-hidden="true" />}>
          <DigitalMarketingPage
            key="studio-room"
            initialRoom={initialStudioRoom}
            navigate={navigate}
            suppressArrivalVeil={spaNavigated}
            onRoomChange={onRoomChange}
          />
        </Suspense>
      );
    }
  }

  return (
    <>
      {homeMounted && (pathname === '/' || Boolean(initialStudioRoom)) && (
        <StudioApp
          key="persistent-home"
          pathname="/"
          navigate={navigate}
          spaNavigated={spaNavigated}
          onPrepareRouteTransition={prepareRouteTransition}
          active={!initialStudioRoom}
          returnFromRoom={returnFromRoom}
          onReturnComplete={onReturnComplete}
          onReturnPrepared={onReturnPrepared}
        />
      )}
      {!initialStudioRoom && pathname !== '/' && (
        <StudioApp
          pathname={pathname}
          navigate={navigate}
          spaNavigated={spaNavigated}
          onPrepareRouteTransition={prepareRouteTransition}
        />
      )}
      {studioPage}
      {labOverlay}
    </>
  );
}

export default function App() {
  return (
    <StudioWebGLProvider>
      <AppRouter />
    </StudioWebGLProvider>
  );
}


