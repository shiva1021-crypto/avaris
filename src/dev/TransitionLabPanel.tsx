import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cloneOpticalConfig,
  OPTICAL_PARAMETER_RANGES,
  OPTICAL_PRESETS,
  sanitizeOpticalConfig,
  type LiquidGlassConfig,
  type OpticalEasingName,
  type OpticalPresetId,
  type OpticalQualityMode,
  type OpticalTransitionConfig,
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
          {value.toFixed(step >= 0.1 ? 1 : 2)}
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
  const [showGlassTiming, setShowGlassTiming] = useState(false);
  const [showWarpTiming, setShowWarpTiming] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [notice, setNotice] = useState<string>('');

  const pendingActionRef = useRef<{
    type: 'play' | 'scrub';
    path: string;
    scrub?: number;
  } | null>(null);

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

  // Poll live telemetry + measured RAF FPS and process deferred home-return actions cleanly.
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

  // Keyboard shortcut: 'H' toggles lab visibility for unobstructed visual inspection.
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
    // Currently at destination: cleanly return to home using persistent renderer & replay.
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

  const updateGlass = (patch: Partial<LiquidGlassConfig>) => {
    pushConfig({
      ...config,
      presetId: 'custom',
      liquidGlass: { ...config.liquidGlass, ...patch },
    });
  };

  const updateWarp = (patch: Partial<SpatialCompressionConfig>) => {
    pushConfig({
      ...config,
      presetId: 'custom',
      spatialCompression: { ...config.spatialCompression, ...patch },
    });
  };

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
      const sanitized = sanitizeOpticalConfig(parsed);
      pushConfig(sanitized);
      setImportOpen(false);
      showNotice('Imported settings JSON');
    } catch {
      showNotice('Invalid JSON payload');
    }
  };

  if (hidden) {
    return (
      <button
        type="button"
        className="transition-lab-show-btn"
        onClick={() => setHidden(false)}
      >
        Show Shader Lab (H)
      </button>
    );
  }

  const gpuMs = diag?.gpuFrameMs;
  const env = diag?.opticalEnvelope;

  return (
    <aside className="transition-lab-panel" aria-label="MYBI Phase 4A Optical Shader Laboratory">
      <div className="transition-lab-header">
        <div className="transition-lab-title-group">
          <h2 className="transition-lab-title">Optical Shader Lab · 4A</h2>
          <span className="transition-lab-subtitle">
            {diag?.state ?? 'IDLE'} · {config.presetId}
          </span>
        </div>
        <button
          type="button"
          className="transition-lab-btn"
          onClick={() => setHidden(true)}
          title="Hide panel (H)"
        >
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
              {gpuMs !== null && gpuMs !== undefined ? `${gpuMs.toFixed(2)}` : 'n/a'}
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

        {/* Presets */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <span className="transition-lab-section-title">Experimental Presets</span>
            <select
              className="transition-lab-select"
              value={targetPath}
              onChange={e => setTargetPath(e.target.value)}
              aria-label="Target destination"
            >
              {DESTINATIONS.map(d => (
                <option key={d.path} value={d.path}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="transition-lab-btn-row">
            {(['clean-baseline', 'liquid-glass', 'spatial-warp', 'optical-fusion'] as OpticalPresetId[]).map(id => (
              <button
                key={id}
                type="button"
                className={`transition-lab-btn ${config.presetId === id ? 'is-active' : ''}`}
                onClick={() => handleSelectPreset(id)}
              >
                {id === 'clean-baseline'
                  ? 'Clean Baseline'
                  : id === 'liquid-glass'
                    ? 'Liquid Glass'
                    : id === 'spatial-warp'
                      ? 'Spatial Warp'
                      : 'Optical Fusion'}
              </button>
            ))}
          </div>
        </section>

        {/* Playback & Timeline */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <span className="transition-lab-section-title">Transport & Timeline</span>
            <span className="transition-lab-row-val">{Math.round(scrubSlider * 100)}%</span>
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
            label="Scrub Progress (0% - 100%)"
            value={scrubSlider * 100}
            min={0}
            max={99.5}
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

        {/* Master & Render Quality */}
        <section className="transition-lab-section">
          <div className="transition-lab-inline">
            <span className="transition-lab-section-title">Master & Quality</span>
            <select
              className="transition-lab-select"
              value={config.quality}
              onChange={e => pushConfig({ ...config, presetId: 'custom', quality: e.target.value as OpticalQualityMode })}
              aria-label="Optical render quality"
            >
              {QUALITY_OPTIONS.map(q => (
                <option key={q} value={q}>
                  {q}
                </option>
              ))}
            </select>
          </div>
          <LabSlider
            label="Master Intensity"
            value={config.masterIntensity}
            {...OPTICAL_PARAMETER_RANGES.masterIntensity}
            onChange={v => pushConfig({ ...config, presetId: 'custom', masterIntensity: v })}
          />
        </section>

        {/* Effect A — Liquid Glass Refraction */}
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
            <button
              type="button"
              className="transition-lab-btn"
              onClick={() => setShowGlassTiming(v => !v)}
            >
              Timing
            </button>
          </div>
          <LabSlider
            label="Intensity"
            value={config.liquidGlass.intensity}
            {...OPTICAL_PARAMETER_RANGES.glass.intensity}
            onChange={v => updateGlass({ intensity: v })}
          />
          <LabSlider
            label="Curvature"
            value={config.liquidGlass.curvature}
            {...OPTICAL_PARAMETER_RANGES.glass.curvature}
            onChange={v => updateGlass({ curvature: v })}
          />
          <LabSlider
            label="Distortion Radius"
            value={config.liquidGlass.radius}
            {...OPTICAL_PARAMETER_RANGES.glass.radius}
            onChange={v => updateGlass({ radius: v })}
          />
          <LabSlider
            label="Falloff"
            value={config.liquidGlass.falloff}
            {...OPTICAL_PARAMETER_RANGES.glass.falloff}
            onChange={v => updateGlass({ falloff: v })}
          />
          <LabSlider
            label="Movement Speed"
            value={config.liquidGlass.movementSpeed}
            {...OPTICAL_PARAMETER_RANGES.glass.movementSpeed}
            onChange={v => updateGlass({ movementSpeed: v })}
          />
          <LabSlider
            label="Center Focal Protection"
            value={config.liquidGlass.centerProtection}
            {...OPTICAL_PARAMETER_RANGES.glass.centerProtection}
            onChange={v => updateGlass({ centerProtection: v })}
          />
          {showGlassTiming && (
            <>
              <LabSlider
                label="Start Progress"
                value={config.liquidGlass.startProgress}
                {...OPTICAL_PARAMETER_RANGES.glass.startProgress}
                onChange={v => updateGlass({ startProgress: v })}
              />
              <LabSlider
                label="Peak Progress"
                value={config.liquidGlass.peakProgress}
                {...OPTICAL_PARAMETER_RANGES.glass.peakProgress}
                onChange={v => updateGlass({ peakProgress: v })}
              />
              <LabSlider
                label="End Progress"
                value={config.liquidGlass.endProgress}
                {...OPTICAL_PARAMETER_RANGES.glass.endProgress}
                onChange={v => updateGlass({ endProgress: v })}
              />
              <div className="transition-lab-inline">
                <span>Attack</span>
                <select
                  className="transition-lab-select"
                  value={config.liquidGlass.attackEasing}
                  onChange={e => updateGlass({ attackEasing: e.target.value as OpticalEasingName })}
                >
                  {EASING_OPTIONS.map(eq => (
                    <option key={eq} value={eq}>{eq}</option>
                  ))}
                </select>
                <span>Decay</span>
                <select
                  className="transition-lab-select"
                  value={config.liquidGlass.decayEasing}
                  onChange={e => updateGlass({ decayEasing: e.target.value as OpticalEasingName })}
                >
                  {EASING_OPTIONS.map(eq => (
                    <option key={eq} value={eq}>{eq}</option>
                  ))}
                </select>
              </div>
            </>
          )}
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
            <button
              type="button"
              className="transition-lab-btn"
              onClick={() => setShowWarpTiming(v => !v)}
            >
              Timing
            </button>
          </div>
          <LabSlider
            label="Intensity"
            value={config.spatialCompression.intensity}
            {...OPTICAL_PARAMETER_RANGES.warp.intensity}
            onChange={v => updateWarp({ intensity: v })}
          />
          <LabSlider
            label="Radial Compression"
            value={config.spatialCompression.radialCompression}
            {...OPTICAL_PARAMETER_RANGES.warp.radialCompression}
            onChange={v => updateWarp({ radialCompression: v })}
          />
          <LabSlider
            label="Peripheral Stretch"
            value={config.spatialCompression.peripheralStretch}
            {...OPTICAL_PARAMETER_RANGES.warp.peripheralStretch}
            onChange={v => updateWarp({ peripheralStretch: v })}
          />
          <LabSlider
            label="Distortion Radius"
            value={config.spatialCompression.radius}
            {...OPTICAL_PARAMETER_RANGES.warp.radius}
            onChange={v => updateWarp({ radius: v })}
          />
          <LabSlider
            label="Central Sharpness"
            value={config.spatialCompression.centralSharpness}
            {...OPTICAL_PARAMETER_RANGES.warp.centralSharpness}
            onChange={v => updateWarp({ centralSharpness: v })}
          />
          <LabSlider
            label="Falloff"
            value={config.spatialCompression.falloff}
            {...OPTICAL_PARAMETER_RANGES.warp.falloff}
            onChange={v => updateWarp({ falloff: v })}
          />
          <LabSlider
            label="Velocity Influence"
            value={config.spatialCompression.velocityInfluence}
            {...OPTICAL_PARAMETER_RANGES.warp.velocityInfluence}
            onChange={v => updateWarp({ velocityInfluence: v })}
          />
          {showWarpTiming && (
            <>
              <LabSlider
                label="Start Progress"
                value={config.spatialCompression.startProgress}
                {...OPTICAL_PARAMETER_RANGES.warp.startProgress}
                onChange={v => updateWarp({ startProgress: v })}
              />
              <LabSlider
                label="Peak Progress"
                value={config.spatialCompression.peakProgress}
                {...OPTICAL_PARAMETER_RANGES.warp.peakProgress}
                onChange={v => updateWarp({ peakProgress: v })}
              />
              <LabSlider
                label="End Progress"
                value={config.spatialCompression.endProgress}
                {...OPTICAL_PARAMETER_RANGES.warp.endProgress}
                onChange={v => updateWarp({ endProgress: v })}
              />
              <div className="transition-lab-inline">
                <span>Attack</span>
                <select
                  className="transition-lab-select"
                  value={config.spatialCompression.attackEasing}
                  onChange={e => updateWarp({ attackEasing: e.target.value as OpticalEasingName })}
                >
                  {EASING_OPTIONS.map(eq => (
                    <option key={eq} value={eq}>{eq}</option>
                  ))}
                </select>
                <span>Decay</span>
                <select
                  className="transition-lab-select"
                  value={config.spatialCompression.decayEasing}
                  onChange={e => updateWarp({ decayEasing: e.target.value as OpticalEasingName })}
                >
                  {EASING_OPTIONS.map(eq => (
                    <option key={eq} value={eq}>{eq}</option>
                  ))}
                </select>
              </div>
            </>
          )}
        </section>

        {/* JSON Export / Import */}
        <section className="transition-lab-section">
          <div className="transition-lab-section-head">
            <span className="transition-lab-section-title">Preset JSON & Envelopes</span>
            <span className="transition-lab-row-val">
              A:{(env?.glassEffective ?? 0).toFixed(2)} · B:{(env?.warpEffective ?? 0).toFixed(2)} · P:{diag?.lastPipelinePassCount ?? 0}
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
