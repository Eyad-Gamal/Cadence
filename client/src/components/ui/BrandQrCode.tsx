import React, { useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Download, QrCode as QrCodeIcon } from 'lucide-react';

export interface BrandQrCodeProps {
  value: string;
  roomCode: string;
  roomTitle?: string;
  size?: number;
  showDownloadButton?: boolean;
  className?: string;
}

interface QrMatrix {
  size: number;
  data: Uint8Array;
}

function isInFinderPattern(row: number, col: number, count: number): boolean {
  const topLeft = row < 7 && col < 7;
  const topRight = row < 7 && col >= count - 7;
  const bottomLeft = row >= count - 7 && col < 7;
  return topLeft || topRight || bottomLeft;
}

function getLogoCutoutBounds(count: number): { min: number; max: number } {
  // Error Correction Level H tolerates up to 30% occlusion.
  // Keep centered emblem cutout conservatively around ~21% width for instant scanning.
  const cutoutModules = Math.max(5, Math.min(11, Math.round(count * 0.21)));
  const normalizedCutout = cutoutModules % 2 === count % 2 ? cutoutModules : cutoutModules + 1;
  const min = Math.floor((count - normalizedCutout) / 2);
  const max = min + normalizedCutout - 1;
  return { min, max };
}

function isInLogoCutout(row: number, col: number, bounds: { min: number; max: number }): boolean {
  return row >= bounds.min && row <= bounds.max && col >= bounds.min && col <= bounds.max;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function renderBrandedQrPng(matrix: QrMatrix, roomCode: string, roomTitle?: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1240;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  // Warm architectural paper backdrop
  ctx.fillStyle = '#F6F3EC';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer card frame
  drawRoundedRect(ctx, 36, 36, 952, 1168, 40);
  ctx.fillStyle = '#FBF9F4';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#DDD6C7';
  ctx.stroke();

  // Subtle architectural header strip
  ctx.fillStyle = '#D14D28';
  ctx.beginPath();
  ctx.arc(104, 112, 8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#57534E';
  ctx.font = '600 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('CADENCE STUDIO · ENCRYPTED INVITE', 128, 113);

  // Subtle top hairline
  ctx.strokeStyle = '#E6DFD1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(88, 162);
  ctx.lineTo(936, 162);
  ctx.stroke();

  // QR Surface Card
  const qrBoxX = 112;
  const qrBoxY = 204;
  const qrBoxSize = 800;
  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 32);
  ctx.fillStyle = '#F6F3EC';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#DDD6C7';
  ctx.stroke();

  const quietPad = 56;
  const gridSize = qrBoxSize - quietPad * 2;
  const count = matrix.size;
  const cell = gridSize / count;
  const originX = qrBoxX + quietPad;
  const originY = qrBoxY + quietPad;
  const cutout = getLogoCutoutBounds(count);

  // Draw rounded data modules
  ctx.fillStyle = '#1C1917';
  const dotRadius = cell * 0.43;
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (isInFinderPattern(r, c, count) || isInLogoCutout(r, c, cutout)) continue;
      if (!matrix.data[r * count + c]) continue;
      const cx = originX + c * cell + cell / 2;
      const cy = originY + r * cell + cell / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Draw 3 sculpted corner finder eyes (charcoal outer + terracotta inner pupil)
  const finderOrigins = [
    [0, 0],
    [0, count - 7],
    [count - 7, 0],
  ];
  for (const [fr, fc] of finderOrigins) {
    const x = originX + fc * cell;
    const y = originY + fr * cell;
    const outerSize = cell * 7;

    drawRoundedRect(ctx, x + cell * 0.45, y + cell * 0.45, outerSize - cell * 0.9, outerSize - cell * 0.9, cell * 1.45);
    ctx.lineWidth = cell * 0.92;
    ctx.strokeStyle = '#1C1917';
    ctx.stroke();

    drawRoundedRect(ctx, x + cell * 2, y + cell * 2, cell * 3, cell * 3, cell * 0.72);
    ctx.fillStyle = '#D14D28';
    ctx.fill();
  }

  // Center Cadence BrandMark emblem with breathing halo
  const emblemModules = cutout.max - cutout.min + 1;
  const haloSize = emblemModules * cell;
  const haloX = originX + cutout.min * cell;
  const haloY = originY + cutout.min * cell;
  drawRoundedRect(ctx, haloX - cell * 0.25, haloY - cell * 0.25, haloSize + cell * 0.5, haloSize + cell * 0.5, haloSize * 0.26);
  ctx.fillStyle = '#F6F3EC';
  ctx.fill();

  const badgePad = haloSize * 0.1;
  const badgeX = haloX + badgePad;
  const badgeY = haloY + badgePad;
  const badgeSize = haloSize - badgePad * 2;
  drawRoundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, badgeSize * 0.22);
  ctx.fillStyle = '#1C1917';
  ctx.fill();

  const cx = badgeX + badgeSize / 2;
  const cy = badgeY + badgeSize / 2;
  // Outer ivory ring
  ctx.strokeStyle = '#F6F3EC';
  ctx.lineWidth = badgeSize * 0.045;
  ctx.beginPath();
  ctx.arc(cx, cy, badgeSize * 0.29, 0, Math.PI * 2);
  ctx.stroke();
  // Terracotta C-arc
  ctx.strokeStyle = '#D14D28';
  ctx.lineWidth = badgeSize * 0.072;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, badgeSize * 0.2, Math.PI * 0.26, Math.PI * 1.74, false);
  ctx.stroke();
  // Ivory node dot
  ctx.fillStyle = '#F6F3EC';
  ctx.beginPath();
  ctx.arc(cx + badgeSize * 0.16, cy, badgeSize * 0.068, 0, Math.PI * 2);
  ctx.fill();

  // Room title + monospace room code caption
  const cleanTitle = (roomTitle || 'Cadence Studio Room').trim();
  const displayTitle = cleanTitle.length > 34 ? `${cleanTitle.slice(0, 33)}…` : cleanTitle;
  ctx.fillStyle = '#1C1917';
  ctx.font = '600 36px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(displayTitle, canvas.width / 2, 1068);

  // Room code badge pill
  const pillW = 320;
  const pillH = 54;
  drawRoundedRect(ctx, (canvas.width - pillW) / 2, 1106, pillW, pillH, 16);
  ctx.fillStyle = '#EFEAE0';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#C9BFA9';
  ctx.stroke();

  ctx.fillStyle = '#1C1917';
  ctx.font = '600 26px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(roomCode.toUpperCase(), canvas.width / 2, 1134);

  return canvas.toDataURL('image/png');
}

