/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { SIGNIFICANT_EVENT_SEVERITY } from '../../components/ui/severity_badge';
import {
  HEATMAP_SEVERITY_ROWS,
  type HeatmapCell,
  type HeatmapSeries,
  type HeatmapSeverity,
} from './investigations_heatmap_series';

const TOOLTIP_SEVERITY_ORDER: readonly HeatmapSeverity[] = [
  'low',
  'medium',
  'high',
  'critical',
  'none',
];

const ROW_LABEL_WIDTH = 168;
const CELL_GAP = 3;

export interface HeatmapSelection {
  rowKey: string;
  start: number;
  end: number;
}

/** Which rows are showing when there are more than fit: a window of `size`, 10 or 50 at a time. */
export interface HeatmapPaging {
  offset: number;
  size: number;
  total: number;
  /** Shows the next window, coming back to the first after the last. */
  onNext: () => void;
  onPrevious: () => void;
  onSizeChange: (size: number) => void;
}

export const HEATMAP_PAGE_SIZES = [10, 50] as const;

interface InvestigationsHeatmapProps {
  paging?: HeatmapPaging;
  series: HeatmapSeries;
  selected?: HeatmapSelection;
  /** What the rows are: a severity each (their own colour), or services (coloured by worst). */
  groupBy?: 'severity' | 'service';
  onSelect: (selection: HeatmapSelection | undefined) => void;
}

export const severityLabel = (severity: HeatmapSeverity): string =>
  severity === 'none'
    ? i18n.translate('xpack.nightshift.investigationsHeatmap.severityNone', {
        defaultMessage: 'None',
      })
    : SIGNIFICANT_EVENT_SEVERITY[severity].label;

export const formatBucket = (start: number, end: number, bucketMs: number): string => {
  const day = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  return bucketMs >= 24 * 3_600_000
    ? day.format(start)
    : `${day.format(start)} ${time.format(start)}–${time.format(end)}`;
};

const describeCell = (cell: HeatmapCell, bucketMs: number): string => {
  const mix = HEATMAP_SEVERITY_ROWS.filter((severity) => cell.bySeverity[severity] > 0)
    .map((severity) => `${cell.bySeverity[severity]} ${severityLabel(severity).toLowerCase()}`)
    .join(', ');
  return cell.count === 0
    ? `${cell.rowKey} · ${formatBucket(cell.start, cell.end, bucketMs)} · none`
    : `${cell.rowKey} · ${formatBucket(cell.start, cell.end, bucketMs)} · ${cell.count} (${mix})`;
};

/**
 * Investigations opened over time: columns are time buckets, rows are severity, service or what
 * triggered them. Darker means more. Click a square to filter the table to it.
 */
