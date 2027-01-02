/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import moment from 'moment';
import {
  EuiFlexGroup,
  EuiLoadingChart,
  EuiToolTip,
  tint,
  useEuiTheme,
  useResizeObserver,
} from '@elastic/eui';
import { SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  INVESTIGATION_SEVERITIES,
  type InvestigationSeverity,
  type InvestigationSeverityBucket,
} from '../../../common';
import { type InvestigationsHeatmapFilters, useSeverityBuckets } from './use_severity_buckets';
import {
  HEATMAP_ERROR_TITLE,
  HEATMAP_TITLE,
  LEGEND_ARIA_LABEL,
  LEGEND_LESS,
  LEGEND_MORE,
  cellCountLabel,
  heatmapAriaLabel,
} from './translations';

const GAP_PX = 3;
const LABEL_COL_PX = 64;
const TARGET_CELL_PX = 22;
const MIN_COLUMNS = 6;
const MAX_COLUMNS = 60;
const TICK_COUNT = 5;
const LOADING_HEIGHT_PX = 120;
const DAY_MS = 24 * 60 * 60 * 1000;
const TINT_AMOUNTS = [0.7, 0.45, 0.2];
const SEVERITY_ROWS = [...INVESTIGATION_SEVERITIES].reverse();

/** The table filter change for a clicked cell. */
export interface HeatmapCellFilter {
  severity: InvestigationSeverity;
  createdAfter: string;
  createdBefore: string;
}

export interface HeatmapGrid {
  counts: Record<InvestigationSeverity, number[]>;
  maxCount: number;
  total: number;
}

/** Counts per severity row, in bucket order, plus the largest cell and the total. */
export const toHeatmapGrid = (buckets: InvestigationSeverityBucket[]): HeatmapGrid => {
  const counts = {
    critical: buckets.map(({ counts: { critical } }) => critical),
    high: buckets.map(({ counts: { high } }) => high),
    medium: buckets.map(({ counts: { medium } }) => medium),
    low: buckets.map(({ counts: { low } }) => low),
  };
  const values = Object.values(counts).flat();
  return {
    counts,
    maxCount: Math.max(0, ...values),
    total: values.reduce((sum, value) => sum + value, 0),
  };
};

/** The ramp step for a non-zero count: the share of the largest cell, split into `steps` bands. */
export const toShadeIndex = (count: number, maxCount: number, steps: number): number =>
  Math.min(steps - 1, Math.max(0, Math.ceil((count / Math.max(maxCount, 1)) * steps) - 1));

/**
 * The inclusive created range of a bucket: its start to 1 ms before the next bucket, or the
 * range end for the last bucket.
 */
export const toCellFilter = (
  buckets: InvestigationSeverityBucket[],
  index: number,
  severity: InvestigationSeverity,
  rangeEnd: string
): HeatmapCellFilter => {
  const next = buckets[index + 1];
  return {
    severity,
    createdAfter: buckets[index].start,
    createdBefore: next ? new Date(Date.parse(next.start) - 1).toISOString() : rangeEnd,
  };
};

const toColumns = (width: number) =>
  width > 0
    ? Math.min(
        MAX_COLUMNS,
        Math.max(MIN_COLUMNS, Math.floor((width - LABEL_COL_PX) / (TARGET_CELL_PX + GAP_PX)))
      )
    : 0;

const toRamp = (color: string) => [...TINT_AMOUNTS.map((amount) => tint(color, amount)), color];

interface InvestigationsHeatmapProps {
  filters: InvestigationsHeatmapFilters;
  onCellClick: (filter: HeatmapCellFilter) => void;
}

