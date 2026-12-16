/**
 * Latency distribution (APM-TXN-07): histogram of the group's transactions on log-spaced latency
 * bins and a log count axis, all and failed series, a `Current sample` marker and the `95p` marker.
 * Click and drag selects a latency range (emitted in microseconds) that filters the trace samples.
 *
 * Custom SVG on purpose: Grafana's panels have no range selection on a categorical or log latency
 * axis, and the bins already are log-spaced so the axis is just the bin index.
 */
import React, { useEffect, useRef, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Badge, Icon, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import { LatencyDistribution as Distribution } from '../contracts/transaction';
import { formatDuration } from '../format';
import { logY, niceMax, positionOfMs, selectionMicros } from './distributionScale';

interface Props {
  data: Distribution | undefined;
  loading: boolean;
  /** Duration of the displayed sample, ms. */
  currentSampleMs?: number;
  /** Selected range in microseconds. */
  selection?: { fromUs: number; toUs: number };
  onSelect: (range: { fromUs: number; toUs: number } | undefined) => void;
}

const HEIGHT = 200;
const MARGIN = { left: 44, right: 10, top: 14, bottom: 26 };
const MIN_DRAG_PX = 3;
const X_TICKS = 6;
const HELP = 'Distribution of the transactions of this group by latency. Both axes are logarithmic. Click and drag to pick the trace samples from a latency range.';

export function LatencyDistribution({ data, loading, currentSampleMs, selection, onSelect }: Props) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const wrapRef = useRef<HTMLDivElement>(null);
  const width = useWidth(wrapRef);
  const [drag, setDrag] = useState<{ a: number; b: number } | undefined>();
  const [hover, setHover] = useState<number | undefined>();

  useEffect(() => {
    if (!drag) {
      return undefined;
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrag(undefined);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drag]);

  const bins = data?.bins ?? [];
  const plotW = Math.max(10, width - MARGIN.left - MARGIN.right);
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const xOf = (pos: number) => MARGIN.left + (pos / Math.max(1, bins.length)) * plotW;
  const yOf = (count: number) => MARGIN.top + plotH * (1 - logY(count, maxCount));
  const positionAt = (clientX: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    const x = clientX - (rect?.left ?? 0) - MARGIN.left;
    return Math.min(bins.length, Math.max(0, (x / plotW) * bins.length));
  };
  const dragPx = drag ? Math.abs(xOf(drag.b) - xOf(drag.a)) : 0;

  const finish = () => {
    if (drag && dragPx >= MIN_DRAG_PX) {
      onSelect(selectionMicros(bins, drag.a, drag.b));
    }
    setDrag(undefined);
  };
  const shown = drag && dragPx >= MIN_DRAG_PX ? selectionMicros(bins, drag.a, drag.b) : selection;
  const barW = plotW / Math.max(1, bins.length);
  const top = niceMax(maxCount);
  const yTicks = Array.from({ length: Math.round(Math.log10(top)) + 1 }, (_, i) => Math.pow(10, i));
  const xTicks = bins.length === 0 ? [] : Array.from({ length: X_TICKS }, (_, i) => Math.round((i / (X_TICKS - 1)) * (bins.length - 1)));
  const hovered = hover !== undefined ? bins[hover] : undefined;

  return (
    <div className={styles.panel} data-testid="apm-latency-distribution">
      <div className={styles.header}>
        <h3 className={styles.title}>Latency distribution</h3>
        <Tooltip content={HELP}>
          <Icon name="info-circle" size="sm" className={styles.info} aria-label={HELP} />
        </Tooltip>
        {data && <span className={styles.subtitle}>{data.total.toLocaleString('en-US')} total transactions</span>}
        <div className={styles.right}>
          {selection ? (
            <Badge
              color="blue"
              icon="times"
              text={`Selection: ${formatDuration(selection.fromUs / 1000)} - ${formatDuration(selection.toUs / 1000)}`}
              className={styles.badge}
              onClick={() => onSelect(undefined)}
              data-testid="apm-distribution-selection"
              aria-label="Clear the latency selection"
              role="button"
            />
          ) : (
            <span className={styles.hint}>Click and drag to select a range</span>
          )}
        </div>
      </div>
      <div ref={wrapRef} className={loading ? styles.stale : undefined}>
        {data && data.total === 0 ? (
          <div className={styles.empty}>No transactions in this time range</div>
        ) : (
          <svg
            width="100%"
            height={HEIGHT}
            role="img"
            aria-label="Latency distribution histogram"
            className={styles.svg}
            onMouseDown={(e) => bins.length > 0 && setDrag({ a: positionAt(e.clientX), b: positionAt(e.clientX) })}
            onMouseMove={(e) => {
              const p = positionAt(e.clientX);
              setHover(Math.min(bins.length - 1, Math.floor(p)));
              if (drag) {
                setDrag({ ...drag, b: p });
              }
            }}
            onMouseUp={finish}
            onMouseLeave={() => {
              setHover(undefined);
              setDrag(undefined);
            }}
          >
            {yTicks.map((t) => (
              <g key={t}>
                <line x1={MARGIN.left} x2={MARGIN.left + plotW} y1={yOf(t)} y2={yOf(t)} stroke={theme.colors.border.weak} />
                <text x={MARGIN.left - 6} y={yOf(t) + 4} textAnchor="end" className={styles.tick}>
                  {t.toLocaleString('en-US')}
                </text>
              </g>
            ))}
            {bins.map((b, i) => (
              <g key={i}>
                {b.count > 0 && (
                  <rect x={xOf(i)} width={Math.max(1, barW - 0.5)} y={yOf(b.count)} height={yOf(0) - yOf(b.count)} fill={theme.visualization.getColorByName('blue')} opacity={0.75} />
                )}
                {b.failed > 0 && (
                  <rect x={xOf(i)} width={Math.max(1, barW - 0.5)} y={yOf(b.failed)} height={yOf(0) - yOf(b.failed)} fill={theme.visualization.getColorByName('red')} opacity={0.85} />
                )}
              </g>
            ))}
            {xTicks.map((i) => (
              <text key={i} x={xOf(i + 0.5)} y={HEIGHT - 8} textAnchor="middle" className={styles.tick}>
                {formatDuration(bins[i].fromMs)}
              </text>
            ))}
            {shown && (
              <rect
                data-testid="apm-distribution-range"
                x={xOf(positionOfMs(bins, shown.fromUs / 1000))}
                width={Math.max(1, xOf(positionOfMs(bins, shown.toUs / 1000)) - xOf(positionOfMs(bins, shown.fromUs / 1000)))}
                y={MARGIN.top}
                height={plotH}
                fill={theme.colors.text.primary}
                opacity={0.12}
              />
            )}
            {data && marker(xOf(positionOfMs(bins, data.p95Ms)), '95p', theme.colors.text.primary, styles.markerLabel, plotH)}
            {currentSampleMs !== undefined &&
              marker(xOf(positionOfMs(bins, currentSampleMs)), 'Current sample', theme.visualization.getColorByName('green'), styles.markerLabel, plotH)}
          </svg>
        )}
        {hovered && (
          <div className={styles.legend} data-testid="apm-distribution-hover">
            {formatDuration(hovered.fromMs)}: All transactions {hovered.count}, Failed transactions {hovered.failed}
          </div>
        )}
        <div className={styles.keys}>
          <span>
            <i className={styles.swatch} style={{ background: theme.visualization.getColorByName('blue') }} /> All transactions
          </span>
          <span>
            <i className={styles.swatch} style={{ background: theme.visualization.getColorByName('red') }} /> Failed transactions
          </span>
        </div>
      </div>
    </div>
  );

  function marker(x: number, label: string, color: string, labelClass: string, plotHeight: number) {
    return (
      <g key={label}>
        <line x1={x} x2={x} y1={MARGIN.top} y2={MARGIN.top + plotHeight} stroke={color} strokeWidth={1.5} strokeDasharray={label === '95p' ? '4 3' : undefined} />
        <text x={x + 3} y={MARGIN.top + 10} className={labelClass} fill={color}>
          {label}
        </text>
      </g>
    );
  }
}

/** Width of an element, following resizes. */
function useWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

const getStyles = (theme: GrafanaTheme2) => ({
  panel: css`
    padding: ${theme.spacing(1, 1.5)};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.primary};
  `,
  header: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    margin-bottom: ${theme.spacing(1)};
  `,
  title: css`
    margin: 0;
    font-size: ${theme.typography.h6.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  info: css`
    color: ${theme.colors.text.secondary};
  `,
  subtitle: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  right: css`
    margin-left: auto;
  `,
  hint: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  badge: css`
    cursor: pointer;
  `,
  svg: css`
    display: block;
    cursor: crosshair;
    user-select: none;
  `,
  tick: css`
    fill: ${theme.colors.text.secondary};
    font-size: 10px;
  `,
  markerLabel: css`
    font-size: 10px;
  `,
  legend: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    color: ${theme.colors.text.secondary};
  `,
  keys: css`
    display: flex;
    gap: ${theme.spacing(2)};
    font-size: ${theme.typography.bodySmall.fontSize};
    color: ${theme.colors.text.secondary};
  `,
  swatch: css`
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: ${theme.spacing(0.5)};
    border-radius: 2px;
  `,
  stale: css`
    opacity: 0.6;
    transition: opacity 0.2s;
  `,
  empty: css`
    padding: ${theme.spacing(4)};
    text-align: center;
    color: ${theme.colors.text.secondary};
  `,
});
