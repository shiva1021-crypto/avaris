import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cloneOpticalConfig,
  OPTICAL_PARAMETER_RANGES,
  OPTICAL_PRESETS,
  sanitizeOpticalConfig,
  type AnamorphicWarpConfig,
  type DistortionScope,
  type GravitationalWaveConfig,
  type LiquidGlassConfig,
  type OpticalEasingName,
  type OpticalPresetId,
  type OpticalQualityMode,
  type OpticalTransitionConfig,
  type PrismaticDispersionConfig,
  type StevenReferenceConfig,
  type SpatialCompressionConfig,
} from '../transitions/opticalConfig';
import type { TransitionLabDiagnostics } from '../transitions/types';
import './transitionLab.css';

const DESTINATIONS = [
  { label: 'Business Marketing', path: '/services/' },
  { label: 'Shop & Brand Films', path: '/brand-films/' },
  { label: 'Weddings & Events', path: '/weddings-events/' },
  { label: 'Our Work', path: '/work/' },
] as const;

const PRESET_LIST: Array<{ id: OpticalPresetId; label: string }> = [
  { id: 'clean-baseline', label: 'Clean Baseline' },
  { id: 'liquid-glass', label: 'Liquid Glass' },
  { id: 'spatial-warp', label: 'Spatial Warp' },
  { id: 'optical-fusion', label: 'Optical Fusion' },
  { id: 'gravity-wave', label: 'Gravity Wave' },
  { id: 'prismatic-optics', label: 'Prismatic Optics' },
  { id: 'anamorphic-cinema', label: 'Anamorphic Cinema' },
  { id: 'liquid-singularity', label: 'Liquid Singularity' },
  { id: 'full-frame-optical-warp', label: 'Full-Frame Warp' },
  { id: 'mybi-liquid-singularity', label: 'MYBI Liquid Singularity' },
  { id: 'mybi-spatial-collapse', label: 'MYBI Spatial Collapse' },
  { id: 'mybi-cinematic-optics', label: 'MYBI Cinematic Optics' },
  { id: 'steven-reference', label: 'Steven Reference' },
];

const EASING_OPTIONS: OpticalEasingName[] = [
  'linear',
  'smoothstep',
  'easeInCubic',
  'easeOutCubic',
  'easeInOutCubic',
  'easeOutQuart',
];

const QUALITY_OPTIONS: OpticalQualityMode[] = ['auto', 'high', 'medium', 'bypass'];

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (val: number) => void;
}

