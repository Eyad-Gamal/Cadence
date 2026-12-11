import React, { useEffect, useRef, useState } from 'react';

interface AudioVisualizerProps {
  stream: MediaStream | null;
  enabled: boolean;
  barCount?: number;
  variant?: 'studio-light' | 'broadcast-dark';
  compact?: boolean;
  className?: string;
}

/**
 * Lightweight hook that samples a MediaStream's audio energy using Web Audio API AnalyserNode.
 * Returns a normalized 0..1 level and a boolean `isSpeaking` flag.
 */
export function useAudioLevel(stream: MediaStream | null, enabled: boolean) {
  const [level, setLevel] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    if (!stream || !enabled) {
      setLevel(0);
      setIsSpeaking(false);
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0 || audioTracks.every((t) => t.readyState === 'ended')) {
      setLevel(0);
      setIsSpeaking(false);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let audioCtx: AudioContext | null = null;
    let rafId = 0;
    let cancelled = false;

    try {
      audioCtx = new AudioCtx();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;

      const audioOnlyStream = new MediaStream(audioTracks);
      const source = audioCtx.createMediaStreamSource(audioOnlyStream);
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      let lastUpdate = 0;

      const tick = (now: number) => {
        if (cancelled) return;
        rafId = requestAnimationFrame(tick);

        // Throttle React state updates to ~15fps for smooth halos without excessive re-renders
        if (now - lastUpdate < 66) return;
        lastUpdate = now;

        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          sum += data[i];
        }
        const avg = sum / data.length / 255;
        const normalized = Math.min(1, avg * 2.4);
        setLevel(normalized);
        setIsSpeaking(normalized > 0.14);
      };

      rafId = requestAnimationFrame(tick);
    } catch {
      // Gracefully ignore AudioContext restrictions when autoplay or audio devices are blocked
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (audioCtx && audioCtx.state !== 'closed') {
        void audioCtx.close().catch(() => undefined);
      }
    };
  }, [stream, enabled]);

  return { level, isSpeaking };
}

/**
 * Tactile Web Audio API live acoustic meter bars (hardware VU aesthetic).
 */
export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  stream,
  enabled,
  barCount = 16,
  variant = 'studio-light',
  compact = false,
  className = '',
}) => {
  const barsRef = useRef<Array<HTMLDivElement | null>>([]);
  const [hasSignal, setHasSignal] = useState(false);

  useEffect(() => {
    const resetBars = () => {
      barsRef.current.forEach((bar) => {
        if (bar) {
          bar.style.transform = 'scaleY(0.14)';
        }
      });
    };

    if (!stream || !enabled) {
      setHasSignal(false);
      resetBars();
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      setHasSignal(false);
      resetBars();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let audioCtx: AudioContext | null = null;
    let rafId = 0;
    let cancelled = false;

    try {
      audioCtx = new AudioCtx();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;

      const audioOnlyStream = new MediaStream(audioTracks);
      const source = audioCtx.createMediaStreamSource(audioOnlyStream);
      source.connect(analyser);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      setHasSignal(true);

      const renderFrame = () => {
        if (cancelled) return;
        analyser.getByteFrequencyData(bins);

        for (let i = 0; i < barCount; i += 1) {
          const bar = barsRef.current[i];
          if (!bar) continue;

          // Center-weighted symmetry for an acoustic broadcast meter look
          const mirroredIdx = Math.abs(i - (barCount - 1) / 2);
          const binIdx = Math.min(
            bins.length - 1,
            Math.floor((mirroredIdx / (barCount / 2)) * (bins.length * 0.65))
          );
          const value = bins[binIdx] / 255;
          const heightScale = Math.max(0.14, Math.min(1, value * 1.45 + 0.1));
          bar.style.transform = `scaleY(${heightScale.toFixed(3)})`;
        }

        rafId = requestAnimationFrame(renderFrame);
      };

      rafId = requestAnimationFrame(renderFrame);
    } catch {
      setHasSignal(false);
      resetBars();
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (audioCtx && audioCtx.state !== 'closed') {
        void audioCtx.close().catch(() => undefined);
      }
    };
  }, [stream, enabled, barCount]);

  const activeBarColor =
    variant === 'studio-light'
      ? 'bg-[#D14D28]'
      : 'bg-[#4F8A70]';
  const idleBarColor =
    variant === 'studio-light'
      ? 'bg-[#C9C1B3]'
      : 'bg-[#3A342E]';

  return (
    <div
      className={`flex items-end gap-[3px] ${compact ? 'h-5' : 'h-8'} ${className}`}
      role="img"
      aria-label={
        enabled && hasSignal ? 'Live microphone audio level meter' : 'Microphone muted'
      }
    >
      {Array.from({ length: barCount }).map((_, idx) => (
        <div
          key={idx}
          ref={(el) => {
            barsRef.current[idx] = el;
          }}
          className={`w-[3px] h-full rounded-full origin-bottom transition-colors duration-200 ${
            enabled && hasSignal ? activeBarColor : idleBarColor
          }`}
          style={{ transform: 'scaleY(0.14)' }}
        />
      ))}
    </div>
  );
};
