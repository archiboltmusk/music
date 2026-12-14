import { useEffect, useRef } from 'react';

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  accentColor?: string;
  height?: number;
  barCount?: number;
}

/**
 * 60fps Canvas2D spectrum visualizer driven by a Web Audio AnalyserNode.
 */
export function AudioVisualizer({
  analyser,
  accentColor = '#FA243C',
  height = 48,
  barCount = 32,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let rafId = 0;

    const render = () => {
      const { width, height: h } = canvas;
      ctx.clearRect(0, 0, width, h);

      if (analyser && data) {
        analyser.getByteFrequencyData(data);
      }

      const gap = 4;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);
      ctx.fillStyle = accentColor;

      for (let i = 0; i < barCount; i++) {
        const idx = data ? Math.floor((i / barCount) * data.length * 0.65) : 0;
        const norm = data ? (data[idx] ?? 0) / 255 : 0.08;
        const barHeight = Math.max(3, norm * h);
        const x = i * (barWidth + gap);
        const y = h - barHeight;

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, barWidth / 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [analyser, accentColor, barCount]);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={height}
      aria-hidden="true"
      style={{ width: '100%', height, display: 'block' }}
    />
  );
}
