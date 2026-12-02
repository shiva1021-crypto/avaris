export const HOME_LENS_MODEL_URL = '/assets/models/MYBI_Cinema_Lens_Solid_Black_Optimized.meshopt.glb';

export type PreviewId =
  | 'business-marketing'
  | 'shop-brand-films'
  | 'weddings-events'
  | 'our-work'
  | 'about';

export type HomeLensLoadStage = 'fetching' | 'parsing' | 'compiling' | 'ready' | 'error';

export interface HomeLensProgressState {
  progress: number;
  stage: HomeLensLoadStage;
  fromCache: boolean;
}

export interface PreloadedHomeLensAssets {
  modelBuffer: ArrayBuffer;
  fromCache: boolean;
}

const CACHE_NAME = 'mybi-home-lens-assets-v5';

const ASSET_ESTIMATED_BYTES: Record<string, number> = {
  [HOME_LENS_MODEL_URL]: 4_306_000,
};

const memoryBufferCache = new Map<string, ArrayBuffer>();
const listeners = new Set<(state: HomeLensProgressState) => void>();

let currentProgressState: HomeLensProgressState = {
  progress: 0,
  stage: 'fetching',
  fromCache: false,
};

let inFlightPreload: Promise<PreloadedHomeLensAssets> | null = null;

function emitProgress(next: Partial<HomeLensProgressState>) {
  currentProgressState = {
    ...currentProgressState,
    ...next,
    progress: Math.max(
      currentProgressState.stage === 'error' ? 0 : currentProgressState.progress,
      Math.min(1, next.progress ?? currentProgressState.progress),
    ),
  };
  listeners.forEach(listener => listener(currentProgressState));
}

export function getHomeLensProgress(): HomeLensProgressState {
  return currentProgressState;
}

export function subscribeHomeLensProgress(listener: (state: HomeLensProgressState) => void) {
  listeners.add(listener);
  listener(currentProgressState);
  return () => {
    listeners.delete(listener);
  };
}

export function reportHomeLensStage(stage: HomeLensLoadStage, progress?: number) {
  emitProgress({
    stage,
    ...(progress !== undefined ? { progress } : {}),
  });
}

async function isCachedResponseFresh(url: string, cached: Response): Promise<boolean> {
  const cachedEtag = cached.headers.get('etag');
  const cachedLength = cached.headers.get('content-length');
  const cachedModified = cached.headers.get('last-modified');

  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 350);
    const head = await fetch(url, {
      method: 'HEAD',
      cache: 'no-cache',
      credentials: 'same-origin',
      signal: controller.signal,
    });
    window.clearTimeout(timeout);

    if (!head.ok) return true;

    const headEtag = head.headers.get('etag');
    const headLength = head.headers.get('content-length');
    const headModified = head.headers.get('last-modified');

    if (cachedEtag && headEtag) return cachedEtag === headEtag;
    if (cachedLength && headLength && cachedLength !== headLength) return false;
    if (cachedModified && headModified && cachedModified !== headModified) return false;
    return true;
  } catch {
    return true;
  }
}

async function tryReadFromCacheStorage(url: string): Promise<ArrayBuffer | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(url);
    if (!cached) return null;
    if (!(await isCachedResponseFresh(url, cached))) return null;
    return await cached.arrayBuffer();
  } catch {
    return null;
  }
}

async function tryWriteToCacheStorage(url: string, buffer: ArrayBuffer, sourceHeaders: Headers) {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const headers = new Headers();
    const copyKeys = ['content-type', 'etag', 'last-modified'];
    copyKeys.forEach(key => {
      const value = sourceHeaders.get(key);
      if (value) headers.set(key, value);
    });
    headers.set('content-length', String(buffer.byteLength));
    await cache.put(url, new Response(buffer, { status: 200, headers }));
  } catch {
    // Ignore CacheStorage quota or private-mode restrictions.
  }
}

function concatChunks(chunks: Uint8Array[], totalBytes: number): ArrayBuffer {
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result.buffer;
}

async function fetchBinaryWithProgress(
  url: string,
  estimatedBytes: number,
  onProgress: (loaded: number, total: number) => void,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  const fromMemory = memoryBufferCache.get(url);
  if (fromMemory) {
    onProgress(fromMemory.byteLength, fromMemory.byteLength);
    return { buffer: fromMemory, fromCache: true };
  }

  const fromStorage = await tryReadFromCacheStorage(url);
  if (fromStorage) {
    memoryBufferCache.set(url, fromStorage);
    onProgress(fromStorage.byteLength, fromStorage.byteLength);
    return { buffer: fromStorage, fromCache: true };
  }

  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error(`Failed to fetch asset ${url}: ${response.status}`);
  }

  const headerLength = Number(response.headers.get('content-length'));
  const expectedTotal = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : estimatedBytes;

  let buffer: ArrayBuffer;
  if (!response.body) {
    buffer = await response.arrayBuffer();
    onProgress(buffer.byteLength, buffer.byteLength);
  } else {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      received += value.byteLength;
      onProgress(received, Math.max(expectedTotal, received));
    }

    buffer = concatChunks(chunks, received);
    onProgress(received, received);
  }

  memoryBufferCache.set(url, buffer);
  void tryWriteToCacheStorage(url, buffer, response.headers);

  return { buffer, fromCache: false };
}

export function preloadHomeLensAssets(): Promise<PreloadedHomeLensAssets> {
  if (inFlightPreload) return inFlightPreload;

  emitProgress({ stage: 'fetching', progress: 0.03 });
  inFlightPreload = fetchBinaryWithProgress(
    HOME_LENS_MODEL_URL,
    ASSET_ESTIMATED_BYTES[HOME_LENS_MODEL_URL],
    (loaded, total) => emitProgress({ progress: Math.max(0.03, loaded / total * 0.8) }),
  ).then(result => {
    emitProgress({ progress: 0.8, fromCache: result.fromCache });
    return { modelBuffer: result.buffer, fromCache: result.fromCache };
  }).catch(error => {
    inFlightPreload = null;
    emitProgress({ stage: 'error' });
    throw error;
  });
  return inFlightPreload;
}
