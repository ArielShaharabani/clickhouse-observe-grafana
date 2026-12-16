/**
 * Table sparkline (Kibana's SparkPlot in APM tables): Grafana's own Sparkline, so it draws like a
 * Grafana table sparkline cell. Empty buckets are gaps, not zeros.
 */
import React, { useMemo } from 'react';
import { css } from '@emotion/css';
import { FieldColorModeId, FieldSparkline, FieldType } from '@grafana/data';
import { Sparkline, useTheme2 } from '@grafana/ui';

interface Props {
  times: number[];
  values: Array<number | null>;
  /** Series colour; defaults to the theme's primary text-ish blue used by Observe charts. */
  color?: string;
  width?: number;
  height?: number;
}

export const SPARK_WIDTH = 96;
export const SPARK_HEIGHT = 24;
/** Narrower sparkline for tables with several metric columns, so they fit a 1280 px page without scrolling. */
export const SPARK_COMPACT_WIDTH = 72;

export function Spark({ times, values, color, width = SPARK_WIDTH, height = SPARK_HEIGHT }: Props) {
  const theme = useTheme2();
  const fill = color ?? theme.visualization.getColorByName('blue');
  // Grafana's Sparkline reads each field's precomputed range (state.range), like the table panel
  // sets it before drawing a sparkline cell.
  const sparkline = useMemo<FieldSparkline>(
    () => ({
      x: { name: 'time', type: FieldType.time, values: times, config: {}, state: { range: rangeOf(times) } },
      y: {
        name: 'value',
        type: FieldType.number,
        values,
        config: { color: { mode: FieldColorModeId.Fixed, fixedColor: fill } },
        state: { range: rangeOf(values) },
      },
    }),
    [times, values, fill]
  );
  if (values.every((v) => v === null)) {
    return <span className={css({ display: 'inline-block', width, height })} />;
  }
  return (
    <Sparkline
      width={width}
      height={height}
      sparkline={sparkline}
      theme={theme}
      config={{ custom: { lineWidth: 1, fillOpacity: 16, spanNulls: false } }}
    />
  );
}

/** Min / max / delta of the non-null values; a flat series gets a delta of 1 so it draws mid-height. */
function rangeOf(values: Array<number | null>): { min: number; max: number; delta: number } {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (nums.length === 0) {
    return { min: 0, max: 1, delta: 1 };
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return { min, max, delta: max - min || 1 };
}
