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
  EuiResizeObserver,
  EuiSkeletonRectangle,
  EuiText,
  EuiToolTip,
  euiFocusRing,
  useEuiPaletteOrange,
  useEuiPaletteRed,
  useEuiPaletteSkyBlue,
  useEuiPaletteYellow,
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
  getAxisLabels,
  getCellStep,
  HEATMAP_STEPS,
  getSeverityTotals,
} from './count_heatmap_scale';
import { HEATMAP } from './translations';

/** Nightshift's chart geometry: square cells, a fixed label column, as many columns as fit. */
const CELL_SIZE = 22;
const CELL_GAP = 3;
const CELL_RADIUS = 3;
const LABEL_COLUMN_WIDTH = 64;
const MIN_COLUMNS = 6;
const MAX_COLUMNS = 60;
const SWATCH_SIZE = 10;
const SWATCH_RADIUS = 2;
const SWATCH_GAP = 2;
const PANEL_RADIUS = 12;
const TITLE_LINE_HEIGHT = 20;
const ROW_LABEL_FONT_SIZE = 11;

/** How many square columns fit beside the label column in `width` pixels. */
export const getHeatmapColumns = (width: number): number =>
  Math.min(
    MAX_COLUMNS,
    Math.max(MIN_COLUMNS, Math.floor((width - LABEL_COLUMN_WIDTH) / (CELL_SIZE + CELL_GAP)))
  );

export interface CountHeatmapProps {
  histogram?: InvestigationsHistogram;
  isLoading: boolean;
  isError: boolean;
  /** Called with a clicked cell's bucket, to narrow the queue to it. */
  onSelectRange: (from: string, to: string) => void;
  /** Called with how many columns fit the chart's width, which is how many buckets to request. */
  onColumnsChange?: (columns: number) => void;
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

/** Each severity's quantitative palette, lightest first: Red, Orange, Yellow and Sky blue. */
const useSeverityPalettes = (): Record<InvestigationSeverity, string[]> => {
  const critical = useEuiPaletteRed(HEATMAP_STEPS);
  const high = useEuiPaletteOrange(HEATMAP_STEPS);
  const medium = useEuiPaletteYellow(HEATMAP_STEPS);
  const low = useEuiPaletteSkyBlue(HEATMAP_STEPS);
  return useMemo(() => ({ critical, high, medium, low }), [critical, high, medium, low]);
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
  onColumnsChange,
}) => {
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;
  const timeZone = useKibanaTimeZone();
  const palettes = useSeverityPalettes();
  const gridRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<CellPosition>({ row: 0, column: 0 });

  const timeFormat = useMemo(() => ({ timeZone, locale: i18n.getLocale() }), [timeZone]);
  const buckets = useMemo(() => histogram?.buckets ?? [], [histogram]);
  const axisLabels = useMemo(
    () => (histogram ? getAxisLabels(histogram.from, histogram.to, timeFormat) : []),
    [histogram, timeFormat]
  );
  const emptyColor = euiTheme.colors.backgroundBaseHighlighted;
  const getCellFill = (palette: string[], count: number, max: number): string => {
    const step = getCellStep(count, max);
    return step < 0 ? emptyColor : palette[step];
  };
  // The legend shows the most severe row's palette.
  const legendColors = palettes.critical;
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

  const onResize = useCallback(
    ({ width }: { width: number }) => {
      if (width > 0) {
        onColumnsChange?.(getHeatmapColumns(width));
      }
    },
    [onColumnsChange]
  );

  const cellCss = css`
    display: block;
    /* Columns share the width; each cell is as tall as it is wide. */
    width: 100%;
    aspect-ratio: 1;
    border-radius: ${CELL_RADIUS}px;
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
    grid-template-columns: ${LABEL_COLUMN_WIDTH - CELL_GAP}px repeat(
        ${Math.max(buckets.length, 1)},
        minmax(0, 1fr)
      );
    gap: ${CELL_GAP}px;
    align-items: center;
  `;
  const swatchCss = css`
    width: ${SWATCH_SIZE}px;
    height: ${SWATCH_SIZE}px;
    border-radius: ${SWATCH_RADIUS}px;
  `;

  // The grid's rows and gaps, plus the axis under them.
  const skeletonHeight = `calc(${HEATMAP_SEVERITIES.length} * ${CELL_SIZE + CELL_GAP}px + ${euiTheme.size.l})`;

  const hasBuckets = buckets.length > 0;
  const activeColumn = clamp(active.column, Math.max(buckets.length - 1, 0));

  return (
    <EuiPanel
      hasBorder
      paddingSize="m"
      css={{ borderRadius: PANEL_RADIUS }}
      data-test-subj="alertzeroInvestigationsHeatmap"
    >
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          {/* The design sets the chart's name in bold body text, not the heading style. */}
          <h2
            css={css`
              margin: 0;
              font-size: ${euiTheme.font.scale.s * euiTheme.base}px;
              line-height: ${TITLE_LINE_HEIGHT}px;
              font-weight: ${euiTheme.font.weight.bold};
              color: ${euiTheme.colors.text};
            `}
          >
            {HEATMAP.title}
          </h2>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText
            size="xs"
            color="subdued"
            aria-hidden="true"
            css={css`
              display: flex;
              align-items: center;
              gap: ${SWATCH_GAP}px;
            `}
          >
            <span css={{ marginInlineEnd: euiTheme.size.xs }}>{HEATMAP.less}</span>
            {legendColors.map((color) => (
              <span key={color} css={swatchCss} style={{ backgroundColor: color }} />
            ))}
            <span css={{ marginInlineStart: euiTheme.size.xs }}>{HEATMAP.more}</span>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiResizeObserver onResize={onResize}>
        {(resizeRef) => (
          <div ref={resizeRef} css={{ marginBlockStart: euiTheme.size.m }}>
            {!hasBuckets && (histogram || isError || !isLoading) && (
              <EuiText
                size="s"
                color="subdued"
                data-test-subj="alertzeroInvestigationsHeatmapMessage"
              >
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
                      css={{ fontSize: ROW_LABEL_FONT_SIZE }}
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
                              <EuiHealth
                                color={palettes[severity][HEATMAP_STEPS - 1]}
                                textSize="xs"
                              >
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
                              backgroundColor: getCellFill(
                                palettes[severity],
                                count,
                                histogram.max
                              ),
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
                <EuiText
                  size="xs"
                  color="subdued"
                  aria-hidden="true"
                  css={css`
                    grid-column: 2 / -1;
                    display: flex;
                    justify-content: space-between;
                    font-size: ${ROW_LABEL_FONT_SIZE}px;
                  `}
                  data-test-subj="alertzeroInvestigationsHeatmapAxis"
                >
                  {axisLabels.map((label, index) => (
                    <span key={index} data-test-subj="alertzeroInvestigationsHeatmapTick">
                      {label}
                    </span>
                  ))}
                </EuiText>
              </div>
            )}
          </div>
        )}
      </EuiResizeObserver>
    </EuiPanel>
  );
};
