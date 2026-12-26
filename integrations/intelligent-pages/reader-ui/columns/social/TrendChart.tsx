import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  formatCompactCount,
  formatCount,
  formatRate,
  formatShortDate,
  formatSignedDelta,
} from "./analytics";
import { PLATFORM_MAP } from "./platforms";
import type { ChartViewMode, DailyPoint } from "./types";

export interface TrendChartProps {
  readonly points: readonly DailyPoint[];
  readonly viewMode: ChartViewMode;
  readonly selectedDate: string;
  readonly onSelectDate: (date: string) => void;
  readonly accentColor: string;
  readonly activePlatformCount: number;
  readonly publicationDays?: ReadonlySet<string>;
}

interface ScaleBounds {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly number[];
}

function computeTotalScale(values: readonly number[]): ScaleBounds {
  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    return { min: 0, max: 10, ticks: [0, 5, 10] };
  }

  if (minVal === maxVal) {
    if (maxVal === 0) {
      return { min: 0, max: 10, ticks: [0, 5, 10] };
    }
    const pad = Math.max(1, Math.ceil(maxVal * 0.1));
    const low = Math.max(0, minVal - pad);
    const high = maxVal + pad;
    return { min: low, max: high, ticks: [low, maxVal, high] };
  }

  const span = maxVal - minVal;
  const pad = Math.max(1, span * 0.12);
  const low = Math.max(0, Math.floor(minVal - pad));
  const high = Math.ceil(maxVal + pad);
  const step = (high - low) / 4;
  return {
    min: low,
    max: high,
    ticks: [
      low,
      Math.round(low + step),
      Math.round(low + step * 2),
      Math.round(low + step * 3),
      high,
    ],
  };
}

function computeBarTotalScale(values: readonly number[]): ScaleBounds {
  let maxVal = 0;
  for (const v of values) {
    if (v > maxVal) maxVal = v;
  }
  const high = maxVal <= 0 ? 10 : Math.ceil(maxVal * 1.12);
  return {
    min: 0,
    max: high,
    ticks: [
      0,
      Math.round(high * 0.25),
      Math.round(high * 0.5),
      Math.round(high * 0.75),
      high,
    ],
  };
}

