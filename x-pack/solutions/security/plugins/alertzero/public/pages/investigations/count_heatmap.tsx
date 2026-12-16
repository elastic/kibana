/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPanel,
  EuiSkeletonRectangle,
  EuiText,
  EuiTitle,
  EuiToolTip,
  euiFocusRing,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import type { InvestigationSeverity } from '@kbn/agentic-investigations-plugin/common';
import type { InvestigationsHistogram } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import { useKibanaTimeZone } from '../../hooks/use_kibana_time_zone';
import {
  HEATMAP_SEVERITIES,
  formatBucketRange,
  getAxisTicks,
  getCellColor,
  getLegendColors,
  getSeverityTotals,
} from './count_heatmap_scale';
import { HEATMAP } from './translations';

const CELL_HEIGHT = 28;

export interface CountHeatmapProps {
  histogram?: InvestigationsHistogram;
  isLoading: boolean;
  isError: boolean;
  /** Called with a clicked cell's bucket, to narrow the queue to it. */
  onSelectRange: (from: string, to: string) => void;
}

interface CellPosition {
  row: number;
  column: number;
}

const ARROW_MOVES: Readonly<Record<string, CellPosition>> = {
  ArrowUp: { row: -1, column: 0 },
  ArrowDown: { row: 1, column: 0 },
  ArrowLeft: { row: 0, column: -1 },
  ArrowRight: { row: 0, column: 1 },
};

const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max);

/** Each severity's full-intensity color: its shade-60 visualization color. */
const useSeverityColors = (): Record<InvestigationSeverity, string> => {
  const { euiTheme } = useEuiTheme();
  const { vis } = euiTheme.colors;
  return useMemo(
    () => ({
      critical: vis.euiColorVisDanger0,
      high: vis.euiColorVisRisk0,
      medium: vis.euiColorVisWarning0,
      low: vis.euiColorVisNeutral0,
    }),
    [vis]
  );
};

/**
 * "Investigations count": a heatmap of investigations per severity (rows) and creation-time bucket
 * (columns). Every row keeps its severity's hue, and all of them share one intensity scale, so
 * a darker cell always means more investigations than a lighter one in any row.
 *
 * The cells are one tab stop: arrow keys move between them, and Enter or a click narrows the
 * queue's date range to the cell's bucket.
 */
