import { loadCachedBinary, preloadCachedBinary } from '../digitalScene/assetCache';
import { digitalSceneConfig } from '../digitalScene/config';

export const HOME_LENS_MODEL_URL = '/assets/models/MYBI_Cinema_Lens_Solid_Black_Final.glb';

export const HOME_LENS_PREVIEW_SOURCES = {
  'business-marketing': '/assets/digital-marketing/reference/digital-marketing-final-visual-v1.png',
  'shop-brand-films': '/assets/digital-marketing/brand-films/screen-coastal-drive.webp',
  'weddings-events': '/assets/digital-marketing/work/wedding-film.webp',
  'our-work': '/assets/digital-marketing/work/product-film.webp',
} as const;

export type PreviewId = keyof typeof HOME_LENS_PREVIEW_SOURCES;
export type HomeLensLoadStage = 'fetching' | 'parsing' | 'compiling' | 'ready' | 'error';

export interface HomeLensProgressState {
  progress: number;
  stage: HomeLensLoadStage;
  fromCache: boolean;
}

export interface PreloadedHomeLensAssets {
  modelBuffer: ArrayBuffer;
  previewBlobs: Record<PreviewId, Blob>;
  fromCache: boolean;
}

const CACHE_NAME = 'mybi-home-lens-assets-v3';

// Option A Stage 1 assets: homepage lens + lightweight core destination rooms.
const STAGE1_STUDIO_URLS: ReadonlyArray<{ url: string; estimatedBytes: number }> = [
  { url: digitalSceneConfig.character.url, estimatedBytes: 3_720_000 },
  { url: digitalSceneConfig.globe.mask, estimatedBytes: 8_300 },
  { url: digitalSceneConfig.weddingsEvents.modelUrl, estimatedBytes: 4_350_000 },
  { url: digitalSceneConfig.aboutChair.modelUrl, estimatedBytes: 2_240_000 },
];

// Option A Stage 2 background warm-up (heavy Brand Films models, non-blocking).
const STAGE2_BACKGROUND_URLS: ReadonlyArray<string> = [
  digitalSceneConfig.brandFilms.headphonesUrl,
  digitalSceneConfig.brandFilms.studioLightUrl,
  digitalSceneConfig.brandFilms.screens.left,
  digitalSceneConfig.brandFilms.screens.upperRight,
  digitalSceneConfig.brandFilms.screens.lowerRight,
];

const ASSET_ESTIMATED_BYTES: Record<string, number> = {
  [HOME_LENS_MODEL_URL]: 18_395_960,
  [HOME_LENS_PREVIEW_SOURCES['business-marketing']]: 1_941_000,
  [HOME_LENS_PREVIEW_SOURCES['shop-brand-films']]: 113_000,
  [HOME_LENS_PREVIEW_SOURCES['weddings-events']]: 58_000,
  [HOME_LENS_PREVIEW_SOURCES['our-work']]: 112_000,
};

const PREVIEW_MIME_TYPES: Record<PreviewId, string> = {
  'business-marketing': 'image/png',
  'shop-brand-films': 'image/webp',
  'weddings-events': 'image/webp',
  'our-work': 'image/webp',
};

const memoryBufferCache = new Map<string, ArrayBuffer>();
const listeners = new Set<(state: HomeLensProgressState) => void>();

let currentProgressState: HomeLensProgressState = {
  progress: 0,
  stage: 'fetching',
  fromCache: false,
};

let inFlightPreload: Promise<PreloadedHomeLensAssets> | null = null;
let backgroundWarmStarted = false;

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

export function warmBackgroundStudioAssets() {
  if (backgroundWarmStarted) return;
  backgroundWarmStarted = true;
  // Defer heavy destination warm-up until the homepage hero animation stabilizes.
  window.setTimeout(() => {
    STAGE2_BACKGROUND_URLS.forEach(url => preloadCachedBinary(url));
  }, 4500);
}

export function preloadHomeLensAssets(): Promise<PreloadedHomeLensAssets> {
  if (inFlightPreload) return inFlightPreload;

  const previewEntries = Object.entries(HOME_LENS_PREVIEW_SOURCES) as Array<[PreviewId, string]>;
  const homeUrls = [HOME_LENS_MODEL_URL, ...previewEntries.map(([, url]) => url)];
  const perFileProgress = new Map<string, { loaded: number; total: number }>([
    ...homeUrls.map(url => [url, { loaded: 0, total: ASSET_ESTIMATED_BYTES[url] ?? 100_000 }] as const),
    ...STAGE1_STUDIO_URLS.map(item => [item.url, { loaded: 0, total: item.estimatedBytes }] as const),
  ]);

  const updateAggregateProgress = (anyFromCache: boolean) => {
    let loadedSum = 0;
    let totalSum = 0;
    perFileProgress.forEach(entry => {
      loadedSum += entry.loaded;
      totalSum += entry.total;
    });
    const ratio = totalSum > 0 ? loadedSum / totalSum : 0;
    emitProgress({
      stage: 'fetching',
      progress: Math.max(0.03, ratio * 0.8),
      fromCache: anyFromCache,
    });
  };

  emitProgress({ stage: 'fetching', progress: 0.03 });

  inFlightPreload = (async () => {
    try {
      let cachedHits = 0;
      const totalFiles = homeUrls.length + STAGE1_STUDIO_URLS.length;

      const homePromise = Promise.all(
        homeUrls.map(async url => {
          const estimated = ASSET_ESTIMATED_BYTES[url] ?? 100_000;
          const result = await fetchBinaryWithProgress(url, estimated, (loaded, total) => {
            perFileProgress.set(url, { loaded, total });
            updateAggregateProgress(cachedHits > 0);
          });
          if (result.fromCache) {
            cachedHits += 1;
            updateAggregateProgress(true);
          }
          return [url, result] as const;
        }),
      );

      // Option A: Preload core lightweight destination GLBs/masks during intro,
      // never failing homepage boot if an optional room asset hiccups.
      const studioStage1Promise = Promise.all(
        STAGE1_STUDIO_URLS.map(async ({ url, estimatedBytes }) => {
          try {
            let hitFromCache = false;
            await loadCachedBinary(url, (loaded, total, fromCache) => {
              hitFromCache = fromCache;
              perFileProgress.set(url, { loaded, total: Math.max(total, estimatedBytes) });
              updateAggregateProgress(cachedHits > 0 || fromCache);
            });
            if (hitFromCache) {
              cachedHits += 1;
              updateAggregateProgress(true);
            }
          } catch {
            perFileProgress.set(url, { loaded: estimatedBytes, total: estimatedBytes });
            updateAggregateProgress(cachedHits > 0);
          }
        }),
      );

      const [homeResults] = await Promise.all([homePromise, studioStage1Promise]);
      const resultMap = new Map(homeResults);
      const modelResult = resultMap.get(HOME_LENS_MODEL_URL)!;

      const previewBlobs = Object.fromEntries(
        previewEntries.map(([id, url]) => {
          const entry = resultMap.get(url)!;
          return [id, new Blob([entry.buffer], { type: PREVIEW_MIME_TYPES[id] })];
        }),
      ) as Record<PreviewId, Blob>;

      return {
        modelBuffer: modelResult.buffer,
        previewBlobs,
        fromCache: cachedHits === totalFiles,
      };
    } catch (error) {
      inFlightPreload = null;
      emitProgress({ stage: 'error' });
      throw error;
    }
  })();

  return inFlightPreload;
}

export async function decodeBlobToImage(blob: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  const image = new Image();
  image.decoding = 'async';
  image.src = objectUrl;
  try {
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
