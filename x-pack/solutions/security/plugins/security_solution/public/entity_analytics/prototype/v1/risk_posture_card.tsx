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
  Position,
  ScaleType,
  Settings,
  type LegendAction,
} from '@elastic/charts';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import type { EntityRiskLevels } from '../../../../common/api/entity_analytics/common';
import { getRiskLevel } from '../../../../common/entity_analytics/risk_engine/risk_levels';
import {
  RISK_LEVELS,
  getRiskChange,
  getRiskLevelTrend,
  isHighRisk,
  type OverviewEntity,
  type RiskLevelTrendPoint,
} from '../../pages/overview/overview_data';
import {
  ChangeIndicator,
  OverviewCard,
  getMetricFontCss,
  getRiskLevelColor,
} from '../../pages/overview/overview_parts';
import { useOverviewPeriod, type OverviewPeriod } from '../../pages/overview/overview_period';
import {
  LEVEL_LABEL,
  blockLinkCss,
  type OverviewLinks,
} from '../../pages/overview/overview_cards';
import { GlobalTimeRangePicker } from './time_range_picker';

const TITLE = 'Risk posture';
const DESCRIPTION = 'Entities by risk level';
const MAIN_METRIC = 'Critical- and high-risk entities';
const CHART_LABEL = 'Entities by risk level per day';
const AI_SUMMARY = 'AI summary';
const SHOW_ENTITIES_CLASS = 'eaRiskPostureShowEntities';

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
  links: OverviewLinks;
  ariaLabel: string;
}> = ({ points, links, ariaLabel }) => {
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

const highRisk = (point?: RiskLevelTrendPoint) => (point ? point.Critical + point.High : 0);

const joinAnd = (items: React.ReactNode[]) =>
  items.flatMap((item, i) => [
    i === 0 ? '' : i === items.length - 1 ? ' and ' : ', ',
    <React.Fragment key={i}>{item}</React.Fragment>,
  ]);

/** A templated read of the panel's own numbers: the change, who went critical, and what they share. */
const getSummary = (
  entities: OverviewEntity[],
  trend: RiskLevelTrendPoint[],
  { days, phrase }: OverviewPeriod,
  onOpen?: (entity: OverviewEntity) => void
) => {
  const now = highRisk(trend.at(-1));
  const before = highRisk(trend[0]);
  // Only worth saying when there are days in between to compare with.
  const isPeak = trend.length > 2 && now > before && now >= Math.max(...trend.map(highRisk));
  const critical = trend.at(-1)?.Critical ?? 0;
  const turnedCritical = entities.filter((e) => e.level === 'Critical' && e.isNewToCritical);
  const newlyHigh = entities.filter(
    (e) => isHighRisk(e.level) && !isHighRisk(getRiskLevel(e.risk - getRiskChange(e, days)))
  );
  const byWatchlist = new Map<string, number>();
  newlyHigh.forEach((e) =>
    e.watchlists.forEach((name) => byWatchlist.set(name, (byWatchlist.get(name) ?? 0) + 1))
  );
  const [watchlist, onWatchlist] = [...byWatchlist].sort((a, b) => b[1] - a[1])[0] ?? [];

  return (
    <>
      {'Critical- and high-risk entities '}
      {now > before ? `rose from ${before} to ` : now < before ? `fell from ${before} to ` : 'held at '}
      <strong>{now}</strong>
      {` ${phrase}`}
      {isPeak ? ', the most in this period. ' : '. '}
      {watchlist && onWatchlist >= 2 ? (
        <>
          {`${onWatchlist} of the ${newlyHigh.length} new ones are on the `}
          <strong>{watchlist}</strong>
          {' watchlist. '}
        </>
      ) : null}
      {turnedCritical.length > 0 ? (
        <>
          {joinAnd(
            turnedCritical.slice(0, 2).map((e) => (
              <EuiLink
                onClick={() => onOpen?.(e)}
                title={`Open ${e.name}`}
                data-test-subj="eaRiskPostureAiSummaryEntity"
              >
                {e.name}
              </EuiLink>
            ))
          )}
          {turnedCritical.length > 2 ? ` and ${turnedCritical.length - 2} more` : ''}
          {' turned critical today.'}
        </>
      ) : critical > 0 ? (
        `${critical} ${critical === 1 ? 'is' : 'are'} critical.`
      ) : null}
    </>
  );
};

const AiSummary: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <section
      aria-label={AI_SUMMARY}
      data-test-subj="eaRiskPostureAiSummary"
      css={{
        padding: `${euiTheme.size.m} ${euiTheme.size.base}`,
        borderRadius: euiTheme.border.radius.control,
        background: euiTheme.colors.backgroundBaseSubdued,
        border: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseAssistance}`,
      }}
    >
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiIcon type="sparkles" size="s" color={euiTheme.colors.textAssistance} aria-hidden />
        <EuiTitle size="xxs">
          <h3>{AI_SUMMARY}</h3>
        </EuiTitle>
      </EuiFlexGroup>
      <EuiText size="xs" css={{ marginTop: euiTheme.size.xs }}>
        {children}
      </EuiText>
    </section>
  );
};

/**
 * v.1 top panel of the Overview: a titled card, the critical + high count with an AI summary under
 * it, and the trend whose legend carries the per-level counts and picks the levels drawn. The date
 * picker in its header sets the Security time range, which the whole Overview reports on.
 */
export const RiskPostureCardV1: React.FC<{
  entities: OverviewEntity[];
  links: OverviewLinks;
  /** Opens the flyout of an entity the AI summary names. */
  onOpen?: (entity: OverviewEntity) => void;
}> = ({ entities, links, onOpen }) => {
  const { euiTheme } = useEuiTheme();
  const period = useOverviewPeriod();
  const trend = useMemo(
    () => getRiskLevelTrend(entities, period.trendPoints),
    [entities, period.trendPoints]
  );
  const summary = useMemo(
    () => getSummary(entities, trend, period, onOpen),
    [entities, trend, period, onOpen]
  );
  const now = highRisk(trend.at(-1));
  const change = now - highRisk(trend[0]);

  return (
    <OverviewCard
      title={TITLE}
      description={`${DESCRIPTION} ${period.phrase}`}
      actions={<GlobalTimeRangePicker />}
    >
      <EuiFlexGroup
        gutterSize="xl"
        alignItems="stretch"
        responsive={false}
        css={{ padding: euiTheme.size.l }}
      >
        <EuiFlexItem
          grow={false}
          css={{
            flex: '0 1 360px',
            minWidth: 280,
            // 16px + 4px between the metric and the AI summary.
            gap: `calc(${euiTheme.size.base} + ${euiTheme.size.xs})`,
            alignItems: 'stretch',
          }}
        >
          <EuiToolTip content="Show the critical- and high-risk entities in All entities">
            <a {...links.allEntities({ eaRiskLevels: 'Critical,High' })} css={blockLinkCss}>
              <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false}>
                <EuiFlexItem grow={false}>
                  <span
                    data-test-subj="eaRiskPostureMainMetric"
                    css={{
                      ...getMetricFontCss(euiTheme),
                      fontSize: 48,
                      lineHeight: 1.1,
                      color: euiTheme.colors.textHeading,
                    }}
                  >
                    {now}
                  </span>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <ChangeIndicator value={change} title={`Change ${period.phrase}`} />
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiText size="s" color="subdued">
                {MAIN_METRIC}
              </EuiText>
            </a>
          </EuiToolTip>
          <AiSummary>{summary}</AiSummary>
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0, minHeight: 200, position: 'relative' }}>
          <RiskLevelTrendChart
            points={trend}
            links={links}
            ariaLabel={`${CHART_LABEL}, ${period.phrase}`}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </OverviewCard>
  );
};