export const CountHeatmap: React.FC<CountHeatmapProps> = ({
  histogram,
  isLoading,
  isError,
  onSelectRange,
}) => {
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const timeZone = useKibanaTimeZone();
  const severityColors = useSeverityColors();
  const gridRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<CellPosition>({ row: 0, column: 0 });

  const timeFormat = useMemo(() => ({ timeZone, locale: i18n.getLocale() }), [timeZone]);
  const buckets = useMemo(() => histogram?.buckets ?? [], [histogram]);
  const ticks = useMemo(() => getAxisTicks(buckets, timeFormat), [buckets, timeFormat]);
  const backgroundColor = euiTheme.colors.backgroundBasePlain;
  const emptyColor = euiTheme.colors.backgroundBaseSubdued;
  const legendColors = useMemo(
    () => getLegendColors(backgroundColor, euiTheme.colors.vis.euiColorVisGrey2),
    [backgroundColor, euiTheme.colors.vis.euiColorVisGrey2]
  );
  const summary = useMemo(() => {
    const totals = getSeverityTotals(buckets);
    return HEATMAP.summary(
      HEATMAP_SEVERITIES.map((severity) =>
        HEATMAP.severityTotal(SEVERITY_LABELS[severity], totals[severity])
      ).join(', ')
    );
  }, [buckets]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      const move = ARROW_MOVES[event.key];
      if (!move) {
        return;
      }
      event.preventDefault();
      const next = {
        row: clamp(active.row + move.row, HEATMAP_SEVERITIES.length - 1),
        column: clamp(active.column + move.column, buckets.length - 1),
      };
      setActive(next);
      gridRef.current
        ?.querySelector<HTMLButtonElement>(`[data-cell="${next.row}-${next.column}"]`)
        ?.focus();
    },
    [active, buckets.length]
  );

  const cellCss = css`
    display: block;
    width: 100%;
    height: ${CELL_HEIGHT}px;
    border-radius: ${euiTheme.border.radius.small};
    cursor: pointer;
    &:hover {
      outline: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
    }
    &:focus-visible {
      ${euiFocusRing(euiThemeContext)}
    }
  `;
  const gridCss = css`
    display: grid;
    grid-template-columns: max-content repeat(${Math.max(buckets.length, 1)}, minmax(0, 1fr));
    gap: ${euiTheme.size.xxs};
    align-items: center;
  `;
  const swatchCss = css`
    width: ${euiTheme.size.base};
    height: ${euiTheme.size.base};
    border-radius: ${euiTheme.border.radius.small};
    border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued};
  `;

  // The grid's rows and gaps, plus the axis under them.
  const skeletonHeight = `calc(${HEATMAP_SEVERITIES.length} * (${CELL_HEIGHT}px + ${euiTheme.size.xxs}) + ${euiTheme.size.l})`;

  const hasBuckets = buckets.length > 0;
  const activeColumn = clamp(active.column, Math.max(buckets.length - 1, 0));

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="alertzeroInvestigationsHeatmap">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h2>{HEATMAP.title}</h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} aria-hidden="true">
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {HEATMAP.less}
              </EuiText>
            </EuiFlexItem>
            {legendColors.map((color) => (
              <EuiFlexItem key={color} grow={false}>
                <div css={swatchCss} style={{ backgroundColor: color }} />
              </EuiFlexItem>
            ))}
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {HEATMAP.more}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>

      {!hasBuckets && (histogram || isError || !isLoading) && (
        <EuiText size="s" color="subdued" data-test-subj="alertzeroInvestigationsHeatmapMessage">
          <p>{isError && !histogram ? HEATMAP.loadError : HEATMAP.noData}</p>
        </EuiText>
      )}
      {!histogram && isLoading && !isError && (
        <EuiSkeletonRectangle width="100%" height={skeletonHeight} />
      )}
      {histogram && hasBuckets && (
        <div
          ref={gridRef}
          role="group"
          aria-label={summary}
          css={gridCss}
          data-test-subj="alertzeroInvestigationsHeatmapGrid"
        >
          {HEATMAP_SEVERITIES.map((severity, row) => (
            <React.Fragment key={severity}>
              <EuiText
                size="xs"
                color="subdued"
                css={{ paddingRight: euiTheme.size.s }}
                aria-hidden="true"
              >
                {SEVERITY_LABELS[severity]}
              </EuiText>
              {buckets.map(({ from, to, counts }, column) => {
                const count = counts[severity];
                const range = formatBucketRange(from, to, timeFormat);
                const countLabel = HEATMAP.count(count);
                return (
                  <EuiToolTip
                    key={from}
                    display="block"
                    disableScreenReaderOutput
                    content={
                      <>
                        <EuiHealth color={severityColors[severity]} textSize="xs">
                          {SEVERITY_LABELS[severity]}
                        </EuiHealth>
                        <div>{countLabel}</div>
                        <div>{range}</div>
                      </>
                    }
                  >
                    <button
                      type="button"
                      css={cellCss}
                      // The fill is computed per cell from its count.
                      style={{
                        backgroundColor: getCellColor({
                          count,
                          max: histogram.max,
                          severityColor: severityColors[severity],
                          backgroundColor,
                          emptyColor,
                        }),
                      }}
                      tabIndex={row === active.row && column === activeColumn ? 0 : -1}
                      aria-label={HEATMAP.cell(SEVERITY_LABELS[severity], countLabel, range)}
                      data-cell={`${row}-${column}`}
                      data-test-subj={`alertzeroInvestigationsHeatmapCell-${severity}-${column}`}
                      onFocus={() => setActive({ row, column })}
                      onKeyDown={onKeyDown}
                      onClick={() => onSelectRange(from, to)}
                    />
                  </EuiToolTip>
                );
              })}
            </React.Fragment>
          ))}
          <span aria-hidden="true" />
          {ticks.map(({ index, label }, tickIndex) => {
            const nextIndex = ticks[tickIndex + 1]?.index ?? buckets.length;
            return (
              <EuiText
                key={index}
                size="xs"
                color="subdued"
                aria-hidden="true"
                className="eui-textTruncate"
                css={{ gridColumn: `${index + 2} / span ${nextIndex - index}` }}
                data-test-subj="alertzeroInvestigationsHeatmapTick"
              >
                {label}
              </EuiText>
            );
          })}
        </div>
      )}
    </EuiPanel>
  );
};
