import React, { useState } from 'react';
import type { AdminGrowthDay, AdminTrafficBucket } from '../../types';

interface TrafficTelemetryChartProps {
  data: AdminTrafficBucket[];
  windowLabel: '60m' | '24h';
}

export const TrafficTelemetryChart: React.FC<TrafficTelemetryChartProps> = ({
  data,
  windowLabel,
}) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const width = 760;
  const height = 240;
  const pad = { top: 20, right: 18, bottom: 32, left: 42 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const safeData = data.length > 0 ? data : [{ label: '—', requests: 0, errors: 0, socketEvents: 0 }];
  const maxVal = Math.max(
    4,
    ...safeData.map((d) => Math.max(d.requests, d.socketEvents, d.errors))
  );
  const yTicks = [0, Math.round(maxVal / 2), maxVal];

  const stepX = plotW / Math.max(safeData.length, 1);
  const barW = Math.max(3, Math.min(18, stepX * 0.54));

  const getX = (i: number) => pad.left + i * stepX + stepX / 2;
  const getY = (val: number) => pad.top + plotH - (val / maxVal) * plotH;

  const socketPath = safeData
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d.socketEvents).toFixed(1)}`)
    .join(' ');

  const labelStep = Math.max(1, Math.ceil(safeData.length / 8));
  const activeBucket =
    hoverIndex !== null && safeData[hoverIndex] ? safeData[hoverIndex] : null;

  return (
    <div className="space-y-3">
      {/* Legend & live hover readout */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-ink" />
            HTTP Requests
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full bg-sage" />
            Socket Events
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-terracotta" />
            Errors (4xx/5xx)
          </span>
        </div>

        <div className="min-h-[26px] flex items-center">
          {activeBucket ? (
            <div className="inline-flex flex-wrap items-center gap-3 rounded-lg border border-stone-strong bg-ink px-3 py-1 font-mono text-[11px] text-paper shadow-sm">
              <span className="text-[#C8BFAF]">{activeBucket.label}</span>
              <span>REQ {activeBucket.requests}</span>
              <span className="text-[#8AD1B3]">SOCK {activeBucket.socketEvents}</span>
              <span className={activeBucket.errors > 0 ? 'text-[#F68E72]' : 'text-[#C8BFAF]'}>
                ERR {activeBucket.errors}
              </span>
            </div>
          ) : (
            <span className="font-mono text-[11px] text-ink-subtle">
              Hover chart to inspect {windowLabel === '60m' ? 'per-minute' : 'hourly'} buckets
            </span>
          )}
        </div>
      </div>

      {/* Responsive crisp SVG */}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Traffic telemetry over last ${windowLabel}`}
          className="w-full min-w-[520px] h-auto select-none"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {/* Horizontal dashed gridlines */}
          {yTicks.map((tick) => {
            const y = getY(tick);
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="#DDD6C7"
                  strokeDasharray={tick === 0 ? undefined : '3 4'}
                  strokeWidth="1"
                />
                <text
                  x={pad.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#78716C"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Hover vertical guide */}
          {hoverIndex !== null && safeData[hoverIndex] && (
            <line
              x1={getX(hoverIndex)}
              y1={pad.top}
              x2={getX(hoverIndex)}
              y2={pad.top + plotH}
              stroke="#C9BFA9"
              strokeWidth="1.5"
              strokeDasharray="2 2"
            />
          )}

          {/* HTTP Request Bars */}
          {safeData.map((d, i) => {
            const cx = getX(i);
            const barH = Math.max(0, (d.requests / maxVal) * plotH);
            const isHovered = hoverIndex === i;
            return (
              <rect
                key={`req-${i}`}
                x={cx - barW / 2}
                y={pad.top + plotH - barH}
                width={barW}
                height={barH}
                rx="2"
                fill={isHovered ? '#D14D28' : '#1C1917'}
                fillOpacity={isHovered ? 0.92 : 0.78}
              />
            );
          })}

          {/* Socket Events Line */}
          {safeData.length > 1 && (
            <path
              d={socketPath}
              fill="none"
              stroke="#3D6B59"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Socket hover point & Error markers */}
          {safeData.map((d, i) => {
            const cx = getX(i);
            const isHovered = hoverIndex === i;
            return (
              <g key={`pts-${i}`}>
                {isHovered && (
                  <circle
                    cx={cx}
                    cy={getY(d.socketEvents)}
                    r="4"
                    fill="#3D6B59"
                    stroke="#F6F3EC"
                    strokeWidth="2"
                  />
                )}
                {d.errors > 0 && (
                  <circle
                    cx={cx}
                    cy={getY(d.errors)}
                    r={isHovered ? 4.5 : 3.2}
                    fill="#D14D28"
                    stroke="#F6F3EC"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            );
          })}

          {/* X-axis labels */}
          {safeData.map((d, i) => {
            if (i % labelStep !== 0 && i !== safeData.length - 1) return null;
            return (
              <text
                key={`lbl-${i}`}
                x={getX(i)}
                y={height - 10}
                textAnchor="middle"
                fill="#78716C"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {d.label}
              </text>
            );
          })}

          {/* Pointer hit columns */}
          {safeData.map((_, i) => (
            <rect
              key={`hit-${i}`}
              x={pad.left + i * stepX}
              y={pad.top}
              width={stepX}
              height={plotH}
              fill="transparent"
              className="cursor-crosshair"
              onMouseEnter={() => setHoverIndex(i)}
            />
          ))}
        </svg>
      </div>
    </div>
  );
};

interface GrowthBarChartProps {
  days: AdminGrowthDay[];
}

export const GrowthBarChart: React.FC<GrowthBarChartProps> = ({ days }) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const width = 560;
  const height = 220;
  const pad = { top: 20, right: 14, bottom: 30, left: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const safeDays = days.length > 0 ? days : [{ date: '—', signups: 0, rooms: 0 }];
  const maxVal = Math.max(3, ...safeDays.map((d) => Math.max(d.signups, d.rooms)));
  const yTicks = [0, Math.ceil(maxVal / 2), maxVal];

  const groupW = plotW / Math.max(safeDays.length, 1);
  const barW = Math.max(4, Math.min(12, groupW * 0.34));
  const getY = (v: number) => pad.top + plotH - (v / maxVal) * plotH;

  const activeDay = hoverIndex !== null && safeDays[hoverIndex] ? safeDays[hoverIndex] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 font-mono text-[11px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sage" />
            Signups
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-ochre" />
            Rooms Created
          </span>
        </div>

        <div className="min-h-[24px] flex items-center">
          {activeDay ? (
            <div className="inline-flex items-center gap-3 rounded-lg border border-stone-strong bg-ink px-2.5 py-1 font-mono text-[11px] text-paper">
              <span className="text-[#C8BFAF]">{activeDay.date}</span>
              <span className="text-[#8AD1B3]">+{activeDay.signups} users</span>
              <span className="text-[#F1C47B]">+{activeDay.rooms} rooms</span>
            </div>
          ) : (
            <span className="font-mono text-[11px] text-ink-subtle">Last 14 days</span>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="14-day signups and room creation growth"
          className="w-full min-w-[380px] h-auto select-none"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {yTicks.map((tick) => {
            const y = getY(tick);
            return (
              <g key={tick}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="#DDD6C7"
                  strokeDasharray={tick === 0 ? undefined : '3 4'}
                />
                <text
                  x={pad.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#78716C"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {safeDays.map((d, i) => {
            const gx = pad.left + i * groupW + groupW / 2;
            const sH = (d.signups / maxVal) * plotH;
            const rH = (d.rooms / maxVal) * plotH;
            const isHovered = hoverIndex === i;
            const shortDate = d.date.length >= 10 ? d.date.slice(5) : d.date;
            return (
              <g key={`${d.date}-${i}`}>
                {isHovered && (
                  <rect
                    x={pad.left + i * groupW + 2}
                    y={pad.top}
                    width={Math.max(4, groupW - 4)}
                    height={plotH}
                    rx="4"
                    fill="#EFEAE0"
                  />
                )}
                <rect
                  x={gx - barW - 1}
                  y={pad.top + plotH - sH}
                  width={barW}
                  height={Math.max(0, sH)}
                  rx="2"
                  fill="#3D6B59"
                  fillOpacity={isHovered ? 1 : 0.85}
                />
                <rect
                  x={gx + 1}
                  y={pad.top + plotH - rH}
                  width={barW}
                  height={Math.max(0, rH)}
                  rx="2"
                  fill="#C88A2B"
                  fillOpacity={isHovered ? 1 : 0.88}
                />
                {(i % 2 === 0 || i === safeDays.length - 1) && (
                  <text
                    x={gx}
                    y={height - 10}
                    textAnchor="middle"
                    fill="#78716C"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {shortDate}
                  </text>
                )}
                <rect
                  x={pad.left + i * groupW}
                  y={pad.top}
                  width={groupW}
                  height={plotH}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoverIndex(i)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