export const BrandQrCode: React.FC<BrandQrCodeProps> = ({
  value,
  roomCode,
  roomTitle,
  size = 248,
  showDownloadButton = true,
  className = '',
}) => {
  const [downloaded, setDownloaded] = useState(false);

  const matrix = useMemo<QrMatrix | null>(() => {
    if (!value) return null;
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'H' });
      return {
        size: qr.modules.size,
        data: qr.modules.data,
      };
    } catch {
      return null;
    }
  }, [value]);

  const handleDownloadPng = () => {
    if (!matrix) return;
    try {
      const dataUrl = renderBrandedQrPng(matrix, roomCode, roomTitle);
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `cadence-invite-${roomCode.toLowerCase().replace(/[^a-z0-9-]/g, '')}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setDownloaded(true);
      window.setTimeout(() => setDownloaded(false), 2200);
    } catch {
      // Canvas export unavailable
    }
  };

  if (!matrix) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-2xl border border-[#DDD6C7] bg-[#F6F3EC] p-6 text-[#57534E] ${className}`}
      >
        <QrCodeIcon className="h-10 w-10 mb-2 opacity-60" />
        <span className="font-mono text-xs">QR preview unavailable</span>
      </div>
    );
  }

  const count = matrix.size;
  const quiet = 3;
  const viewBoxSize = count + quiet * 2;
  const cutout = getLogoCutoutBounds(count);
  const emblemModules = cutout.max - cutout.min + 1;

  const finderPositions = [
    { row: 0, col: 0 },
    { row: 0, col: count - 7 },
    { row: count - 7, col: 0 },
  ];

  const dots: { key: string; cx: number; cy: number }[] = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (isInFinderPattern(r, c, count) || isInLogoCutout(r, c, cutout)) continue;
      if (matrix.data[r * count + c]) {
        dots.push({
          key: `${r}-${c}`,
          cx: quiet + c + 0.5,
          cy: quiet + r + 0.5,
        });
      }
    }
  }

  const haloX = quiet + cutout.min - 0.35;
  const haloY = quiet + cutout.min - 0.35;
  const haloSize = emblemModules + 0.7;

  const markInset = haloSize * 0.14;
  const markX = haloX + markInset;
  const markY = haloY + markInset;
  const markSize = haloSize - markInset * 2;

  return (
    <div className={`flex flex-col items-center gap-4 ${className}`}>
      {/* Warm architectural studio QR card (always high-contrast warm paper for instant phone scanning) */}
      <div className="w-full max-w-[300px] rounded-[24px] border border-[#DDD6C7] bg-[#F6F3EC] p-5 shadow-[0_12px_30px_-14px_rgba(28,25,23,0.28)] text-[#1C1917]">
        <div className="mb-3 flex items-center justify-between border-b border-[#E6DFD1] pb-2.5">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#57534E]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#D14D28]" />
            CADENCE INVITE
          </span>
          <span className="font-mono text-[10px] font-medium text-[#78716C]">LEVEL H</span>
        </div>

        <div className="flex items-center justify-center rounded-2xl bg-[#FBF9F4] p-2.5 border border-[#E6DFD1]">
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
            role="img"
            aria-label={`QR code to join Cadence room ${roomCode}`}
            className="h-auto w-full max-w-[248px] block"
          >
            <rect width={viewBoxSize} height={viewBoxSize} fill="#FBF9F4" rx="1.6" />

            {/* Rounded espresso-charcoal data dots */}
            <g fill="#1C1917">
              {dots.map((dot) => (
                <circle key={dot.key} cx={dot.cx} cy={dot.cy} r={0.42} />
              ))}
            </g>

            {/* Sculpted corner finder eyes: charcoal outer frame + terracotta pupil */}
            {finderPositions.map((pos) => {
              const x = quiet + pos.col;
              const y = quiet + pos.row;
              return (
                <g key={`finder-${pos.row}-${pos.col}`}>
                  <rect
                    x={x + 0.45}
                    y={y + 0.45}
                    width={6.1}
                    height={6.1}
                    rx={1.45}
                    fill="none"
                    stroke="#1C1917"
                    strokeWidth={0.92}
                  />
                  <rect
                    x={x + 2}
                    y={y + 2}
                    width={3}
                    height={3}
                    rx={0.72}
                    fill="#D14D28"
                  />
                </g>
              );
            })}

            {/* Centered Cadence BrandMark with paper breathing halo */}
            <rect
              x={haloX}
              y={haloY}
              width={haloSize}
              height={haloSize}
              rx={haloSize * 0.26}
              fill="#FBF9F4"
            />
            <g transform={`translate(${markX}, ${markY}) scale(${markSize / 64})`}>
              <rect width="64" height="64" rx="14" fill="#1C1917" />
              <rect x="3" y="3" width="58" height="58" rx="11" stroke="#3B3530" strokeWidth="1.5" />
              <circle cx="32" cy="32" r="18" stroke="#F6F3EC" strokeWidth="2.8" fill="none" />
              <path
                d="M41.5 23.5A12.5 12.5 0 1 0 41.5 40.5"
                stroke="#D14D28"
                strokeWidth="4.4"
                strokeLinecap="round"
                fill="none"
              />
              <circle cx="42" cy="32" r="4.2" fill="#F6F3EC" />
            </g>
          </svg>
        </div>

        {/* Caption beneath QR */}
        <div className="mt-3.5 text-center space-y-1">
          {roomTitle && (
            <p className="font-display text-sm font-semibold text-[#1C1917] truncate">
              {roomTitle}
            </p>
          )}
          <div className="inline-flex items-center gap-2 rounded-lg border border-[#DDD6C7] bg-[#EFEAE0] px-3 py-1">
            <span className="font-mono text-xs font-semibold tracking-[0.14em] text-[#1C1917]">
              {roomCode.toUpperCase()}
            </span>
          </div>
        </div>
      </div>

      {showDownloadButton && (
        <button
          type="button"
          onClick={handleDownloadPng}
          className="tactile-btn inline-flex items-center justify-center gap-2 rounded-xl border border-[#C9BFA9] bg-[#EFEAE0] px-4 py-2.5 font-mono text-xs font-semibold text-[#1C1917] shadow-tactile-sm hover:bg-[#E6DFD1]"
        >
          {downloaded ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#3D6B59]" />
              <span className="text-[#3D6B59]">Saved PNG Card</span>
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" />
              <span>Download QR Card (PNG)</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};
