/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import { EuiFlexGroup, EuiFlexItem, EuiIconTip, useEuiTheme } from '@elastic/eui';
import type { MetricDatum } from '@elastic/charts';
import { Chart, Metric, MetricTrendShape, Settings } from '@elastic/charts';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { ListDensity } from './list_density';
import type { Entity } from './fake_entities';
import {
  ALERTS_FILTER_ALL,
  getEntityAlertsBucket,
  type AlertsFilterId,
} from './entity_alerts_filter';

const HASH_MODULUS = 2147483647;

const hashSeed = (input: string): number => {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) % HASH_MODULUS;
  }
  return hash;
};

/** Same 24-point wobble the flyout golden-signal cards use, ending on the count. */
const buildTrend = (
  scopeKey: string,
  tileKey: string,
  count: number
): Array<{ x: number; y: number }> => {
  const seed = hashSeed(`${scopeKey}:${tileKey}`) % 7;
  const jitter = Math.max(count * 0.04, 0.4);
  const start = count === 0 ? 0 : Math.max(0, count * (0.72 + (seed % 3) * 0.06));
  return Array.from({ length: 24 }, (_, i) => {
    const t = i / 23;
    const base = start + (count - start) * t;
    const wobble = Math.sin((i + seed) * 0.6) * jitter;
    const y = i === 23 ? count : Math.max(0, base + wobble);
    return { x: i, y };
  });
};

/** Signed change from the first sample to the last, matching the flyout cards. */
const formatTrendChange = (trend: ReadonlyArray<{ y: number }>): string => {
  if (trend.length < 2) return '0%';
  const start = trend[0].y;
  const end = trend[trend.length - 1].y;
  if (start === end) return '0%';
  const scale = Math.max(Math.abs(start), Math.abs(end));
  if (scale === 0) return '0%';
  const rounded = Math.round(((end - start) / scale) * 100);
  if (rounded > 0) return `+${rounded}%`;
  if (rounded < 0) return `\u2212${Math.abs(rounded)}%`;
  return '0%';
};

/** Active-alerts tile tint (flyout golden-signal danger). */
const TILE_DANGER = '#FFB5AD';

/** Same tile size as the flyout golden-signal cards. */
const tileLayout = (density: ListDensity | undefined) => {
  switch (density) {
    case 'expanded':
      return { height: 100, minWidth: 148, titlePx: 12, valuePx: 20, extraPx: 12, padPx: 4 };
    case 'normal':
      return { height: 92, minWidth: 136, titlePx: 11, valuePx: 18, extraPx: 12, padPx: 3 };
    case 'compact':
    default:
      return { height: 84, minWidth: 120, titlePx: 11, valuePx: 16, extraPx: 11, padPx: 2 };
  }
};

const metricTileStyles = (
  layout: ReturnType<typeof tileLayout>,
  euiTheme: ReturnType<typeof useEuiTheme>['euiTheme'],
  isFilterActive: boolean
) => css`
  position: relative;
  height: ${layout.height}px;
  width: 100%;
  border: ${isFilterActive ? `2px solid ${euiTheme.colors.primary}` : euiTheme.border.thin};
  border-radius: ${euiTheme.border.radius.small};
  overflow: hidden;

  .echMetricText {
    padding: ${layout.padPx}px ${layout.padPx + 1}px !important;
  }
  .echMetricText__title {
    font-size: ${layout.titlePx}px !important;
    font-weight: ${euiTheme.font.weight.semiBold} !important;
    line-height: 1.15 !important;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-right: ${euiTheme.size.base};
  }
  .echMetricText__value {
    font-size: ${layout.valuePx}px !important;
    font-weight: ${euiTheme.font.weight.bold} !important;
    line-height: 1.15 !important;
  }
  .echMetricText__extra,
  .echMetricText__extraBlock .echMetricText__extra {
    font-size: ${layout.extraPx}px !important;
    font-weight: ${euiTheme.font.weight.medium} !important;
    white-space: nowrap;
  }
  .echMetricText__part {
    font-size: inherit !important;
    font-weight: inherit;
  }
  .echMetricText__extraBlock {
    font-size: ${layout.extraPx}px !important;
    line-height: 1.2 !important;
  }
`;

