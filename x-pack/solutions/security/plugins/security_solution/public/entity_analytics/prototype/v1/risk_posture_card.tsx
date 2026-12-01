/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AnnotationDomainType,
  AreaSeries,
  Axis,
  Chart,
  CurveType,
  LineAnnotation,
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
  useEuiFontSize,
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
  METRIC_LINE_HEIGHT,
  MetricTrendBadge,
  VS_PREVIOUS_PERIOD,
} from '../../components/home/needs_attention_tiles/signal_card';
import {
  OverviewCard,
  getMetricFontCss,
  getRiskLevelColor,
} from '../../pages/overview/overview_parts';
import { useOverviewPeriod } from '../../pages/overview/overview_period';
import {
  LEVEL_LABEL,
  blockLinkCss,
  type OverviewLinks,
} from '../../pages/overview/overview_cards';
import { RiskSpikeFlag, getRiskSpikes, type RiskSpike } from './risk_spikes';

const TITLE = 'Risk posture';
const DESCRIPTION = 'Entities by risk level';
const MAIN_METRIC = 'Critical- and high-risk entities';
const CHART_LABEL = 'Entities by risk level per day';
const SHOW_ENTITIES_CLASS = 'eaRiskPostureShowEntities';
const CHART_HEIGHT = 200;
/** Height kept free above the plot for the spike flags. */
const FLAG_ROOM = 28;
/** Half a flag's width: how far a flag on the last day reaches past the plot. */
const FLAG_OVERHANG = 36;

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

const RiskLevelTrendChart: React.FC<{
  points: RiskLevelTrendPoint[];
  /** The days flagged above the chart, each with an AI summary of what happened. */
  spikes: RiskSpike[];
  links: OverviewLinks;
  ariaLabel: string;
  onOpen?: (entity: OverviewEntity) => void;
}> = ({ points, spikes, links, ariaLabel, onOpen }) => {
  const { euiTheme } = useEuiTheme();
  const chartBaseTheme = useElasticChartsTheme();
  const { setContainer, isApplied } = useSeriesHiddenByDefault(HIDDEN_BY_DEFAULT);
  const today = points.at(-1)?.x ?? Date.now();
  const formatDay = (x: number) =>
    today - x < 12 * 3_600_000
      ? 'Today'
      : new Date(x).toLocaleDateString(i18n.getLocale(), { month: 'short', day: 'numeric' });

  const counts = points.at(-1);

  /**
   * The end of each legend row: today's number of entities at that level, shown whether or not the
   * level is drawn, and on hover a shortcut to those entities (what the level tiles used to do).
   */
  const LevelCountAction = useMemo<LegendAction>(
    () =>
      ({ label }) => {
        const level = RISK_LEVELS.find((candidate) => LEVEL_LABEL[candidate] === label);
        if (!level) return null;
        const title = `Show the ${label.toLowerCase()} entities in All entities`;
        return (
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
            <EuiToolTip content={title} disableScreenReaderOutput>
              <EuiButtonIcon
                {...links.allEntities({ eaRiskLevels: level })}
                className={SHOW_ENTITIES_CLASS}
                iconType="list"
                size="xs"
                color="text"
                aria-label={title}
                data-test-subj={`eaRiskPostureShowEntities-${level}`}
              />
            </EuiToolTip>
            <EuiText
              size="xs"
              css={{
                minWidth: 24,
                textAlign: 'right',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: euiTheme.font.weight.semiBold,
              }}
              data-test-subj={`eaRiskPostureLevelCount-${level}`}
            >
              {counts?.[level] ?? 0}
            </EuiText>
          </EuiFlexGroup>
        );
      },
    [links, counts, euiTheme]
  );

  return (
    <div
      ref={setContainer}
      css={{
        position: 'absolute',
        inset: 0,
        visibility: isApplied ? 'visible' : 'hidden',
        // The legend sizes its action slot for one icon; ours also holds the count.
        '.echLegendItem__action': { maxWidth: 'none', flexShrink: 0 },
        [`.echLegendItem:not(:hover):not(:focus-within) .${SHOW_ENTITIES_CLASS}`]: { opacity: 0 },
      }}
    >
      <Chart size={['100%', '100%']}>
        <Settings
          baseTheme={chartBaseTheme}
          locale={i18n.getLocale()}
          ariaLabel={ariaLabel}
          showLegend
          legendPosition={Position.Right}
          legendSize={200}
          legendAction={LevelCountAction}
          theme={{
            background: { color: 'transparent' },
            areaSeriesStyle: { area: { opacity: 0.2 } },
            // Room for the spike flags: above the plot, and beside it for a flag on the last day.
            chartMargins: {
              top: spikes.length ? FLAG_ROOM : 0,
              right: spikes.some(({ daysAgo }) => daysAgo === 0) ? FLAG_OVERHANG : 0,
            },
          }}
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
        {spikes.map((spike) => (
          <LineAnnotation
            key={spike.x}
            id={`eaRiskPostureSpike-${spike.x}`}
            domainType={AnnotationDomainType.XDomain}
            dataValues={[{ dataValue: spike.x }]}
            marker={<RiskSpikeFlag spike={spike} onOpen={onOpen} />}
            markerPosition={Position.Top}
            hideTooltips
            style={{
              line: { strokeWidth: 1, stroke: euiTheme.colors.danger, dash: [3, 3], opacity: 1 },
            }}
          />
        ))}
      </Chart>
    </div>
  );
};

