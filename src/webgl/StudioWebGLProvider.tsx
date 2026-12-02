import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import type { StudioWebGLController } from './types';

interface StudioWebGLContextValue {
  ensureHost(): Promise<StudioWebGLController>;
  getHost(): StudioWebGLController | null;
}

const StudioWebGLContext = createContext<StudioWebGLContextValue | null>(null);

let singletonHost: StudioWebGLController | null = null;
let hostCreationError: unknown;
let singletonPromise: Promise<StudioWebGLController> | null = null;
let parkElement: HTMLDivElement | null = null;
let pendingDisposeTimer: number | undefined;
let providerMountCount = 0;

function cancelScheduledDispose() {
  if (pendingDisposeTimer !== undefined) {
    window.clearTimeout(pendingDisposeTimer);
    pendingDisposeTimer = undefined;
  }
}

function getOrCreateParkElement(): HTMLDivElement {
  if (!parkElement) {
    parkElement = document.createElement('div');
    parkElement.className = 'studio-webgl-stage';
    parkElement.dataset.parked = 'true';
    parkElement.setAttribute('aria-hidden', 'true');
  }
  return parkElement;
}

export function StudioWebGLProvider({ children }: { children: ReactNode }) {
  const slotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    providerMountCount += 1;
    cancelScheduledDispose();

    const park = getOrCreateParkElement();
    const slot = slotRef.current;
    if (slot && park.parentElement !== slot) {
      slot.appendChild(park);
    }

    return () => {
      providerMountCount = Math.max(0, providerMountCount - 1);
      // Defer disposal briefly so React StrictMode remounts keep the exact same
      // WebGLRenderer and canvas without creating duplicate contexts.
      if (providerMountCount === 0) {
        cancelScheduledDispose();
        pendingDisposeTimer = window.setTimeout(() => {
          pendingDisposeTimer = undefined;
          if (providerMountCount > 0) return;
          singletonPromise = null;
          hostCreationError = undefined;
          if (singletonHost) {
            singletonHost.dispose();
            singletonHost = null;
          }
          parkElement?.remove();
          parkElement = null;
        }, 0);
      }
    };
  }, []);

  const ensureHost = useCallback((): Promise<StudioWebGLController> => {
    cancelScheduledDispose();
    if (singletonHost) return Promise.resolve(singletonHost);
    if (hostCreationError) return Promise.reject(hostCreationError);
    if (singletonPromise) return singletonPromise;

    const park = getOrCreateParkElement();
    if (slotRef.current && park.parentElement !== slotRef.current) {
      slotRef.current.appendChild(park);
    }

    singletonPromise = import('./StudioWebGLHost')
      .then(({ createStudioWebGLHost }) => {
        if (!singletonHost) {
          try {
            singletonHost = createStudioWebGLHost(park);
          } catch (error) {
            hostCreationError = error;
            throw error;
          }
        }
        return singletonHost;
      })
      .catch(error => {
        singletonPromise = null;
        throw error;
      });

    return singletonPromise;
  }, []);

  const getHost = useCallback(() => singletonHost, []);

  const value = useMemo<StudioWebGLContextValue>(
    () => ({ ensureHost, getHost }),
    [ensureHost, getHost],
  );

  return (
    <StudioWebGLContext.Provider value={value}>
      {children}
      <div
        ref={slotRef}
        className="studio-webgl-root"
        data-studio-webgl-root=""
        aria-hidden="true"
      />
    </StudioWebGLContext.Provider>
  );
}

export function useStudioWebGL(): StudioWebGLContextValue {
  const ctx = useContext(StudioWebGLContext);
  if (!ctx) {
    throw new Error('useStudioWebGL must be used inside StudioWebGLProvider.');
  }
  return ctx;
}