const SummaryMetricCard = ({
  testSubj,
  metricId,
  label,
  count,
  tileColor,
  neutralTile,
  trend,
  infoTooltip,
  filterHint,
  isFilterActive,
  onClick,
  charts,
  layout,
}: {
  testSubj: string;
  metricId: string;
  label: string;
  count: number;
  tileColor?: string;
  neutralTile?: boolean;
  trend: Array<{ x: number; y: number }>;
  infoTooltip: string;
  filterHint?: string;
  isFilterActive?: boolean;
  onClick?: () => void;
  charts: ChartsPluginStart;
  layout: ReturnType<typeof tileLayout>;
}) => {
  const { euiTheme } = useEuiTheme();
  const chartBaseTheme = charts.theme.useChartsBaseTheme();

  const a11yLabel = filterHint ? `${label}. ${filterHint}` : label;

  const infoTipContent = filterHint
    ? i18n.translate('xpack.streams.entityCentricLab.entities.summaryCards.infoWithFilter', {
        defaultMessage: '{info} {filterHint}.',
        values: { info: infoTooltip, filterHint },
      })
    : infoTooltip;

  const tileColorResolved = neutralTile ? euiTheme.colors.emptyShade : (tileColor ?? TILE_DANGER);
  const trendLabel = formatTrendChange(trend);
  const datum: MetricDatum = {
    title: label,
    value: count.toLocaleString(),
    extra: <span>{trendLabel}</span>,
    color: tileColorResolved,
    trend,
    trendShape: MetricTrendShape.Area,
    trendA11yTitle: label,
    trendA11yDescription: infoTipContent,
  };

  const tile = (
    <div
      role={onClick ? undefined : 'group'}
      aria-label={a11yLabel}
      css={metricTileStyles(layout, euiTheme, Boolean(isFilterActive))}
      data-test-subj={testSubj}
    >
      <div
        css={css`
          height: 100%;
          ${onClick ? 'pointer-events: none;' : ''}
        `}
      >
        <Chart>
          <Settings
            baseTheme={chartBaseTheme}
            locale={i18n.getLocale()}
            theme={{ metric: { valueFontSize: layout.valuePx } }}
          />
          <Metric id={metricId} data={[[datum]]} />
        </Chart>
      </div>
      <span
        css={css`
          position: absolute;
          top: ${euiTheme.size.xxs};
          right: ${euiTheme.size.xxs};
          z-index: 2;
          pointer-events: auto;
        `}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <EuiIconTip
          type="info"
          size="s"
          color="subdued"
          position="top"
          content={infoTipContent}
          aria-label={infoTipContent}
        />
      </span>
    </div>
  );

  if (!onClick) {
    return tile;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      css={css`
        all: unset;
        cursor: pointer;
        display: block;
        width: 100%;
        border-radius: ${euiTheme.border.radius.small};
        transition: transform ${euiTheme.animation.fast} ease;
        &:hover {
          transform: translateY(-1px);
        }
        &:focus-visible {
          outline: 2px solid ${euiTheme.colors.primary};
          outline-offset: 2px;
        }
      `}
    >
      {tile}
    </button>
  );
};

export const computeInventoryAlertCounts = (
  entities: readonly Entity[]
): { readonly total: number; readonly active: number; readonly noSetup: number } => {
  let active = 0;
  let noSetup = 0;
  for (const entity of entities) {
    const bucket = getEntityAlertsBucket(entity);
    if (bucket === 'active') active += 1;
    if (bucket === 'no_setup') noSetup += 1;
  }
  return { total: entities.length, active, noSetup };
};

export interface InventorySummaryCardsProps {
  readonly entities: readonly Entity[];
  readonly thingsLabel: string;
  readonly scopeKey: string;
  readonly alertsFilter: AlertsFilterId;
  readonly onAlertsFilterChange: (next: AlertsFilterId) => void;
  readonly charts: ChartsPluginStart;
  readonly density?: ListDensity;
}

