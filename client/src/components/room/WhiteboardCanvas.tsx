import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Circle,
  Download,
  Eraser,
  Hand,
  Highlighter,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Pen,
  Plus,
  Scan,
  Square,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type { DrawStroke, DrawTool } from '../../types';

export type WhiteboardActiveTool = DrawTool | 'pan';

interface WhiteboardCanvasProps {
  roomCode: string;
  strokes: DrawStroke[];
  locked: boolean;
  isHost: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onEmitStroke: (stroke: Omit<DrawStroke, 'userId'>) => void;
  onUndo: (strokeId?: string) => void;
  onClear: () => void;
  onToggleLock?: (locked: boolean) => void;
  onClose: () => void;
}

interface ViewportCamera {
  x: number;
  y: number;
  zoom: number;
}

const ARTBOARD_WIDTH = 3600;
const ARTBOARD_HEIGHT = 2400;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.0;
const GRID_STEP = 48;

const DESK_SURROUND_BG = '#221E1B';
const PAPER_BG = '#F7F4ED';
const DOT_COLOR = '#D7CFC0';
const ARTBOARD_BORDER = '#C7BDAB';

const STUDIO_SWATCHES = [
  { name: 'Charcoal Ink', hex: '#1C1917' },
  { name: 'Terracotta', hex: '#D14D28' },
  { name: 'Studio Sage', hex: '#3D6B59' },
  { name: 'Warm Ochre', hex: '#C88A2B' },
  { name: 'Slate Cobalt', hex: '#2E5266' },
  { name: 'Plum Clay', hex: '#7A3E48' },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function createStrokeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function drawSingleStroke(ctx: CanvasRenderingContext2D, stroke: DrawStroke) {
  const x0 = stroke.x0 * ARTBOARD_WIDTH;
  const y0 = stroke.y0 * ARTBOARD_HEIGHT;
  const x1 = stroke.x1 * ARTBOARD_WIDTH;
  const y1 = stroke.y1 * ARTBOARD_HEIGHT;
  // Scale stroke width naturally to the 3600x2400 artboard resolution
  const strokeSize = Math.max(2, stroke.size * 2.2);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const tool = stroke.tool;

  if (tool === 'eraser') {
    ctx.strokeStyle = PAPER_BG;
    ctx.lineWidth = strokeSize * 2.8;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (tool === 'highlighter') {
    ctx.strokeStyle = stroke.color;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = strokeSize * 3.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = strokeSize;

  if (tool === 'rect') {
    ctx.beginPath();
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  } else if (tool === 'circle') {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.abs(x1 - x0) / 2;
    const ry = Math.abs(y1 - y0) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  ctx.restore();
}

export const WhiteboardCanvas: React.FC<WhiteboardCanvasProps> = ({
  roomCode,
  strokes,
  locked,
  isHost,
  isExpanded = false,
  onToggleExpand,
  onEmitStroke,
  onUndo,
  onClear,
  onToggleLock,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [tool, setTool] = useState<WhiteboardActiveTool>('pen');
  const [color, setColor] = useState<string>(STUDIO_SWATCHES[0].hex);
  const [brushSize, setBrushSize] = useState<number>(4);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 960,
    height: 600,
  });

  // Pan & Zoom camera state (also mirrored in ref for zero-lag 60fps pointer/wheel handlers)
  const [camera, setCamera] = useState<ViewportCamera>({ x: 0, y: 0, zoom: 0.75 });
  const cameraRef = useRef<ViewportCamera>(camera);
  cameraRef.current = camera;

  const [isSpaceHeld, setIsSpaceHeld] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const initializedCameraRef = useRef(false);

  // Active pointer interaction refs
  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const panStartRef = useRef<{ clientX: number; clientY: number; camX: number; camY: number } | null>(
    null
  );
  const activeStrokeIdRef = useRef<string>('');
  const startNormRef = useRef<{ x: number; y: number } | null>(null);
  const lastNormRef = useRef<{ x: number; y: number } | null>(null);
  const previewShapeRef = useRef<DrawStroke | null>(null);
  const localStrokeIdsRef = useRef<string[]>([]);

  const canDraw = !locked || isHost;
  const effectivePanMode = tool === 'pan' || isSpaceHeld || !canDraw;

  const computeCenteredCamera = useCallback(
    (vw: number, vh: number, targetZoom: number): ViewportCamera => {
      const z = clamp(targetZoom, MIN_ZOOM, MAX_ZOOM);
      return {
        x: (vw - ARTBOARD_WIDTH * z) / 2,
        y: (vh - ARTBOARD_HEIGHT * z) / 2,
        zoom: z,
      };
    },
    []
  );

  const computeFitZoom = useCallback((vw: number, vh: number): number => {
    if (vw <= 0 || vh <= 0) return 0.5;
    const margin = 44;
    const fitW = (vw - margin) / ARTBOARD_WIDTH;
    const fitH = (vh - margin) / ARTBOARD_HEIGHT;
    return clamp(Math.min(fitW, fitH), MIN_ZOOM, 1.0);
  }, []);

  const handleFitCenter = useCallback(() => {
    const { width, height } = viewportSize;
    const fitZoom = computeFitZoom(width, height);
    setCamera(computeCenteredCamera(width, height, fitZoom));
  }, [viewportSize, computeFitZoom, computeCenteredCamera]);

  const handleReset100 = useCallback(() => {
    const { width, height } = viewportSize;
    setCamera(computeCenteredCamera(width, height, 1.0));
  }, [viewportSize, computeCenteredCamera]);

  const zoomAroundViewportPoint = useCallback(
    (nextZoomRaw: number, vx: number, vy: number) => {
      setCamera((prev) => {
        const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);
        if (Math.abs(nextZoom - prev.zoom) < 0.0005) return prev;
        const artX = (vx - prev.x) / prev.zoom;
        const artY = (vy - prev.y) / prev.zoom;
        return {
          zoom: nextZoom,
          x: vx - artX * nextZoom,
          y: vy - artY * nextZoom,
        };
      });
    },
    []
  );

  const handleZoomStep = useCallback(
    (delta: number) => {
      const { width, height } = viewportSize;
      zoomAroundViewportPoint(cameraRef.current.zoom + delta, width / 2, height / 2);
    },
    [viewportSize, zoomAroundViewportPoint]
  );

  // Hotkeys: H for Hand/Pan tool, Spacebar hold for temporary panning
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable)
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setIsSpaceHeld(true);
      } else if (e.key.toLowerCase() === 'h' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setTool('pan');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpaceHeld(false);
      }
    };

    const onBlur = () => setIsSpaceHeld(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // ResizeObserver keeps HiDPI viewport synced to layout/expand changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateBounds = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const w = Math.floor(rect.width);
        const h = Math.floor(rect.height);
        setViewportSize({ width: w, height: h });

        if (!initializedCameraRef.current) {
          initializedCameraRef.current = true;
          // Start centered at a comfortable working zoom (~70-85%) so the giant 3600x2400 sheet feels spacious immediately
          const comfortableZoom = clamp(computeFitZoom(w, h) * 1.9, 0.5, 0.85);
          setCamera(computeCenteredCamera(w, h, comfortableZoom));
        }
      }
    };

    updateBounds();
    const observer = new ResizeObserver(updateBounds);
    observer.observe(container);
    return () => observer.disconnect();
  }, [computeFitZoom, computeCenteredCamera]);

  // Smooth cursor-anchored scroll-wheel zoom (non-passive to prevent page bounce)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const vx = e.clientX - rect.left;
      const vy = e.clientY - rect.top;

      // Support smooth trackpad pinch/scroll and discrete mouse wheel ticks
      const zoomFactor = Math.exp(-e.deltaY * 0.0014);
      zoomAroundViewportPoint(cameraRef.current.zoom * zoomFactor, vx, vy);
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [zoomAroundViewportPoint]);

  const renderCanvas = useCallback(
    (overridePreview?: DrawStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = viewportSize;
      if (width <= 0 || height <= 0) return;

      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Matte Espresso Drafting Surround
      ctx.fillStyle = DESK_SURROUND_BG;
      ctx.fillRect(0, 0, width, height);

      // Subtle architectural surround guide lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
      ctx.lineWidth = 1;
      const bgStep = 40;
      const bgOffX = ((camera.x % bgStep) + bgStep) % bgStep;
      const bgOffY = ((camera.y % bgStep) + bgStep) % bgStep;
      ctx.beginPath();
      for (let x = bgOffX; x < width; x += bgStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = bgOffY; y < height; y += bgStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();

      // 2. Transform into 3600x2400 Artboard Space
      ctx.translate(camera.x, camera.y);
      ctx.scale(camera.zoom, camera.zoom);

      // Soft physical artboard drop shadow
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 40 / Math.max(camera.zoom, 0.4);
      ctx.shadowOffsetY = 14 / Math.max(camera.zoom, 0.4);
      ctx.fillStyle = PAPER_BG;
      ctx.fillRect(0, 0, ARTBOARD_WIDTH, ARTBOARD_HEIGHT);
      ctx.restore();

      // Artboard hairline border
      ctx.strokeStyle = ARTBOARD_BORDER;
      ctx.lineWidth = 2 / camera.zoom;
      ctx.strokeRect(0, 0, ARTBOARD_WIDTH, ARTBOARD_HEIGHT);

      // 3. Clip to Artboard & Draw Visible Architectural Dot Grid
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, ARTBOARD_WIDTH, ARTBOARD_HEIGHT);
      ctx.clip();

      const visLeft = clamp(Math.floor(-camera.x / camera.zoom / GRID_STEP) * GRID_STEP, GRID_STEP, ARTBOARD_WIDTH);
      const visTop = clamp(Math.floor(-camera.y / camera.zoom / GRID_STEP) * GRID_STEP, GRID_STEP, ARTBOARD_HEIGHT);
      const visRight = clamp(Math.ceil((width - camera.x) / camera.zoom / GRID_STEP) * GRID_STEP, 0, ARTBOARD_WIDTH - 1);
      const visBottom = clamp(Math.ceil((height - camera.y) / camera.zoom / GRID_STEP) * GRID_STEP, 0, ARTBOARD_HEIGHT - 1);

      // Dynamically coarsen dot density when heavily zoomed out to keep rendering crisp
      const effectiveStep = camera.zoom < 0.45 ? GRID_STEP * 2 : GRID_STEP;
      const dotRadius = clamp(1.7 / Math.sqrt(camera.zoom), 1.2, 3.2);
      ctx.fillStyle = DOT_COLOR;

      const startX = Math.max(effectiveStep, Math.floor(visLeft / effectiveStep) * effectiveStep);
      const startY = Math.max(effectiveStep, Math.floor(visTop / effectiveStep) * effectiveStep);
      for (let x = startX; x <= visRight; x += effectiveStep) {
        for (let y = startY; y <= visBottom; y += effectiveStep) {
          ctx.beginPath();
          ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Render All Synced Strokes
      for (const stroke of strokes) {
        drawSingleStroke(ctx, stroke);
      }

      const preview = overridePreview !== undefined ? overridePreview : previewShapeRef.current;
      if (preview) {
        drawSingleStroke(ctx, preview);
      }

      ctx.restore();
      ctx.restore();
    },
    [strokes, viewportSize, camera]
  );

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  const getArtboardNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0, inside: false };
    const rect = canvas.getBoundingClientRect();
    const vx = e.clientX - rect.left;
    const vy = e.clientY - rect.top;
    const cam = cameraRef.current;
    const artX = (vx - cam.x) / cam.zoom;
    const artY = (vy - cam.y) / cam.zoom;
    const inside =
      artX >= 0 && artX <= ARTBOARD_WIDTH && artY >= 0 && artY <= ARTBOARD_HEIGHT;
    return {
      x: clamp(artX / ARTBOARD_WIDTH, 0, 1),
      y: clamp(artY / ARTBOARD_HEIGHT, 0, 1),
      inside,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Middle-mouse drag OR Hand tool OR Spacebar-hold OR locked view-only -> Pan!
    const wantsPan = e.button === 1 || (e.button === 0 && effectivePanMode);
    if (wantsPan) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      isPanningRef.current = true;
      setIsPanning(true);
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        camX: cameraRef.current.x,
        camY: cameraRef.current.y,
      };
      return;
    }

    if (!canDraw || e.button !== 0 || tool === 'pan') return;

    const pt = getArtboardNormalizedPoint(e);
    canvas.setPointerCapture(e.pointerId);

    const strokeId = createStrokeId();
    isDrawingRef.current = true;
    activeStrokeIdRef.current = strokeId;
    startNormRef.current = { x: pt.x, y: pt.y };
    lastNormRef.current = { x: pt.x, y: pt.y };
    previewShapeRef.current = null;
    localStrokeIdsRef.current.push(strokeId);

    if (tool === 'pen' || tool === 'highlighter' || tool === 'eraser') {
      const dotStroke: Omit<DrawStroke, 'userId'> = {
        x0: pt.x,
        y0: pt.y,
        x1: Math.min(1, pt.x + 0.0003),
        y1: Math.min(1, pt.y + 0.0003),
        color,
        size: brushSize,
        tool,
        strokeId,
      };
      onEmitStroke(dotStroke);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPanningRef.current && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setCamera((prev) => ({
        ...prev,
        x: panStartRef.current ? panStartRef.current.camX + dx : prev.x,
        y: panStartRef.current ? panStartRef.current.camY + dy : prev.y,
      }));
      return;
    }

    if (!isDrawingRef.current || !canDraw || tool === 'pan') return;
    const pt = getArtboardNormalizedPoint(e);

    if (tool === 'pen' || tool === 'highlighter' || tool === 'eraser') {
      const prev = lastNormRef.current;
      if (!prev) return;
      const distSq = (pt.x - prev.x) ** 2 + (pt.y - prev.y) ** 2;
      if (distSq < 0.000001) return;

      const segment: Omit<DrawStroke, 'userId'> = {
        x0: prev.x,
        y0: prev.y,
        x1: pt.x,
        y1: pt.y,
        color,
        size: brushSize,
        tool,
        strokeId: activeStrokeIdRef.current,
      };
      lastNormRef.current = { x: pt.x, y: pt.y };
      onEmitStroke(segment);
    } else if (startNormRef.current) {
      const preview: DrawStroke = {
        x0: startNormRef.current.x,
        y0: startNormRef.current.y,
        x1: pt.x,
        y1: pt.y,
        color,
        size: brushSize,
        tool,
        strokeId: activeStrokeIdRef.current,
      };
      previewShapeRef.current = preview;
      renderCanvas(preview);
    }
  };

  const finishInteraction = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (isPanningRef.current) {
      isPanningRef.current = false;
      setIsPanning(false);
      panStartRef.current = null;
      return;
    }

    if (!isDrawingRef.current) return;

    if (
      (tool === 'line' || tool === 'rect' || tool === 'circle') &&
      startNormRef.current
    ) {
      const pt = getArtboardNormalizedPoint(e);
      const shapeStroke: Omit<DrawStroke, 'userId'> = {
        x0: startNormRef.current.x,
        y0: startNormRef.current.y,
        x1: pt.x,
        y1: pt.y,
        color,
        size: brushSize,
        tool,
        strokeId: activeStrokeIdRef.current,
      };
      previewShapeRef.current = null;
      onEmitStroke(shapeStroke);
    }

    isDrawingRef.current = false;
    startNormRef.current = null;
    lastNormRef.current = null;
    previewShapeRef.current = null;
  };

  const handleUndoClick = () => {
    if (!canDraw) return;
    const lastId = localStrokeIdsRef.current.pop();
    onUndo(lastId);
  };

  /**
   * Exports the full 3600x2400 virtual artboard as a crisp PNG snapshot.
   */
  const handleDownloadSnapshot = () => {
    const offscreen = document.createElement('canvas');
    offscreen.width = ARTBOARD_WIDTH / 2;
    offscreen.height = ARTBOARD_HEIGHT / 2;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    ctx.scale(0.5, 0.5);
    ctx.fillStyle = PAPER_BG;
    ctx.fillRect(0, 0, ARTBOARD_WIDTH, ARTBOARD_HEIGHT);
    for (const stroke of strokes) {
      drawSingleStroke(ctx, stroke);
    }

    const dataUrl = offscreen.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `cadence-whiteboard-${roomCode.toLowerCase()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const tools: Array<{
    id: WhiteboardActiveTool;
    label: string;
    icon: React.ReactNode;
    allowWhenLocked?: boolean;
  }> = [
    {
      id: 'pan',
      label: 'Hand / Pan (H or Space+Drag)',
      icon: <Hand className="w-3.5 h-3.5" />,
      allowWhenLocked: true,
    },
    { id: 'pen', label: 'Freehand Pen', icon: <Pen className="w-3.5 h-3.5" /> },
    { id: 'highlighter', label: 'Highlighter', icon: <Highlighter className="w-3.5 h-3.5" /> },
    { id: 'line', label: 'Straight Line', icon: <Minus className="w-3.5 h-3.5 -rotate-45" /> },
    { id: 'rect', label: 'Rectangle', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'circle', label: 'Ellipse / Circle', icon: <Circle className="w-3.5 h-3.5" /> },
    { id: 'eraser', label: 'Eraser', icon: <Eraser className="w-3.5 h-3.5" /> },
  ];

  const zoomPercent = Math.round(camera.zoom * 100);
  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : effectivePanMode
    ? 'cursor-grab'
    : 'cursor-crosshair';

  return (
    <div className="flex flex-col w-full h-full rounded-2xl bg-[#1F1C19] border border-[#322C27] overflow-hidden shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)]">
      {/* Sleek Compact Drafting Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 bg-[#1A1714] border-b border-[#2D2722] shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tool Selector */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#12100E] border border-[#2C2621]">
            {tools.map((item) => {
              const isSelected =
                item.id === 'pan' ? effectivePanMode && tool === 'pan' : tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!canDraw && !item.allowWhenLocked}
                  onClick={() => setTool(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={isSelected}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-[#D14D28] text-[#FAF7F2] shadow-sm'
                      : 'text-[#B4ABA0] hover:text-[#F4EFE6] hover:bg-[#24201C]'
                  }`}
                >
                  {item.icon}
                </button>
              );
            })}
          </div>

          {/* Warm Studio Color Swatches */}
          <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-[#12100E] border border-[#2C2621]">
            {STUDIO_SWATCHES.map((swatch) => (
              <button
                key={swatch.hex}
                type="button"
                disabled={!canDraw || tool === 'eraser' || tool === 'pan'}
                onClick={() => setColor(swatch.hex)}
                title={swatch.name}
                aria-label={`Color ${swatch.name}`}
                className={`w-4 h-4 rounded-full border-2 transition-transform cursor-pointer disabled:opacity-35 ${
                  color === swatch.hex && tool !== 'eraser' && tool !== 'pan'
                    ? 'scale-110 border-[#F4EFE6] ring-2 ring-[#D14D28]/60'
                    : 'border-[#3B342E] hover:scale-105'
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            ))}
          </div>

          {/* Brush Thickness */}
          <label className="hidden md:flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#12100E] border border-[#2C2621] text-[10px] font-mono text-[#A89F95]">
            <span>{brushSize}px</span>
            <input
              type="range"
              min={2}
              max={24}
              value={brushSize}
              disabled={!canDraw || tool === 'pan'}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              aria-label="Brush thickness"
              className="w-14 accent-[#D14D28] cursor-pointer"
            />
          </label>
        </div>

        {/* Right Controls: Lock, Undo, Clear, Export, Expand Stage, Close */}
        <div className="flex items-center gap-1">
          {locked && !isHost && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#2D231A] border border-[#6E502B] text-[#E6B566] text-[11px] font-mono">
              <Lock className="w-3 h-3" />
              <span>View Only</span>
            </span>
          )}

          {isHost && onToggleLock && (
            <button
              type="button"
              onClick={() => onToggleLock(!locked)}
              title={locked ? 'Unlock whiteboard for everyone' : 'Lock whiteboard to host only'}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                locked
                  ? 'bg-[#352619] border-[#7D582A] text-[#E9BC73]'
                  : 'bg-[#221E1B] hover:bg-[#2B2622] border-[#352F29] text-[#C8C0B4]'
              }`}
            >
              {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              <span className="hidden xl:inline">{locked ? 'Locked' : 'Unlocked'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={!canDraw || strokes.length === 0}
            onClick={handleUndoClick}
            title="Undo last stroke"
            aria-label="Undo last stroke"
            className="p-1.5 rounded-md bg-[#221E1B] hover:bg-[#2B2622] disabled:opacity-35 text-[#D8D0C4] border border-[#352F29] transition-colors cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={!canDraw || strokes.length === 0}
            onClick={onClear}
            title="Clear whiteboard"
            aria-label="Clear whiteboard"
            className="p-1.5 rounded-md bg-[#221E1B] hover:bg-[#3A221B] disabled:opacity-35 text-[#D8D0C4] hover:text-[#F29C84] border border-[#352F29] transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleDownloadSnapshot}
            title="Download full artboard PNG"
            aria-label="Download whiteboard PNG snapshot"
            className="p-1.5 rounded-md bg-[#221E1B] hover:bg-[#2B2622] text-[#D8D0C4] border border-[#352F29] transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={isExpanded ? 'Show side filmstrip' : 'Expand whiteboard to full stage'}
              aria-label={isExpanded ? 'Show side filmstrip' : 'Expand whiteboard to full stage'}
              className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                isExpanded
                  ? 'bg-[#D14D28] border-[#E46B48] text-[#FAF7F2]'
                  : 'bg-[#221E1B] hover:bg-[#2B2622] border-[#352F29] text-[#D8D0C4]'
              }`}
            >
              {isExpanded ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            title="Close whiteboard"
            aria-label="Close whiteboard"
            className="p-1.5 rounded-md bg-[#221E1B] hover:bg-[#2E2823] text-[#A89F95] hover:text-[#F4EFE6] border border-[#352F29] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Infinite-Feel 3600x2400 Pannable & Zoomable Drafting Viewport */}
      <div
        ref={containerRef}
        className="relative flex-1 w-full min-h-[200px] sm:min-h-[300px] bg-[#221E1B] overflow-hidden"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishInteraction}
          onPointerCancel={finishInteraction}
          onAuxClick={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          className={`block w-full h-full touch-none ${cursorClass}`}
          aria-label="Collaborative Studio Whiteboard Canvas"
        />

        {/* Empty-Canvas Subtle Guide */}
        {strokes.length === 0 && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 max-w-[calc(100%-2rem)] text-center px-3.5 py-1.5 rounded-2xl bg-[#191614]/88 border border-[#352F29] text-[11px] font-mono text-[#D6CEC2] shadow-md backdrop-blur-sm">
            {canDraw
              ? 'Whiteboard is empty — select a tool above to begin drawing'
              : 'Whiteboard is empty and locked by host — view-only mode'}
          </div>
        )}

        {/* Tactile Bottom-Left Zoom & Fit Controls */}
        <div className="absolute bottom-3 left-3 flex items-center gap-1 px-1.5 py-1 rounded-xl bg-[#161412]/92 border border-[#352F29] shadow-lg backdrop-blur-md text-[#E8E0D4] z-10">
          <button
            type="button"
            onClick={() => handleZoomStep(-0.15)}
            disabled={camera.zoom <= MIN_ZOOM + 0.01}
            title="Zoom out"
            aria-label="Zoom out"
            className="p-1.5 rounded-lg hover:bg-[#28231E] disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleReset100}
            title="Reset to 100% zoom"
            className="px-2 py-1 rounded-lg hover:bg-[#28231E] text-[11px] font-mono min-w-[48px] text-center transition-colors cursor-pointer"
          >
            {zoomPercent}%
          </button>

          <button
            type="button"
            onClick={() => handleZoomStep(0.15)}
            disabled={camera.zoom >= MAX_ZOOM - 0.01}
            title="Zoom in"
            aria-label="Zoom in"
            className="p-1.5 rounded-lg hover:bg-[#28231E] disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-[#342E28] mx-0.5" />

          <button
            type="button"
            onClick={handleFitCenter}
            title="Fit entire 3600×2400 board to view"
            aria-label="Fit whiteboard to screen"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[#28231E] text-[11px] font-mono text-[#C8C0B4] hover:text-[#F4EFE6] transition-colors cursor-pointer"
          >
            <Scan className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Fit</span>
          </button>
        </div>

        {/* Bottom-Right Subtle Pan Hint */}
        <div className="pointer-events-none hidden sm:flex items-center gap-2 absolute bottom-3 right-3 px-2.5 py-1 rounded-lg bg-[#161412]/80 border border-[#2F2A25] text-[10px] font-mono text-[#9A9086]">
          <span>3600 × 2400</span>
          <span>·</span>
          <span>{effectivePanMode ? 'Pan Mode' : 'Space + Drag to Pan'}</span>
        </div>
      </div>
    </div>
  );
};