const highRisk = (point?: RiskLevelTrendPoint) => (point ? point.Critical + point.High : 0);

/**
 * v.1 top panel of the Overview: a titled card with, in one row, the critical + high count and the
 * trend over the rest of the width. The count reads like a Needs attention tile of All entities:
 * its label, the number, then the change since the previous period. The trend's legend carries the
 * per-level counts and picks the levels drawn; flags above its spikes open an AI summary of that
 * day. It reports on the Security time range, set in the page's search bar.
 */
export const RiskPostureCardV1: React.FC<{
  entities: OverviewEntity[];
  links: OverviewLinks;
  /** Opens the flyout of an entity a spike's AI summary names. */
  onOpen?: (entity: OverviewEntity) => void;
}> = ({ entities, links, onOpen }) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize: labelFontSize } = useEuiFontSize('s');
  const period = useOverviewPeriod();
  const trend = useMemo(
    () => getRiskLevelTrend(entities, period.trendPoints),
    [entities, period.trendPoints]
  );
  const spikes = useMemo(() => getRiskSpikes(entities, trend), [entities, trend]);
  const now = highRisk(trend.at(-1));
  const change = now - highRisk(trend[0]);

  return (
    <OverviewCard title={TITLE} description={`${DESCRIPTION} ${period.phrase}`}>
      <EuiFlexGroup
        gutterSize="xl"
        alignItems="flexStart"
        responsive={false}
        css={{ padding: `${euiTheme.size.base} ${euiTheme.size.l}` }}
      >
        <EuiFlexItem grow={false} css={{ whiteSpace: 'nowrap' }}>
          <EuiToolTip content="Show the critical- and high-risk entities in All entities">
            <a
              {...links.allEntities({ eaRiskLevels: 'Critical,High' })}
              css={[blockLinkCss, {
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  paddingTop: euiTheme.size.l,
                },
              ]}
            >
              <EuiText
                data-test-subj="eaRiskPostureMainMetricLabel"
                css={{
                  fontSize: labelFontSize,
                  fontWeight: euiTheme.font.weight.bold,
                  lineHeight: METRIC_LINE_HEIGHT,
                  marginBlockEnd: euiTheme.size.s,
                }}
              >
                {MAIN_METRIC}
              </EuiText>
              <span
                data-test-subj="eaRiskPostureMainMetric"
                css={{
                  ...getMetricFontCss(euiTheme),
                  fontSize: 48,
                  lineHeight: METRIC_LINE_HEIGHT,
                  color: euiTheme.colors.textHeading,
                }}
              >
                {now}
              </span>
              <MetricTrendBadge delta={change} label={VS_PREVIOUS_PERIOD} />
            </a>
          </EuiToolTip>
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0, height: CHART_HEIGHT, position: 'relative' }}>
          <RiskLevelTrendChart
            points={trend}
            spikes={spikes}
            links={links}
            ariaLabel={`${CHART_LABEL}, ${period.phrase}`}
            onOpen={onOpen}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </OverviewCard>
  );
};