export const InventorySummaryCards = ({
  entities,
  thingsLabel,
  scopeKey,
  alertsFilter,
  onAlertsFilterChange,
  charts,
  density,
}: InventorySummaryCardsProps) => {
  const counts = useMemo(() => computeInventoryAlertCounts(entities), [entities]);
  const layout = tileLayout(density);

  const filterHint = (target: Exclude<AlertsFilterId, 'all'>) =>
    alertsFilter === target
      ? i18n.translate('xpack.streams.entityCentricLab.entities.summaryCards.clearFilterHint', {
          defaultMessage: 'Click to clear filter',
        })
      : i18n.translate('xpack.streams.entityCentricLab.entities.summaryCards.applyFilterHint', {
          defaultMessage: 'Click to filter list',
        });

  const toggleFilter = (target: Exclude<AlertsFilterId, 'all'>) => {
    onAlertsFilterChange(alertsFilter === target ? ALERTS_FILTER_ALL : target);
  };

  const resourcesLabel = i18n.translate(
    'xpack.streams.entityCentricLab.entities.summaryCards.resources',
    {
      defaultMessage: '{things}',
      values: { things: thingsLabel },
    }
  );

  return (
    <EuiFlexGroup
      gutterSize="s"
      responsive={false}
      wrap
      data-test-subj="entityCentricLabInventorySummaryCards"
    >
      <EuiFlexItem style={{ minWidth: layout.minWidth }}>
        <SummaryMetricCard
          testSubj="entityCentricLabInventorySummaryCard-total"
          metricId="entityCentricLab-inventorySummary-total"
          label={resourcesLabel}
          count={counts.total}
          neutralTile
          trend={buildTrend(scopeKey, 'total', counts.total)}
          infoTooltip={i18n.translate(
            'xpack.streams.entityCentricLab.entities.summaryCards.resourcesInfo',
            {
              defaultMessage:
                'Total inventoried {things} matching your current search and facet filters. Alert status filtering is not applied to this count.',
              values: { things: thingsLabel.toLowerCase() },
            }
          )}
          charts={charts}
          layout={layout}
        />
      </EuiFlexItem>
      <EuiFlexItem style={{ minWidth: layout.minWidth }}>
        <SummaryMetricCard
          testSubj="entityCentricLabInventorySummaryCard-activeAlerts"
          metricId="entityCentricLab-inventorySummary-activeAlerts"
          label={i18n.translate(
            'xpack.streams.entityCentricLab.entities.summaryCards.activeAlerts',
            {
              defaultMessage: '{things} with active alerts',
              values: { things: thingsLabel },
            }
          )}
          count={counts.active}
          neutralTile={counts.active === 0}
          tileColor={TILE_DANGER}
          trend={buildTrend(scopeKey, 'active-alerts', counts.active)}
          infoTooltip={i18n.translate(
            'xpack.streams.entityCentricLab.entities.summaryCards.activeAlertsInfo',
            {
              defaultMessage:
                '{things} with at least one alert rule firing in the selected time range.',
              values: { things: thingsLabel },
            }
          )}
          filterHint={filterHint('active')}
          isFilterActive={alertsFilter === 'active'}
          onClick={() => toggleFilter('active')}
          charts={charts}
          layout={layout}
        />
      </EuiFlexItem>
      <EuiFlexItem style={{ minWidth: layout.minWidth }}>
        <SummaryMetricCard
          testSubj="entityCentricLabInventorySummaryCard-noSetup"
          metricId="entityCentricLab-inventorySummary-noSetup"
          label={i18n.translate(
            'xpack.streams.entityCentricLab.entities.summaryCards.noAlertSetup',
            {
              defaultMessage: '{things} with no alert set up',
              values: { things: thingsLabel },
            }
          )}
          count={counts.noSetup}
          neutralTile
          trend={buildTrend(scopeKey, 'no-alert-setup', counts.noSetup)}
          infoTooltip={i18n.translate(
            'xpack.streams.entityCentricLab.entities.summaryCards.noAlertSetupInfo',
            {
              defaultMessage: '{things} that do not have any alert rules configured yet.',
              values: { things: thingsLabel },
            }
          )}
          filterHint={filterHint('no_setup')}
          isFilterActive={alertsFilter === 'no_setup'}
          onClick={() => toggleFilter('no_setup')}
          charts={charts}
          layout={layout}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