function LabSlider({ label, value, min, max, step, suffix = '', onChange }: SliderProps) {
  return (
    <label className="transition-lab-row">
      <div className="transition-lab-row-top">
        <span>{label}</span>
        <span className="transition-lab-row-val">
          {value.toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 2)}
          {suffix}
        </span>
      </div>
      <input
        className="transition-lab-range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}

interface TimingFields {
  startProgress: number;
  peakProgress: number;
  endProgress: number;
  attackEasing: OpticalEasingName;
  decayEasing: OpticalEasingName;
}

function TimingControls({
  timing,
  ranges,
  onChange,
}: {
  timing: TimingFields;
  ranges: {
    startProgress: { min: number; max: number; step: number };
    peakProgress: { min: number; max: number; step: number };
    endProgress: { min: number; max: number; step: number };
  };
  onChange: (patch: Partial<TimingFields>) => void;
}) {
  return (
    <>
      <LabSlider
        label="Start Progress"
        value={timing.startProgress}
        {...ranges.startProgress}
        onChange={v => onChange({ startProgress: v })}
      />
      <LabSlider
        label="Peak Progress"
        value={timing.peakProgress}
        {...ranges.peakProgress}
        onChange={v => onChange({ peakProgress: v })}
      />
      <LabSlider
        label="End Progress"
        value={timing.endProgress}
        {...ranges.endProgress}
        onChange={v => onChange({ endProgress: v })}
      />
      <div className="transition-lab-inline">
        <span>Attack</span>
        <select
          className="transition-lab-select"
          value={timing.attackEasing}
          onChange={e => onChange({ attackEasing: e.target.value as OpticalEasingName })}
        >
          {EASING_OPTIONS.map(eq => (
            <option key={eq} value={eq}>{eq}</option>
          ))}
        </select>
        <span>Decay</span>
        <select
          className="transition-lab-select"
          value={timing.decayEasing}
          onChange={e => onChange({ decayEasing: e.target.value as OpticalEasingName })}
        >
          {EASING_OPTIONS.map(eq => (
            <option key={eq} value={eq}>{eq}</option>
          ))}
        </select>
      </div>
    </>
  );
}

export default function TransitionLabPanel({
  pathname,
  navigate,
}: {
  pathname: string;
  navigate: (href: string) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [targetPath, setTargetPath] = useState<string>('/services/');
  const [config, setConfig] = useState<OpticalTransitionConfig>(() =>
    cloneOpticalConfig(window.__MYBI_DEV__?.getOpticalConfig?.() ?? OPTICAL_PRESETS['clean-baseline']),
  );
  const [duration, setDuration] = useState<number>(1.65);
  const [speed, setSpeed] = useState<number>(1.0);
  const [diag, setDiag] = useState<TransitionLabDiagnostics | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [frameMs, setFrameMs] = useState<number>(0);
  const [scrubSlider, setScrubSlider] = useState<number>(0);
  const [openTiming, setOpenTiming] = useState<Record<string, boolean>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [notice, setNotice] = useState<string>('');

  const pendingActionRef = useRef<{
    type: 'play' | 'scrub';
    path: string;
    scrub?: number;
  } | null>(null);

  const toggleTiming = (key: string) =>
    setOpenTiming(prev => ({ ...prev, [key]: !prev[key] }));

  const pushConfig = useCallback((next: OpticalTransitionConfig) => {
    setConfig(next);
    window.__MYBI_DEV__?.setOpticalConfig?.(next);
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice(curr => (curr === msg ? '' : curr));
    }, 2200);
  }, []);

  useEffect(() => {
    let raf = 0;
    let lastNow = performance.now();
    let accumFrames = 0;
    let accumMs = 0;
    let lastStatUpdate = lastNow;

    const tick = (now: number) => {
      const dt = now - lastNow;
      lastNow = now;
      accumFrames += 1;
      accumMs += dt;

      const dev = window.__MYBI_DEV__;
      const nextDiag = dev?.getLabDiagnostics?.() ?? null;
      const pending = pendingActionRef.current;

      if (pending && pathname === '/') {
        const canvas = document.querySelector('canvas');
        if (canvas?.dataset.activeScene === 'home' && dev?.startLabTransition) {
          pendingActionRef.current = null;
          dev.setTransitionDuration?.(duration);
          dev.setTransitionPlaybackSpeed?.(speed);
          if (pending.type === 'play') {
            dev.setTransitionPaused?.(false);
            dev.scrubTransition?.(null);
            dev.startLabTransition(pending.path, false);
          } else {
            dev.startLabTransition(pending.path, true);
            if (typeof pending.scrub === 'number') {
              window.setTimeout(() => dev.scrubTransition?.(pending.scrub!), 90);
            }
          }
        }
      }

      if (now - lastStatUpdate >= 120) {
        if (accumMs > 0) {
          setFps(Math.round((accumFrames * 1000) / accumMs));
          setFrameMs(Number((accumMs / accumFrames).toFixed(1)));
        }
        accumFrames = 0;
        accumMs = 0;
        lastStatUpdate = now;
        setDiag(nextDiag);
        const remoteCfg = dev?.getOpticalConfig?.();
        if (remoteCfg) {
          setConfig(curr => (curr.presetId !== remoteCfg.presetId || curr.scope !== remoteCfg.scope ? cloneOpticalConfig(remoteCfg) : curr));
        }
        if (nextDiag && nextDiag.state !== 'IDLE') {
          setScrubSlider(nextDiag.progress);
        } else if (nextDiag?.state === 'IDLE') {
          setScrubSlider(0);
        }
      }

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [duration, pathname, speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setHidden(v => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSelectPreset = (presetId: OpticalPresetId) => {
    const cloned = cloneOpticalConfig(OPTICAL_PRESETS[presetId]);
    pushConfig(cloned);
    if (presetId === 'steven-reference') {
      setDuration(2);
      window.__MYBI_DEV__?.setTransitionDuration?.(2);
      setTargetPath('/services/');
    }
    showNotice(`Preset: ${presetId}`);
  };

  const handlePlay = () => {
    const dev = window.__MYBI_DEV__;
    if (!dev) return;
    dev.setOpticalConfig?.(config);
    dev.setTransitionDuration?.(duration);
    dev.setTransitionPlaybackSpeed?.(speed);

    const state = diag?.state ?? 'IDLE';
    if (pathname === '/' && state === 'IDLE') {
      dev.setTransitionPaused?.(false);
      dev.scrubTransition?.(null);
      dev.startLabTransition?.(targetPath, false);
      return;
    }
    if (state === 'APPROACH' || state === 'SETTLING') {
      dev.setTransitionPaused?.(false);
      dev.scrubTransition?.(null);
      return;
    }
    dev.cancelTransition?.();
    pendingActionRef.current = { type: 'play', path: targetPath };
    navigate('/');
  };

  const handlePauseToggle = () => {
    const dev = window.__MYBI_DEV__;
    if (!dev) return;
    const isPaused = diag?.paused ?? false;
    dev.setTransitionPaused?.(!isPaused);
  };

  const handleReplay = () => {
    const dev = window.__MYBI_DEV__;
    if (!dev) return;
    dev.setOpticalConfig?.(config);
    dev.cancelTransition?.();
    pendingActionRef.current = { type: 'play', path: targetPath };
    if (pathname === '/') {
      const next = pendingActionRef.current;
      pendingActionRef.current = null;
      dev.setTransitionDuration?.(duration);
      dev.setTransitionPlaybackSpeed?.(speed);
      dev.setTransitionPaused?.(false);
      dev.scrubTransition?.(null);
      dev.startLabTransition?.(next.path, false);
    } else {
      navigate('/');
    }
  };

  const handleReset = () => {
    const dev = window.__MYBI_DEV__;
    pendingActionRef.current = null;
    dev?.cancelTransition?.();
    setScrubSlider(0);
    if (pathname !== '/') {
      navigate('/');
    }
    showNotice('Returned to home idle');
  };

  const handleScrub = (nextProgress: number) => {
    setScrubSlider(nextProgress);
    const dev = window.__MYBI_DEV__;
    if (!dev) return;
    dev.setOpticalConfig?.(config);
    const state = dev.getLabDiagnostics?.()?.state ?? 'IDLE';
    if (pathname === '/' && state === 'IDLE') {
      dev.startLabTransition?.(targetPath, true);
      window.setTimeout(() => dev.scrubTransition?.(nextProgress), 90);
      return;
    }
    if (pathname !== '/' && (nextProgress < 0.78 || state === 'DESTINATION')) {
      dev.cancelTransition?.();
      pendingActionRef.current = { type: 'scrub', path: targetPath, scrub: nextProgress };
      navigate('/');
      return;
    }
    dev.scrubTransition?.(nextProgress);
  };

  const updateGlass = (patch: Partial<LiquidGlassConfig>) =>
    pushConfig({ ...config, presetId: 'custom', liquidGlass: { ...config.liquidGlass, ...patch } });
  const updateWarp = (patch: Partial<SpatialCompressionConfig>) =>
    pushConfig({ ...config, presetId: 'custom', spatialCompression: { ...config.spatialCompression, ...patch } });
  const updateWave = (patch: Partial<GravitationalWaveConfig>) =>
    pushConfig({ ...config, presetId: 'custom', gravitationalWave: { ...config.gravitationalWave, ...patch } });
  const updateDispersion = (patch: Partial<PrismaticDispersionConfig>) =>
    pushConfig({ ...config, presetId: 'custom', prismaticDispersion: { ...config.prismaticDispersion, ...patch } });
  const updateAnamorphic = (patch: Partial<AnamorphicWarpConfig>) =>
    pushConfig({ ...config, presetId: 'custom', anamorphicWarp: { ...config.anamorphicWarp, ...patch } });
  const updateStevenReference = (patch: Partial<StevenReferenceConfig>) =>
    pushConfig({
      ...config,
      presetId: 'steven-reference',
      stevenReference: { ...config.stevenReference, ...patch },
    });

  const handleCopyJson = async () => {
    const text = JSON.stringify(config, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      showNotice('Copied settings JSON');
    } catch {
      setImportText(text);
      setImportOpen(true);
      showNotice('Clipboard blocked — opened JSON box');
    }
  };

  const handleApplyImport = () => {
    try {
      const parsed = JSON.parse(importText) as Partial<OpticalTransitionConfig>;
      pushConfig(sanitizeOpticalConfig(parsed));
      setImportOpen(false);
      showNotice('Imported settings JSON');
    } catch {
      showNotice('Invalid JSON payload');
    }
  };

  if (hidden) {
    return (
      <button type="button" className="transition-lab-show-btn" onClick={() => setHidden(false)}>
        Show Shader Lab (H)
      </button>
    );
  }

  const gpuMs = diag?.gpuFrameMs;
  const env = diag?.opticalEnvelope;

  return (
    <aside className="transition-lab-panel" aria-label="MYBI Steven Reference Transition Laboratory">
      <div className="transition-lab-header">
        <div className="transition-lab-title-group">
          <h2 className="transition-lab-title">Steven Reference Transition</h2>
          <span className="transition-lab-subtitle">
            {diag?.state ?? 'IDLE'} · {config.presetId} · {config.scope}
          </span>
        </div>
        <button type="button" className="transition-lab-btn" onClick={() => setHidden(true)} title="Hide panel (H)">
          Hide (H)
        </button>
      </div>

      <div className="transition-lab-body">
        <div className="transition-lab-stats">
          <div className="transition-lab-stat">
            <span className="transition-lab-stat-label">FPS</span>
            <span className="transition-lab-stat-val">{fps}</span>
          </div>
          <div className="transition-lab-stat">
            <span className="transition-lab-stat-label">GPU ms</span>
            <span className="transition-lab-stat-val">
              {gpuMs !== null && gpuMs !== undefined ? gpuMs.toFixed(2) : 'n/a'}
            </span>
          </div>
          <div className="transition-lab-stat">
            <span className="transition-lab-stat-label">Frame</span>
            <span className="transition-lab-stat-val">{frameMs} ms</span>
          </div>
          <div className="transition-lab-stat">
            <span className="transition-lab-stat-label">Quality</span>
            <span className="transition-lab-stat-val">
              {env?.effectiveQuality ?? 'bypass'} ({Math.round((diag?.adaptiveScale ?? 1) * 100)}%)
            </span>
          </div>
        </div>

        {/* Presets & Destination */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <span className="transition-lab-section-title">Presets & Target</span>
            <select
              className="transition-lab-select"
              value={targetPath}
              onChange={e => setTargetPath(e.target.value)}
              disabled={config.stevenReference.enabled}
              aria-label="Target destination"
            >
              {DESTINATIONS.map(d => (
                <option key={d.path} value={d.path}>{d.label}</option>
              ))}
            </select>
          </div>
          <div className="transition-lab-btn-row">
            {PRESET_LIST.map(p => (
              <button
                key={p.id}
                type="button"
                className={`transition-lab-btn ${config.presetId === p.id ? 'is-active' : ''}`}
                onClick={() => handleSelectPreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>

        {/* Transport & Timeline (0%..100% including exact arrival frame) */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <span className="transition-lab-section-title">Transport & Timeline</span>
            <span className="transition-lab-row-val">{(scrubSlider * 100).toFixed(1)}%</span>
          </div>
          <div className="transition-lab-btn-row">
            <button type="button" className="transition-lab-btn is-primary" onClick={handlePlay}>
              {diag?.paused ? 'Resume' : 'Play'}
            </button>
            <button
              type="button"
              className={`transition-lab-btn ${diag?.paused ? 'is-active' : ''}`}
              onClick={handlePauseToggle}
            >
              {diag?.paused ? 'Paused' : 'Pause'}
            </button>
            <button type="button" className="transition-lab-btn" onClick={handleReplay}>
              Replay
            </button>
            <button type="button" className="transition-lab-btn" onClick={handleReset}>
              Reset
            </button>
            <button
              type="button"
              className={`transition-lab-btn ${speed < 0.9 ? 'is-active' : ''}`}
              onClick={() => {
                const next = speed < 0.9 ? 1.0 : 0.35;
                setSpeed(next);
                window.__MYBI_DEV__?.setTransitionPlaybackSpeed?.(next);
              }}
            >
              Slow-Mo {speed < 0.9 ? 'ON' : 'OFF'}
            </button>
          </div>
          <LabSlider
            label="Scrub Progress (0% - 100% Arrival)"
            value={scrubSlider * 100}
            min={0}
            max={100}
            step={0.5}
            suffix="%"
            onChange={v => handleScrub(v / 100)}
          />
          <LabSlider
            label="Playback Speed"
            value={speed}
            min={0.15}
            max={1.5}
            step={0.05}
            suffix="x"
            onChange={v => {
              setSpeed(v);
              window.__MYBI_DEV__?.setTransitionPlaybackSpeed?.(v);
            }}
          />
          <LabSlider
            label="Transition Duration"
            value={duration}
            min={0.5}
            max={4.0}
            step={0.05}
            suffix="s"
            onChange={v => {
              setDuration(v);
              window.__MYBI_DEV__?.setTransitionDuration?.(v);
            }}
          />
        </section>

        {/* Distortion Scope, Master & Quality */}
        <section className="transition-lab-section">
          <div className="transition-lab-inline">
            <span className="transition-lab-section-title">Scope & Quality</span>
            <div className="transition-lab-btn-row">
              <select
                className="transition-lab-select"
                value={config.scope}
                onChange={e =>
                  pushConfig({ ...config, presetId: 'custom', scope: e.target.value as DistortionScope })
                }
                aria-label="Distortion scope"
                disabled={config.stevenReference.enabled}
              >
                <option value="destination-only">Destination Only</option>
                <option value="full-frame">Full Frame</option>
              </select>
              <select
                className="transition-lab-select"
                value={config.quality}
                onChange={e =>
                  pushConfig({ ...config, presetId: 'custom', quality: e.target.value as OpticalQualityMode })
                }
                aria-label="Optical render quality"
              >
                {QUALITY_OPTIONS.map(q => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </select>
            </div>
          </div>
          <LabSlider
            label="Master Intensity"
            value={config.masterIntensity}
            {...OPTICAL_PARAMETER_RANGES.masterIntensity}
            onChange={v => pushConfig({ ...config, presetId: 'custom', masterIntensity: v })}
          />
        </section>

        {config.stevenReference.enabled && (
          <section className="transition-lab-section">
            <div className="transition-lab-section-title">Steven Reference Motion</div>
            <LabSlider
              label="Camera Acceleration"
              value={config.stevenReference.cameraAcceleration}
              {...OPTICAL_PARAMETER_RANGES.stevenReference.cameraAcceleration}
              onChange={v => updateStevenReference({ cameraAcceleration: v })}
            />
            <LabSlider
              label="Radial Blur Intensity"
              value={config.stevenReference.radialBlurIntensity}
              {...OPTICAL_PARAMETER_RANGES.stevenReference.radialBlurIntensity}
              onChange={v => updateStevenReference({ radialBlurIntensity: v })}
            />
            <LabSlider
              label="Blur Radius"
              value={config.stevenReference.blurRadius}
              {...OPTICAL_PARAMETER_RANGES.stevenReference.blurRadius}
              onChange={v => updateStevenReference({ blurRadius: v })}
            />
            <LabSlider
              label="Radial Samples"
              value={config.stevenReference.sampleCount}
              {...OPTICAL_PARAMETER_RANGES.stevenReference.sampleCount}
              onChange={v => updateStevenReference({ sampleCount: v })}
            />
            <LabSlider
              label="Chromatic Dispersion"
              value={config.stevenReference.chromaticDispersion}
              {...OPTICAL_PARAMETER_RANGES.stevenReference.chromaticDispersion}
              onChange={v => updateStevenReference({ chromaticDispersion: v })}
            />
            <LabSlider
              label="Barrel Distortion"
              value={config.stevenReference.barrelDistortion}
              {...OPTICAL_PARAMETER_RANGES.stevenReference.barrelDistortion}
              onChange={v => updateStevenReference({ barrelDistortion: v })}
            />
            <LabSlider
              label="Peak Effect Timing"
              value={config.stevenReference.peakProgress * 100}
              min={OPTICAL_PARAMETER_RANGES.stevenReference.peakProgress.min * 100}
              max={OPTICAL_PARAMETER_RANGES.stevenReference.peakProgress.max * 100}
              step={1}
              suffix="%"
              onChange={v => updateStevenReference({ peakProgress: v / 100 })}
            />
            <LabSlider
              label="Effect Decay Timing"
              value={config.stevenReference.decayProgress * 100}
              min={OPTICAL_PARAMETER_RANGES.stevenReference.decayProgress.min * 100}
              max={OPTICAL_PARAMETER_RANGES.stevenReference.decayProgress.max * 100}
              step={1}
              suffix="%"
              onChange={v => updateStevenReference({ decayProgress: v / 100 })}
            />
          </section>
        )}

        {/* Effect A — Liquid Glass */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <label className="transition-lab-checkbox">
              <input
                type="checkbox"
                checked={config.liquidGlass.enabled}
                onChange={e => updateGlass({ enabled: e.target.checked })}
              />
              <span className="transition-lab-section-title">A · Liquid Glass Refraction</span>
            </label>
            <button type="button" className="transition-lab-btn" onClick={() => toggleTiming('glass')}>
              Timing
            </button>
          </div>
          <LabSlider label="Intensity" value={config.liquidGlass.intensity} {...OPTICAL_PARAMETER_RANGES.glass.intensity} onChange={v => updateGlass({ intensity: v })} />
          <LabSlider label="Curvature" value={config.liquidGlass.curvature} {...OPTICAL_PARAMETER_RANGES.glass.curvature} onChange={v => updateGlass({ curvature: v })} />
          <LabSlider label="Distortion Radius" value={config.liquidGlass.radius} {...OPTICAL_PARAMETER_RANGES.glass.radius} onChange={v => updateGlass({ radius: v })} />
          <LabSlider label="Falloff" value={config.liquidGlass.falloff} {...OPTICAL_PARAMETER_RANGES.glass.falloff} onChange={v => updateGlass({ falloff: v })} />
          <LabSlider label="Movement Speed" value={config.liquidGlass.movementSpeed} {...OPTICAL_PARAMETER_RANGES.glass.movementSpeed} onChange={v => updateGlass({ movementSpeed: v })} />
          <LabSlider label="Center Protection" value={config.liquidGlass.centerProtection} {...OPTICAL_PARAMETER_RANGES.glass.centerProtection} onChange={v => updateGlass({ centerProtection: v })} />
          {openTiming.glass && <TimingControls timing={config.liquidGlass} ranges={OPTICAL_PARAMETER_RANGES.glass} onChange={updateGlass} />}
        </section>

        {/* Effect B — Spatial Compression */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <label className="transition-lab-checkbox">
              <input
                type="checkbox"
                checked={config.spatialCompression.enabled}
                onChange={e => updateWarp({ enabled: e.target.checked })}
              />
              <span className="transition-lab-section-title">B · Spatial Compression</span>
            </label>
            <button type="button" className="transition-lab-btn" onClick={() => toggleTiming('warp')}>
              Timing
            </button>
          </div>
          <LabSlider label="Intensity" value={config.spatialCompression.intensity} {...OPTICAL_PARAMETER_RANGES.warp.intensity} onChange={v => updateWarp({ intensity: v })} />
          <LabSlider label="Radial Compression" value={config.spatialCompression.radialCompression} {...OPTICAL_PARAMETER_RANGES.warp.radialCompression} onChange={v => updateWarp({ radialCompression: v })} />
          <LabSlider label="Peripheral Stretch" value={config.spatialCompression.peripheralStretch} {...OPTICAL_PARAMETER_RANGES.warp.peripheralStretch} onChange={v => updateWarp({ peripheralStretch: v })} />
          <LabSlider label="Distortion Radius" value={config.spatialCompression.radius} {...OPTICAL_PARAMETER_RANGES.warp.radius} onChange={v => updateWarp({ radius: v })} />
          <LabSlider label="Central Sharpness" value={config.spatialCompression.centralSharpness} {...OPTICAL_PARAMETER_RANGES.warp.centralSharpness} onChange={v => updateWarp({ centralSharpness: v })} />
          <LabSlider label="Falloff" value={config.spatialCompression.falloff} {...OPTICAL_PARAMETER_RANGES.warp.falloff} onChange={v => updateWarp({ falloff: v })} />
          <LabSlider label="Velocity Influence" value={config.spatialCompression.velocityInfluence} {...OPTICAL_PARAMETER_RANGES.warp.velocityInfluence} onChange={v => updateWarp({ velocityInfluence: v })} />
          {openTiming.warp && <TimingControls timing={config.spatialCompression} ranges={OPTICAL_PARAMETER_RANGES.warp} onChange={updateWarp} />}
        </section>

        {/* Effect C — Gravitational Optical Wave */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <label className="transition-lab-checkbox">
              <input
                type="checkbox"
                checked={config.gravitationalWave.enabled}
                onChange={e => updateWave({ enabled: e.target.checked })}
              />
              <span className="transition-lab-section-title">C · Gravitational Optical Wave</span>
            </label>
            <button type="button" className="transition-lab-btn" onClick={() => toggleTiming('wave')}>
              Timing
            </button>
          </div>
          <LabSlider label="Intensity" value={config.gravitationalWave.intensity} {...OPTICAL_PARAMETER_RANGES.wave.intensity} onChange={v => updateWave({ intensity: v })} />
          <LabSlider label="Wave Amplitude" value={config.gravitationalWave.amplitude} {...OPTICAL_PARAMETER_RANGES.wave.amplitude} onChange={v => updateWave({ amplitude: v })} />
          <LabSlider label="Frequency" value={config.gravitationalWave.frequency} {...OPTICAL_PARAMETER_RANGES.wave.frequency} onChange={v => updateWave({ frequency: v })} />
          <LabSlider label="Propagation Speed" value={config.gravitationalWave.speed} {...OPTICAL_PARAMETER_RANGES.wave.speed} onChange={v => updateWave({ speed: v })} />
          <LabSlider label="Wave Width" value={config.gravitationalWave.width} {...OPTICAL_PARAMETER_RANGES.wave.width} onChange={v => updateWave({ width: v })} />
          <LabSlider label="Radius" value={config.gravitationalWave.radius} {...OPTICAL_PARAMETER_RANGES.wave.radius} onChange={v => updateWave({ radius: v })} />
          <LabSlider label="Falloff" value={config.gravitationalWave.falloff} {...OPTICAL_PARAMETER_RANGES.wave.falloff} onChange={v => updateWave({ falloff: v })} />
          <div className="transition-lab-inline">
            <span>Direction</span>
            <select
              className="transition-lab-select"
              value={config.gravitationalWave.direction}
              onChange={e => updateWave({ direction: e.target.value as 'outward' | 'inward' })}
            >
              <option value="outward">Outward</option>
              <option value="inward">Inward</option>
            </select>
          </div>
          {openTiming.wave && <TimingControls timing={config.gravitationalWave} ranges={OPTICAL_PARAMETER_RANGES.wave} onChange={updateWave} />}
        </section>

        {/* Effect D — Prismatic Dispersion */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <label className="transition-lab-checkbox">
              <input
                type="checkbox"
                checked={config.prismaticDispersion.enabled}
                onChange={e => updateDispersion({ enabled: e.target.checked })}
              />
              <span className="transition-lab-section-title">D · Prismatic Dispersion</span>
            </label>
            <button type="button" className="transition-lab-btn" onClick={() => toggleTiming('dispersion')}>
              Timing
            </button>
          </div>
          <LabSlider label="Dispersion Intensity" value={config.prismaticDispersion.intensity} {...OPTICAL_PARAMETER_RANGES.dispersion.intensity} onChange={v => updateDispersion({ intensity: v })} />
          <LabSlider label="Radial Falloff" value={config.prismaticDispersion.radialFalloff} {...OPTICAL_PARAMETER_RANGES.dispersion.radialFalloff} onChange={v => updateDispersion({ radialFalloff: v })} />
          <LabSlider label="Channel Separation" value={config.prismaticDispersion.channelSeparation} {...OPTICAL_PARAMETER_RANGES.dispersion.channelSeparation} onChange={v => updateDispersion({ channelSeparation: v })} />
          <LabSlider label="Central Protection" value={config.prismaticDispersion.centralProtection} {...OPTICAL_PARAMETER_RANGES.dispersion.centralProtection} onChange={v => updateDispersion({ centralProtection: v })} />
          <LabSlider label="Velocity Influence" value={config.prismaticDispersion.velocityInfluence} {...OPTICAL_PARAMETER_RANGES.dispersion.velocityInfluence} onChange={v => updateDispersion({ velocityInfluence: v })} />
          {openTiming.dispersion && <TimingControls timing={config.prismaticDispersion} ranges={OPTICAL_PARAMETER_RANGES.dispersion} onChange={updateDispersion} />}
        </section>

        {/* Effect E — Anamorphic Optical Warp */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <label className="transition-lab-checkbox">
              <input
                type="checkbox"
                checked={config.anamorphicWarp.enabled}
                onChange={e => updateAnamorphic({ enabled: e.target.checked })}
              />
              <span className="transition-lab-section-title">E · Anamorphic Optical Warp</span>
            </label>
            <button type="button" className="transition-lab-btn" onClick={() => toggleTiming('anamorphic')}>
              Timing
            </button>
          </div>
          <LabSlider label="Intensity" value={config.anamorphicWarp.intensity} {...OPTICAL_PARAMETER_RANGES.anamorphic.intensity} onChange={v => updateAnamorphic({ intensity: v })} />
          <LabSlider label="Horizontal Strength" value={config.anamorphicWarp.horizontalStrength} {...OPTICAL_PARAMETER_RANGES.anamorphic.horizontalStrength} onChange={v => updateAnamorphic({ horizontalStrength: v })} />
          <LabSlider label="Vertical Strength" value={config.anamorphicWarp.verticalStrength} {...OPTICAL_PARAMETER_RANGES.anamorphic.verticalStrength} onChange={v => updateAnamorphic({ verticalStrength: v })} />
          <LabSlider label="Rotation Angle" value={config.anamorphicWarp.angleDeg} {...OPTICAL_PARAMETER_RANGES.anamorphic.angleDeg} suffix=" deg" onChange={v => updateAnamorphic({ angleDeg: v })} />
          <LabSlider label="Radius" value={config.anamorphicWarp.radius} {...OPTICAL_PARAMETER_RANGES.anamorphic.radius} onChange={v => updateAnamorphic({ radius: v })} />
          <LabSlider label="Falloff" value={config.anamorphicWarp.falloff} {...OPTICAL_PARAMETER_RANGES.anamorphic.falloff} onChange={v => updateAnamorphic({ falloff: v })} />
          {openTiming.anamorphic && <TimingControls timing={config.anamorphicWarp} ranges={OPTICAL_PARAMETER_RANGES.anamorphic} onChange={updateAnamorphic} />}
        </section>

        {/* Telemetry & JSON */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <span className="transition-lab-section-title">Envelopes & JSON</span>
            <span className="transition-lab-row-val">
              A:{(env?.glassEffective ?? 0).toFixed(2)} B:{(env?.warpEffective ?? 0).toFixed(2)} C:{(env?.waveEffective ?? 0).toFixed(2)} D:{(env?.dispersionEffective ?? 0).toFixed(2)} E:{(env?.anamorphicEffective ?? 0).toFixed(2)} R:{(env?.radialBlurEnvelope ?? 0).toFixed(2)}
            </span>
          </div>
          <div className="transition-lab-btn-row">
            <button type="button" className="transition-lab-btn" onClick={handleCopyJson}>
              Copy JSON
            </button>
            <button
              type="button"
              className="transition-lab-btn"
              onClick={() => {
                if (!importOpen) setImportText(JSON.stringify(config, null, 2));
                setImportOpen(v => !v);
              }}
            >
              {importOpen ? 'Close Import' : 'Import JSON'}
            </button>
          </div>
          {importOpen && (
            <>
              <textarea
                className="transition-lab-json-box"
                value={importText}
                onChange={e => setImportText(e.target.value)}
                spellCheck={false}
              />
              <div className="transition-lab-btn-row">
                <button type="button" className="transition-lab-btn is-primary" onClick={handleApplyImport}>
                  Apply JSON
                </button>
              </div>
            </>
          )}
          {notice && <div className="transition-lab-notice">{notice}</div>}
        </section>
      </div>
    </aside>
  );
}