export const InvestigationsHeatmap = ({
  series,
  selected,
  groupBy = 'severity',
  paging,
  onSelect,
}: InvestigationsHeatmapProps) => {
  const { euiTheme } = useEuiTheme();

  // A label under the first bucket of each local day (or each bucket when buckets are days),
  // thinned so labels never run into each other: at most about ten across the chart.
  const axis = useMemo(() => {
    const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric' });
    const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
    const hourFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
    const isDaily = series.bucketMs >= 24 * 3_600_000;
    const minGap = Math.max(1, Math.ceil(series.buckets.length / 10));
    let lastDay = '';
    let lastKept = -Infinity;
    return series.buckets.map(({ start }, index) => {
      const day = dayFormat.format(start);
      let label = '';
      if (isDaily) {
        // Over many days, the date says more than the weekday.
        label = series.buckets.length > 14 ? dateFormat.format(start) : day;
      } else if (day !== lastDay) {
        label = day;
      } else if (series.bucketMs < 6 * 3_600_000 && new Date(start).getHours() % 6 === 0) {
        label = hourFormat.format(start);
      }
      lastDay = day;
      if (!label || index - lastKept < minGap) {
        return '';
      }
      lastKept = index;
      return label;
    });
  }, [series.bucketMs, series.buckets]);

  // Each row has its severity's colour; more investigations in a square make it deeper.
  const baseColorFor = (severity: HeatmapSeverity): string =>
    severity === 'none'
      ? euiTheme.colors.darkShade
      : euiTheme.colors.severity[SIGNIFICANT_EVENT_SEVERITY[severity].color];
  const colorFor = (severity: HeatmapSeverity | undefined, count: number): string =>
    count === 0 || severity === undefined
      ? euiTheme.colors.lightestShade
      : `color-mix(in srgb, ${baseColorFor(severity)} ${Math.round(
          25 + (75 * count) / Math.max(series.maxCount, 1)
        )}%, ${euiTheme.colors.lightestShade})`;
  // By service, one red scale: the worst investigation in a square sets how red it is, so a
  // service with something serious stands out and minor ones fade. The count does not change it.
  const redShare: Record<HeatmapSeverity, number> = {
    critical: 100,
    high: 70,
    medium: 45,
    low: 25,
    none: 12,
  };
  const serviceColorFor = (severity: HeatmapSeverity | undefined, count: number): string =>
    count === 0 || severity === undefined
      ? euiTheme.colors.lightestShade
      : `color-mix(in srgb, ${euiTheme.colors.danger} ${redShare[severity]}%, ${euiTheme.colors.lightestShade})`;

  // Hovering any square in a column explains the whole time bucket: its total and severity mix.
  const columnTotals = useMemo(
    () =>
      series.buckets.map((_, columnIndex) => {
        const bySeverity: Record<HeatmapSeverity, number> = {
          critical: 0,
          high: 0,
          medium: 0,
          low: 0,
          none: 0,
        };
        for (const row of series.cells) {
          for (const severity of HEATMAP_SEVERITY_ROWS) {
            bySeverity[severity] += row[columnIndex].bySeverity[severity];
          }
        }
        return {
          bySeverity,
          total: HEATMAP_SEVERITY_ROWS.reduce((sum, severity) => sum + bySeverity[severity], 0),
        };
      }),
    [series.buckets, series.cells]
  );

  const tooltipFor = (columnIndex: number, start: number, end: number) => {
    const { bySeverity, total } = columnTotals[columnIndex];
    return (
      <div
        data-test-subj="nightshiftHeatmapTooltip"
        css={css`
          min-inline-size: 168px;
          padding: ${euiTheme.size.xs};
        `}
      >
        <EuiText size="s" color="ghost">
          <strong>{formatBucket(start, end, series.bucketMs)}</strong>
        </EuiText>
        <EuiText size="s" color="ghost">
          {i18n.translate('xpack.nightshift.investigationsHeatmap.tooltipTotal', {
            defaultMessage: '{total, plural, one {# investigation} other {# investigations}}',
            values: { total },
          })}
        </EuiText>
        {total > 0 ? (
          <div
            css={css`
              margin-top: ${euiTheme.size.s};
            `}
          >
            {TOOLTIP_SEVERITY_ORDER.filter((severity) => bySeverity[severity] > 0).map(
              (severity) => (
                <EuiFlexGroup
                  key={severity}
                  gutterSize="s"
                  alignItems="center"
                  justifyContent="spaceBetween"
                  responsive={false}
                >
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <span
                          css={css`
                            display: block;
                            inline-size: 14px;
                            block-size: 14px;
                            border-radius: ${euiTheme.border.radius.small};
                            background: ${baseColorFor(severity)};
                          `}
                        />
                      </EuiFlexItem>
                      <EuiFlexItem grow={false}>
                        <EuiText size="s" color="ghost">
                          {severityLabel(severity)}
                        </EuiText>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s" color="ghost">
                      {bySeverity[severity]}
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              )
            )}
          </div>
        ) : null}
      </div>
    );
  };

  const columns = `${ROW_LABEL_WIDTH}px repeat(${series.buckets.length}, minmax(0, 1fr))`;

  return (
    <div data-test-subj="nightshiftInvestigationsHeatmap">
      {series.rows.length === 0 || (series.total === 0 && series.totalRows === undefined) ? (
        <EuiText size="s" color="subdued" css={{ padding: euiTheme.size.l, textAlign: 'center' }}>
          {i18n.translate('xpack.nightshift.investigationsHeatmap.empty', {
            defaultMessage: 'No investigations were opened in this time range.',
          })}
        </EuiText>
      ) : (
        <div
          css={css`
            margin-top: ${euiTheme.size.m};
            display: grid;
            grid-template-columns: ${columns};
            gap: ${CELL_GAP}px;
            align-items: center;
          `}
        >
          {series.rows.map((row, rowIndex) => (
            <React.Fragment key={row.key}>
              <EuiText
                size="xs"
                title={row.key}
                css={css`
                  overflow: hidden;
                  text-overflow: ellipsis;
                  white-space: nowrap;
                  padding-right: ${euiTheme.size.s};
                `}
              >
                {groupBy === 'severity' ? severityLabel(row.key as HeatmapSeverity) : row.key}
              </EuiText>
              {series.cells[rowIndex].map((cell, columnIndex) => {
                const isSelected =
                  selected?.rowKey === cell.rowKey &&
                  selected.start === cell.start &&
                  selected.end === cell.end;
                return (
                  <EuiToolTip
                    key={cell.start}
                    position="top"
                    display="block"
                    content={tooltipFor(columnIndex, cell.start, cell.end)}
                  >
                    <button
                      type="button"
                      aria-label={describeCell(cell, series.bucketMs)}
                      aria-pressed={isSelected}
                      aria-disabled={cell.count === 0}
                      data-test-subj={`nightshiftHeatmapCell-${rowIndex}-${cell.start}`}
                      onClick={() =>
                        cell.count > 0 &&
                        onSelect(
                          isSelected
                            ? undefined
                            : { rowKey: cell.rowKey, start: cell.start, end: cell.end }
                        )
                      }
                      css={css`
                        display: block;
                        inline-size: 100%;
                        block-size: 22px;
                        border: 0;
                        padding: 0;
                        border-radius: ${euiTheme.border.radius.small};
                        background: ${
                          groupBy === 'severity'
                            ? colorFor(row.key as HeatmapSeverity, cell.count)
                            : serviceColorFor(cell.topSeverity, cell.count)
                        };
                        cursor: ${cell.count === 0 ? 'default' : 'pointer'};
                        outline: ${isSelected ? `2px solid ${euiTheme.colors.textParagraph}` : 'none'};
                        outline-offset: 1px;
                      `}
                    />
                  </EuiToolTip>
                );
              })}
            </React.Fragment>
          ))}
          <div />
          {axis.map((label, index) => (
            <EuiText
              key={series.buckets[index].start}
              size="xs"
              color="subdued"
              css={css`
                white-space: nowrap;
                overflow: visible;
              `}
            >
              {label}
            </EuiText>
          ))}
        </div>
      )}
      {paging && paging.total > 0 ? (
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          justifyContent="flexEnd"
          responsive={false}
          wrap
          css={{ marginBlockStart: euiTheme.size.s }}
          data-test-subj="nightshiftHeatmapPaging"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftHeatmapPagingRange">
              {i18n.translate('xpack.nightshift.investigationsHeatmap.range', {
                defaultMessage: 'Services {from}–{to} of {total}',
                values: {
                  from: paging.offset + 1,
                  to: Math.min(paging.offset + paging.size, paging.total),
                  total: paging.total,
                },
              })}
            </EuiText>
          </EuiFlexItem>
          {paging.total > paging.size ? (
            <>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="chevronSingleLeft"
                  isDisabled={paging.offset === 0}
                  onClick={paging.onPrevious}
                  data-test-subj="nightshiftHeatmapPrevious"
                >
                  {i18n.translate('xpack.nightshift.investigationsHeatmap.previous', {
                    defaultMessage: 'Previous {size}',
                    values: { size: paging.size },
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="xs"
                  iconType="chevronSingleRight"
                  iconSide="right"
                  onClick={paging.onNext}
                  data-test-subj="nightshiftHeatmapNext"
                >
                  {i18n.translate('xpack.nightshift.investigationsHeatmap.next', {
                    defaultMessage: 'Next {size}',
                    values: { size: paging.size },
                  })}
                </EuiButtonEmpty>
              </EuiFlexItem>
            </>
          ) : null}
          {paging.total > HEATMAP_PAGE_SIZES[0] ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType={paging.size === HEATMAP_PAGE_SIZES[0] ? 'maximize' : 'minimize'}
                onClick={() =>
                  paging.onSizeChange(
                    paging.size === HEATMAP_PAGE_SIZES[0]
                      ? HEATMAP_PAGE_SIZES[1]
                      : HEATMAP_PAGE_SIZES[0]
                  )
                }
                data-test-subj="nightshiftHeatmapSize"
              >
                {paging.size === HEATMAP_PAGE_SIZES[0]
                  ? i18n.translate('xpack.nightshift.investigationsHeatmap.show50', {
                      defaultMessage: 'Show {size} at a time',
                      values: { size: HEATMAP_PAGE_SIZES[1] },
                    })
                  : i18n.translate('xpack.nightshift.investigationsHeatmap.show10', {
                      defaultMessage: 'Show {size} at a time',
                      values: { size: HEATMAP_PAGE_SIZES[0] },
                    })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : null}
    </div>
  );
};