/** Investigations started per time bucket and severity, for the table filters. */
export const InvestigationsHeatmap = ({ filters, onCellClick }: InvestigationsHeatmapProps) => {
  const { euiTheme } = useEuiTheme();
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const { width } = useResizeObserver(wrapper, 'width');
  const { data, isError } = useSeverityBuckets(filters, toColumns(Math.floor(width)));

  const { vis } = euiTheme.colors;
  const ramps: Record<InvestigationSeverity, string[]> = {
    critical: toRamp(vis.euiColorVisDanger0),
    high: toRamp(vis.euiColorVisRisk0),
    medium: toRamp(vis.euiColorVisWarning0),
    low: toRamp(vis.euiColorVisNeutral0),
  };
  const emptyColor = euiTheme.colors.backgroundBaseHighlighted;

  const styles = {
    panel: css`
      border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued};
      border-radius: ${euiTheme.size.m};
      background: ${euiTheme.colors.emptyShade};
      overflow: hidden;
      width: 100%;
      min-width: 0;
      box-sizing: border-box;
    `,
    header: css`
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: ${euiTheme.size.xs} ${euiTheme.size.m};
      padding: ${euiTheme.size.base} ${euiTheme.size.base} ${euiTheme.size.m};
    `,
    title: css`
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      font-weight: ${euiTheme.font.weight.bold};
      color: ${euiTheme.colors.textParagraph};
    `,
    legend: css`
      display: flex;
      align-items: center;
      gap: 2px;
      font-size: 12px;
      line-height: 16px;
      color: ${euiTheme.colors.textSubdued};
      span:first-of-type {
        margin-right: ${euiTheme.size.xs};
      }
      span:last-of-type {
        margin-left: ${euiTheme.size.xs};
      }
    `,
    swatch: css`
      width: 10px;
      height: 10px;
      border-radius: 2px;
    `,
    body: css`
      padding: 0 ${euiTheme.size.base} ${euiTheme.size.base};
      font-size: 11px;
      line-height: 16px;
      color: ${euiTheme.colors.textSubdued};
    `,
    row: css`
      display: flex;
      align-items: center;
      gap: ${GAP_PX}px;
      margin-bottom: ${GAP_PX}px;
    `,
    label: css`
      width: ${LABEL_COL_PX - GAP_PX}px;
      flex: none;
    `,
    cell: css`
      display: block;
      width: 100%;
      height: 100%;
      padding: 0;
      border: none;
      border-radius: 3px;
    `,
    ticks: css`
      display: flex;
      justify-content: space-between;
      margin-left: ${LABEL_COL_PX}px;
    `,
  };

  const renderBody = () => {
    if (isError && !data) {
      return <KbnDangerCallout size="s" title={HEATMAP_ERROR_TITLE} />;
    }
    if (!data) {
      return (
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          css={{ height: LOADING_HEIGHT_PX }}
        >
          <EuiLoadingChart size="l" />
        </EuiFlexGroup>
      );
    }

    const { buckets } = data;
    const { counts, maxCount, total } = toHeatmapGrid(buckets);
    const startMs = Date.parse(filters.createdAfter);
    const endMs = Date.parse(filters.createdBefore);
    const spanMs = Math.max(1, endMs - startMs);
    const spanDays = spanMs / DAY_MS;
    const tickFormat = spanDays <= 2 ? 'HH:mm' : spanDays <= 60 ? 'MMM D' : 'MMM YYYY';
    const slotFormat = spanDays <= 14 ? 'MMM D, HH:mm' : 'MMM D';
    const ticks = Array.from({ length: TICK_COUNT }, (_, i) =>
      moment(startMs + (spanMs * i) / (TICK_COUNT - 1)).format(tickFormat)
    );
    const isFilteredOut = (severity: InvestigationSeverity) =>
      filters.severities.length > 0 && !filters.severities.includes(severity);
    const slotEnd = (index: number) =>
      buckets[index + 1] ? Date.parse(buckets[index + 1].start) : endMs;

    const renderCell = (severity: InvestigationSeverity, index: number) => {
      const count = counts[severity][index];
      if (isFilteredOut(severity)) {
        return (
          <div
            key={index}
            css={styles.cell}
            style={{ aspectRatio: '1', backgroundColor: emptyColor }}
          />
        );
      }
      const ramp = ramps[severity];
      const color = count === 0 ? emptyColor : ramp[toShadeIndex(count, maxCount, ramp.length)];
      const tooltip = (
        <div style={{ minWidth: 140 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              css={styles.swatch}
              style={{ backgroundColor: ramp[ramp.length - 1] }}
              aria-hidden
            />
            <strong>{SEVERITY_LABELS[severity]}</strong>
          </div>
          <div>{cellCountLabel(count)}</div>
          <div style={{ opacity: 0.8 }}>
            {moment(buckets[index].start).format(slotFormat)} –{' '}
            {moment(slotEnd(index)).format(slotFormat)}
          </div>
        </div>
      );
      return (
        <EuiToolTip
          key={index}
          content={tooltip}
          position="top"
          disableScreenReaderOutput
          anchorProps={{ style: { display: 'block', aspectRatio: '1' } }}
        >
          {count === 0 ? (
            <div css={styles.cell} style={{ backgroundColor: color }} data-count={count} />
          ) : (
            <button
              type="button"
              css={styles.cell}
              style={{ backgroundColor: color, cursor: 'pointer' }}
              aria-label={`${SEVERITY_LABELS[severity]}, ${cellCountLabel(count)}`}
              data-count={count}
              data-test-subj="investigationsHeatmapCell"
              onClick={() =>
                onCellClick(toCellFilter(buckets, index, severity, filters.createdBefore))
              }
            />
          )}
        </EuiToolTip>
      );
    };

    return (
      <div role="img" aria-label={heatmapAriaLabel(total)} css={styles.body}>
        {SEVERITY_ROWS.map((severity) => (
          <div key={severity} css={styles.row}>
            <div css={styles.label}>{SEVERITY_LABELS[severity]}</div>
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: 'grid',
                gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
                gap: GAP_PX,
              }}
            >
              {buckets.map((_, index) => renderCell(severity, index))}
            </div>
          </div>
        ))}
        <div css={styles.ticks}>
          {ticks.map((tick, index) => (
            <span key={index}>{tick}</span>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div css={styles.panel} data-test-subj="investigationsHeatmap">
      <div css={styles.header}>
        <h3 css={styles.title}>{HEATMAP_TITLE}</h3>
        <div css={styles.legend} aria-label={LEGEND_ARIA_LABEL}>
          <span>{LEGEND_LESS}</span>
          {ramps.critical.map((color) => (
            <span key={color} css={styles.swatch} style={{ backgroundColor: color }} aria-hidden />
          ))}
          <span>{LEGEND_MORE}</span>
        </div>
      </div>
      <div ref={setWrapper} style={{ width: '100%', minWidth: 0 }}>
        {renderBody()}
      </div>
    </div>
  );
};