function computeDeltaScale(values: readonly number[]): ScaleBounds {
  let minVal = 0;
  let maxVal = 0;
  for (const v of values) {
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (minVal === 0 && maxVal === 0) {
    return { min: -5, max: 5, ticks: [-5, 0, 5] };
  }
  const maxAbs = Math.max(Math.abs(minVal), Math.abs(maxVal));
  const pad = Math.max(1, Math.ceil(maxAbs * 0.15));
  const low = minVal < 0 ? Math.floor(minVal - pad) : 0;
  const high = maxVal > 0 ? Math.ceil(maxVal + pad) : 0;
  const ticks: number[] = [];
  if (low < 0) ticks.push(low);
  ticks.push(0);
  if (high > 0) ticks.push(high);
  return { min: low, max: high, ticks };
}

function getTickIndices(count: number): Set<number> {
  const result = new Set<number>();
  if (count <= 0) {
    return result;
  }
  if (count <= 8) {
    for (let i = 0; i < count; i += 1) {
      result.add(i);
    }
    return result;
  }
  const desired = 6;
  result.add(0);
  result.add(count - 1);
  for (let k = 1; k < desired - 1; k += 1) {
    const idx = Math.round((k * (count - 1)) / (desired - 1));
    result.add(idx);
  }
  return result;
}

const CHART_WIDTH = 860;
const PAD_LEFT = 66;
const PAD_RIGHT = 20;
const PAD_TOP = 18;
const PAD_BOTTOM = 30;

export function TrendChart({
  points,
  viewMode,
  selectedDate,
  onSelectDate,
  accentColor,
  activePlatformCount,
  publicationDays,
}: TrendChartProps): ReactElement {
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const validTotals = useMemo(
    () =>
      points
        .map((p) => p.total)
        .filter((v): v is number => v !== null),
    [points],
  );

  const validDeltas = useMemo(
    () =>
      points
        .map((p) => p.dailyDelta)
        .filter((v): v is number => v !== null),
    [points],
  );

  const lineScale = useMemo(
    () => computeTotalScale(validTotals),
    [validTotals],
  );

  const barScale = useMemo(
    () => computeBarTotalScale(validTotals),
    [validTotals],
  );

  const deltaScale = useMemo(
    () => computeDeltaScale(validDeltas),
    [validDeltas],
  );

  const tickIndices = useMemo(
    () => getTickIndices(points.length),
    [points.length],
  );

  const inspectedPoint = useMemo(() => {
    const targetDate = hoveredDate ?? selectedDate;
    return (
      points.find((p) => p.date === targetDate) ??
      points[points.length - 1] ??
      null
    );
  }, [hoveredDate, points, selectedDate]);

  if (validTotals.length === 0) {
    return (
      <div className="ag-social-fl__chart-empty">
        <p className="ag-social-fl__chart-empty-title">
          所选周期内暂无完整快照，无法绘制连续趋势
        </p>
        <p className="ag-social-fl__chart-empty-desc">
          {activePlatformCount > 1
            ? "当前选择了多个有记录的平台，但没有同一天的完整快照。系统严格不编造缺失总量，可切换到单个平台查看或补录缺失日期快照。"
            : "该时间范围内没有记录快照，点击下方日期或右上角按钮即可填报或导入。"}
        </p>
      </div>
    );
  }

  const plotWidth = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
  const count = points.length;
  const slotWidth = count > 0 ? plotWidth / count : plotWidth;
  const getX = (index: number): number =>
    count <= 1
      ? PAD_LEFT + plotWidth / 2
      : PAD_LEFT + slotWidth * index + slotWidth / 2;

  const mainHeight = viewMode === "combo" ? 210 : 270;
  const mainPlotHeight = mainHeight - PAD_TOP - PAD_BOTTOM;

  const mainScale = viewMode === "bar" ? barScale : lineScale;
  const getMainY = (val: number): number => {
    const span = mainScale.max - mainScale.min || 1;
    return PAD_TOP + mainPlotHeight - ((val - mainScale.min) / span) * mainPlotHeight;
  };

  // Build contiguous line segments — strictly breaking on null (missing snapshot)
  const lineSegments: Array<Array<{ readonly x: number; readonly y: number; readonly index: number }>> = [];
  let currentSegment: Array<{ readonly x: number; readonly y: number; readonly index: number }> = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (pt !== undefined && pt.total !== null) {
      currentSegment.push({ x: getX(i), y: getMainY(pt.total), index: i });
    } else if (currentSegment.length > 0) {
      lineSegments.push(currentSegment);
      currentSegment = [];
    }
  }
  if (currentSegment.length > 0) {
    lineSegments.push(currentSegment);
  }

  const deltaHeight = 136;
  const deltaPadTop = 14;
  const deltaPadBottom = 28;
  const deltaPlotHeight = deltaHeight - deltaPadTop - deltaPadBottom;
  const getDeltaY = (val: number): number => {
    const span = deltaScale.max - deltaScale.min || 1;
    return (
      deltaPadTop +
      deltaPlotHeight -
      ((val - deltaScale.min) / span) * deltaPlotHeight
    );
  };
  const zeroY = getDeltaY(0);

  const barWidth = Math.max(3, Math.min(26, slotWidth * 0.62));
  const showDotRadius = count <= 14 ? 4 : count <= 35 ? 3 : 2.2;

  return (
    <div
      className="ag-social-fl__chart-body"
      onMouseLeave={() => setHoveredDate(null)}
    >
      {inspectedPoint !== null && (
        <div className="ag-social-fl__chart-inspect" aria-live="polite">
          <div className="ag-social-fl__chart-inspect-left">
            <span className="ag-social-fl__chart-inspect-date">
              {inspectedPoint.date}{publicationDays?.has(inspectedPoint.date) && ' · 有发布'}
            </span>
            {inspectedPoint.isComplete ? (
              <span className="ag-social-fl__badge ag-social-fl__badge--ok">
                完整快照
              </span>
            ) : inspectedPoint.presentPlatforms.length > 0 ? (
              <span className="ag-social-fl__badge ag-social-fl__badge--warn">
                部分平台缺失（不合并总量）
              </span>
            ) : (
              <span className="ag-social-fl__badge ag-social-fl__badge--muted">
                无快照断点
              </span>
            )}
          </div>
          <div className="ag-social-fl__chart-inspect-metrics">
            <span>
              粉丝总量：
              <strong>{formatCount(inspectedPoint.total)}</strong>
            </span>
            <span>
              日净增：
              <strong
                className={
                  inspectedPoint.dailyDelta === null
                    ? ""
                    : inspectedPoint.dailyDelta > 0
                      ? "ag-social-fl__num--up"
                      : inspectedPoint.dailyDelta < 0
                        ? "ag-social-fl__num--down"
                        : ""
                }
              >
                {formatSignedDelta(inspectedPoint.dailyDelta)}
              </strong>
            </span>
            <span>
              日增长率：
              <strong>{formatRate(inspectedPoint.dailyGrowthRate)}</strong>
            </span>
            {!inspectedPoint.isComplete &&
              inspectedPoint.missingActivePlatforms.length > 0 && (
                <span className="ag-social-fl__chart-inspect-missing">
                  缺失：
                  {inspectedPoint.missingActivePlatforms
                    .map((id) => PLATFORM_MAP[id].name)
                    .join("、")}
                </span>
              )}
          </div>
        </div>
      )}

      <div className="ag-social-fl__svg-wrap">
        <div className="ag-social-fl__chart-subtitle">
          <span>
            {viewMode === "bar" ? "粉丝总量（柱状图）" : "粉丝总量（折线图）"}
          </span>
          <span className="ag-social-fl__chart-legend">
            <span className="ag-social-fl__legend-item">
              <span
                className="ag-social-fl__legend-swatch"
                style={{ backgroundColor: accentColor }}
              />
              有完整快照
            </span>
            <span className="ag-social-fl__legend-item">
              <span className="ag-social-fl__legend-gap" />
              无快照断点（不补齐）
            </span>
          </span>
        </div>

        <svg
          className="ag-social-fl__svg"
          viewBox={`0 0 ${CHART_WIDTH} ${mainHeight}`}
          role="group"
          aria-label="粉丝总量趋势图"
        >
          {/* Horizontal grid lines & Y axis labels */}
          {mainScale.ticks.map((tick, idx) => {
            const y = getMainY(tick);
            return (
              <g key={`y-${idx}-${tick}`}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={CHART_WIDTH - PAD_RIGHT}
                  y2={y}
                  className="ag-social-fl__grid-line"
                />
                <text
                  x={PAD_LEFT - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="ag-social-fl__axis-text"
                >
                  {formatCompactCount(tick)}
                </text>
              </g>
            );
          })}

          {/* Missing-date vertical dashed gap indicators */}
          {points.map((pt, i) => {
            if (pt.total !== null) {
              return null;
            }
            const x = getX(i);
            return (
              <line
                key={`gap-${pt.date}`}
                x1={x}
                y1={PAD_TOP}
                x2={x}
                y2={PAD_TOP + mainPlotHeight}
                className="ag-social-fl__gap-line"
              />
            );
          })}

          {/* Selected / hovered highlight guide */}
          {points.map((pt, i) => {
            const isSelected = pt.date === selectedDate;
            const isHovered = pt.date === hoveredDate;
            if (!isSelected && !isHovered) {
              return null;
            }
            const x = getX(i);
            return (
              <line
                key={`guide-${pt.date}`}
                x1={x}
                y1={PAD_TOP}
                x2={x}
                y2={PAD_TOP + mainPlotHeight}
                className={
                  isSelected
                    ? "ag-social-fl__guide-line ag-social-fl__guide-line--selected"
                    : "ag-social-fl__guide-line"
                }
              />
            );
          })}

          {/* Main data rendering: either Bar or Line */}
          {viewMode === "bar" ? (
            <g>
              {points.map((pt, i) => {
                if (pt.total === null) {
                  return null;
                }
                const x = getX(i) - barWidth / 2;
                const y = getMainY(pt.total);
                const h = Math.max(2, PAD_TOP + mainPlotHeight - y);
                const isSelected = pt.date === selectedDate;
                return (
                  <rect
                    key={`bar-${pt.date}`}
                    x={x}
                    y={y}
                    width={barWidth}
                    height={h}
                    rx={2}
                    fill={accentColor}
                    fillOpacity={isSelected ? 1 : 0.78}
                    stroke={isSelected ? "var(--color-token-text-primary, #111827)" : "none"}
                    strokeWidth={isSelected ? 1.5 : 0}
                  />
                );
              })}
            </g>
          ) : (
            <g>
              {/* Broken line segments (never bridge missing dates) */}
              {lineSegments.map((seg, segIdx) => {
                if (seg.length < 2) {
                  return null;
                }
                const pathData = seg
                  .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
                  .join(" ");
                return (
                  <path
                    key={`seg-${segIdx}`}
                    d={pathData}
                    fill="none"
                    stroke={accentColor}
                    strokeWidth={2.25}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}

              {/* Valid data points (renders isolated single points clearly) */}
              {points.map((pt, i) => {
                if (pt.total === null) {
                  return null;
                }
                const cx = getX(i);
                const cy = getMainY(pt.total);
                const isSelected = pt.date === selectedDate;
                const isHovered = pt.date === hoveredDate;
                const isIsolated =
                  (points[i - 1]?.total ?? null) === null &&
                  (points[i + 1]?.total ?? null) === null;
                const r =
                  isSelected || isHovered
                    ? showDotRadius + 2
                    : isIsolated
                      ? Math.max(3.5, showDotRadius)
                      : showDotRadius;
                return (
                  <circle
                    key={`pt-${pt.date}`}
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={accentColor}
                    stroke="var(--color-token-main-surface-secondary, #ffffff)"
                    strokeWidth={isSelected || isHovered ? 2 : 1.2}
                  />
                );
              })}
            </g>
          )}

          {/* X axis labels */}
          {points.map((pt, i) => {
            if (!tickIndices.has(i)) {
              return null;
            }
            const x = getX(i);
            return (
              <text
                key={`x-${pt.date}`}
                x={x}
                y={mainHeight - 8}
                textAnchor="middle"
                className="ag-social-fl__axis-text"
              >
                {formatShortDate(pt.date)}
              </text>
            );
          })}

          {points.map((pt,i)=>publicationDays?.has(pt.date) && <circle key={'post-'+pt.date}
            cx={getX(i)} cy={PAD_TOP-7} r={4} fill="var(--color-token-link)" />)}
          {/* Interactive hit targets for every date */}
          {points.map((pt, i) => {
            const x = PAD_LEFT + i * slotWidth;
            return (
              <rect
                key={`hit-${pt.date}`}
                role="button"
                aria-label={pt.date + (publicationDays?.has(pt.date) ? ' 有发布' : '') + ' 粉丝 ' + formatCount(pt.total)}
                tabIndex={publicationDays?.has(pt.date) || pt.date===selectedDate ? 0 : -1}
                onKeyDown={e=>{ if (e.key==='Enter'||e.key===' ') {e.preventDefault();onSelectDate(pt.date)} }}
                x={x}
                y={0}
                width={slotWidth}
                height={mainPlotHeight+PAD_TOP}
                fill="transparent"
                className="ag-social-fl__hit-area"
                onMouseEnter={() => setHoveredDate(pt.date)}
                onClick={() => onSelectDate(pt.date)}
              />
            );
          })}
        </svg>
      </div>

      {/* Synchronized Daily Net Change Bar Chart in combo mode */}
      {viewMode === "combo" && (
        <div className="ag-social-fl__svg-wrap ag-social-fl__svg-wrap--delta">
          <div className="ag-social-fl__chart-subtitle">
            <span>日净增（柱状图，仅当相邻两日均有完整快照时计算）</span>
            <span className="ag-social-fl__chart-legend">
              <span className="ag-social-fl__legend-item">
                <span className="ag-social-fl__legend-swatch ag-social-fl__legend-swatch--up" />
                净增长
              </span>
              <span className="ag-social-fl__legend-item">
                <span className="ag-social-fl__legend-swatch ag-social-fl__legend-swatch--down" />
                净减少
              </span>
            </span>
          </div>

          <svg
            className="ag-social-fl__svg"
            viewBox={`0 0 ${CHART_WIDTH} ${deltaHeight}`}
            role="group"
            aria-label="每日粉丝净增柱状图"
          >
            {deltaScale.ticks.map((tick, idx) => {
              const y = getDeltaY(tick);
              return (
                <g key={`dy-${idx}-${tick}`}>
                  <line
                    x1={PAD_LEFT}
                    y1={y}
                    x2={CHART_WIDTH - PAD_RIGHT}
                    y2={y}
                    className={
                      tick === 0
                        ? "ag-social-fl__zero-line"
                        : "ag-social-fl__grid-line"
                    }
                  />
                  <text
                    x={PAD_LEFT - 10}
                    y={y + 4}
                    textAnchor="end"
                    className="ag-social-fl__axis-text"
                  >
                    {tick > 0 ? `+${formatCompactCount(tick)}` : formatCompactCount(tick)}
                  </text>
                </g>
              );
            })}

            {points.map((pt, i) => {
              const isSelected = pt.date === selectedDate;
              const isHovered = pt.date === hoveredDate;
              if (!isSelected && !isHovered) {
                return null;
              }
              const x = getX(i);
              return (
                <line
                  key={`dguide-${pt.date}`}
                  x1={x}
                  y1={deltaPadTop}
                  x2={x}
                  y2={deltaPadTop + deltaPlotHeight}
                  className={
                    isSelected
                      ? "ag-social-fl__guide-line ag-social-fl__guide-line--selected"
                      : "ag-social-fl__guide-line"
                  }
                />
              );
            })}

            {points.map((pt, i) => {
              if (pt.dailyDelta === null) {
                return null;
              }
              const x = getX(i) - barWidth / 2;
              const valY = getDeltaY(pt.dailyDelta);
              const isSelected = pt.date === selectedDate;

              if (pt.dailyDelta === 0) {
                return (
                  <rect
                    key={`dbar-${pt.date}`}
                    x={x}
                    y={zeroY - 1}
                    width={barWidth}
                    height={2}
                    className="ag-social-fl__delta-bar--flat"
                  />
                );
              }

              const y = pt.dailyDelta > 0 ? valY : zeroY;
              const h = Math.max(2, Math.abs(valY - zeroY));
              return (
                <rect
                  key={`dbar-${pt.date}`}
                  x={x}
                  y={y}
                  width={barWidth}
                  height={h}
                  rx={1.5}
                  className={
                    pt.dailyDelta > 0
                      ? "ag-social-fl__delta-bar--up"
                      : "ag-social-fl__delta-bar--down"
                  }
                  fillOpacity={isSelected ? 1 : 0.8}
                />
              );
            })}

            {points.map((pt, i) => {
              if (!tickIndices.has(i)) {
                return null;
              }
              const x = getX(i);
              return (
                <text
                  key={`dx-${pt.date}`}
                  x={x}
                  y={deltaHeight - 8}
                  textAnchor="middle"
                  className="ag-social-fl__axis-text"
                >
                  {formatShortDate(pt.date)}
                </text>
              );
            })}

            {points.map((pt, i) => {
              const x = PAD_LEFT + i * slotWidth;
              return (
                <rect
                  key={`dhit-${pt.date}`}
                  x={x}
                  y={deltaPadTop}
                  width={slotWidth}
                  height={deltaPlotHeight}
                  fill="transparent"
                  className="ag-social-fl__hit-area"
                  onMouseEnter={() => setHoveredDate(pt.date)}
                  onClick={() => onSelectDate(pt.date)}
                />
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}
