export const homeLensConfig = {
  activeSegmentId: 'business-marketing',
  composition: {
    desktopX: 0,
    mobileX: 0,
    desktopY: 1.72,
    mobileY: 1.56,
    y: 1.72,
    z: -1.8,
    desktopScale: 2.38,
    mobileScale: 2.02,
  },
  dial: {
    outerRadius: 3.08,
    segmentOuterRadius: 2.82,
    segmentInnerRadius: 1.72,
    segmentDepth: 0.2,
    segmentGap: 0.055,
    innerLensRadius: 1.54,
  },
  camera: {
    desktopFov: 42,
    mobileFov: 52,
    near: 0.05,
    far: 70,
  },
} as const;

export const homeLensSegments = [
  { id: 'business-marketing', label: 'Business Marketing', path: '/services/', quarter: 1 },
  { id: 'shop-brand-films', label: 'Shop & Brand Films', path: '/brand-films/', quarter: 0 },
  { id: 'weddings-events', label: 'Weddings & Events', path: '/weddings-events/', quarter: 3 },
  { id: 'our-work', label: 'Our Work', path: '/work/', quarter: 2 },
] as const;

