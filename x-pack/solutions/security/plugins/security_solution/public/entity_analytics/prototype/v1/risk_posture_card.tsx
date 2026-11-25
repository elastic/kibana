/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AreaSeries,
  Axis,
  Chart,
  CurveType,
  LegendValue,
  Position,
  ScaleType,
  Settings,
  type LegendAction,
} from '@elastic/charts';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import type { EntityRiskLevels } from '../../../../common/api/entity_analytics/common';
import {
  RISK_LEVELS,
  getRiskLevelTrend,
  type OverviewEntity,
  type RiskLevelTrendPoint,
} from '../../pages/overview/overview_data';
import {
  ChangeIndicator,
  OverviewCard,
  getRiskLevelColor,
} from '../../pages/overview/overview_parts';
import {
  LEVEL_LABEL,
  blockLinkCss,
  type OverviewLinks,
} from '../../pages/overview/overview_cards';

const TITLE = 'Risk posture';
const DESCRIPTION = 'Entities by risk level over the last 30 days';
const MAIN_METRIC = 'Critical- and high-risk entities';
const CHART_LABEL = 'Entities by risk level per day, last 30 days';

/** What the chart shows until the user picks other levels in the legend. */
const DEFAULT_LEVELS: EntityRiskLevels[] = ['Critical', 'High'];
const HIDDEN_BY_DEFAULT = RISK_LEVELS.filter((level) => !DEFAULT_LEVELS.includes(level)).map(
  (level) => LEVEL_LABEL[level]
);

/**
 * Elastic Charts keeps the hidden series in its own state and has no prop to start with some
 * hidden, so hide them the way a user would: a modifier-click on their legend labels, once.
 */
const useSeriesHiddenByDefault = (labels: string[]) => {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [isApplied, setIsApplied] = useState(false);

  useEffect(() => {
    if (!container || isApplied) return;
    const apply = () => {
      const legendLabels = [...container.querySelectorAll<HTMLElement>('.echLegendItem__label')];
      const targets = labels.map((label) => legendLabels.find((el) => el.textContent === label));
      if (targets.some((target) => !target)) return false;
      targets.forEach((target) =>
        target?.dispatchEvent(
          new MouseEvent('click', { bubbles: true, metaKey: true, ctrlKey: true })
        )
      );
      setIsApplied(true);
      return true;
    };
    if (apply()) return;
    const observer = new MutationObserver(() => {
      if (apply()) observer.disconnect();
    });
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [container, isApplied, labels]);

  return { setContainer, isApplied };
};

const RiskLevelTrendChart: React.FC<{ points: RiskLevelTrendPoint[]; links: OverviewLinks }> = ({
  points,
  links,
}) => {
  const { euiTheme } = useEuiTheme();
  const chartBaseTheme = useElasticChartsTheme();
  const { setContainer, isApplied } = useSeriesHiddenByDefault(HIDDEN_BY_DEFAULT);
  const today = points.at(-1)?.x ?? Date.now();
  const formatDay = (x: number) =>
    today - x < 12 * 3_600_000
      ? 'Today'
      : new Date(x).toLocaleDateString(i18n.getLocale(), { month: 'short', day: 'numeric' });

  /** Keeps what the level tiles did before the legend replaced them: open that level's entities. */
  const ShowEntitiesAction = useMemo<LegendAction>(
    () =>
      ({ label }) => {
        const level = RISK_LEVELS.find((candidate) => LEVEL_LABEL[candidate] === label);
        if (!level) return null;
        const title = `Show the ${label.toLowerCase()} entities in All entities`;
        return (
          <EuiToolTip content={title} disableScreenReaderOutput>
            <EuiButtonIcon
              {...links.allEntities({ eaRiskLevels: level })}
              iconType="list"
              size="xs"
              color="text"
              aria-label={title}
              data-test-subj={`eaRiskPostureShowEntities-${level}`}
            />
          </EuiToolTip>
        );
      },
    [links]
  );

  return (
    <div
      ref={setContainer}
      css={{ height: 168, width: '100%', visibility: isApplied ? 'visible' : 'hidden' }}
    >
      <Chart size={['100%', '100%']}>
        <Settings
          baseTheme={chartBaseTheme}
          locale={i18n.getLocale()}
          ariaLabel={CHART_LABEL}
          showLegend
          legendPosition={Position.Right}
          legendValues={[LegendValue.CurrentAndLastValue]}
          legendSize={200}
          legendAction={ShowEntitiesAction}
          legendActionOnHover
          theme={{ background: { color: 'transparent' }, areaSeriesStyle: { area: { opacity: 0.2 } } }}
        />
        <Axis
          id="x"
          position={Position.Bottom}
          ticks={4}
          tickFormat={formatDay}
          style={{ tickLine: { visible: false } }}
        />
        <Axis
          id="y"
          position={Position.Left}
          ticks={3}
          integersOnly
          gridLine={{ visible: true, dash: [3, 3] }}
          style={{ tickLine: { visible: false }, axisLine: { visible: false } }}
        />
        {RISK_LEVELS.map((level) => (
          <AreaSeries
            key={level}
            id={level}
            name={LEVEL_LABEL[level]}
            xScaleType={ScaleType.Linear}
            yScaleType={ScaleType.Linear}
            xAccessor="x"
            yAccessors={[level]}
            stackAccessors={['x']}
            data={points}
            curve={CurveType.CURVE_MONOTONE_X}
            color={getRiskLevelColor(euiTheme, level)}
          />
        ))}
      </Chart>
    </div>
  );
};

/**
 * v.1 top panel of the Overview: a titled card, the critical + high count, and the 30-day trend
 * whose legend carries the per-level counts and picks the levels drawn.
 */
export const RiskPostureCardV1: React.FC<{ entities: OverviewEntity[]; links: OverviewLinks }> = ({
  entities,
  links,
}) => {
  const { euiTheme } = useEuiTheme();
  const trend = useMemo(() => getRiskLevelTrend(entities), [entities]);
  const highRisk = (point?: RiskLevelTrendPoint) => (point ? point.Critical + point.High : 0);
  const now = highRisk(trend.at(-1));
  const change = now - highRisk(trend.at(-2) ?? trend.at(-1));

  return (
    <OverviewCard title={TITLE} description={DESCRIPTION}>
      <EuiFlexGroup
        gutterSize="xl"
        alignItems="center"
        responsive={false}
        css={{ padding: euiTheme.size.l }}
      >
        <EuiFlexItem grow={false} css={{ minWidth: 220 }}>
          <EuiToolTip content="Show the critical- and high-risk entities in All entities">
            <a {...links.allEntities({ eaRiskLevels: 'Critical,High' })} css={blockLinkCss}>
              <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false}>
                <EuiFlexItem grow={false}>
                  <span
                    css={{
                      fontSize: 48,
                      lineHeight: 1.1,
                      fontWeight: euiTheme.font.weight.bold,
                      color: euiTheme.colors.textHeading,
                    }}
                  >
                    {now}
                  </span>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <ChangeIndicator value={change} title="Since yesterday" />
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiText size="s" color="subdued">
                {MAIN_METRIC}
              </EuiText>
            </a>
          </EuiToolTip>
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0 }}>
          <RiskLevelTrendChart points={trend} links={links} />
        </EuiFlexItem>
      </EuiFlexGroup>
    </OverviewCard>
  );
};
