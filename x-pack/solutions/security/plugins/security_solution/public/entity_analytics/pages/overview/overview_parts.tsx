/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EA vision prototype: the custom building blocks of the Overview, for what EUI has no component.
 */

import React from 'react';
import { AreaSeries, Axis, Chart, CurveType, Position, ScaleType, Settings } from '@elastic/charts';
import type { EuiThemeComputed } from '@elastic/eui';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import type { EntityRiskLevels } from '../../../../common/api/entity_analytics/common';
import type { TrendPoint } from './overview_data';

export const getRiskLevelColor = (euiTheme: EuiThemeComputed, level: EntityRiskLevels) => {
  const { danger, risk, warning, neutral, unknown } = euiTheme.colors.severity;
  return { Critical: danger, High: risk, Moderate: warning, Low: neutral, Unknown: unknown }[level];
};

/** A change: red arrow up, green arrow down (risk going up is bad), a quiet dash when nothing moved. */
export const ChangeIndicator: React.FC<{ value?: number; title: string; decimals?: number }> = ({
  value,
  title,
  decimals = 0,
}) => {
  const rounded = value == null ? 0 : Number(value.toFixed(decimals));
  return (
    <EuiToolTip content={title} disableScreenReaderOutput>
      <EuiText size="s" tabIndex={0} aria-label={title} css={{ whiteSpace: 'nowrap' }}>
        {rounded === 0 ? (
          <EuiTextColor color="subdued">{'—'}</EuiTextColor>
        ) : (
          <EuiTextColor color={rounded > 0 ? 'danger' : 'success'}>
            {`${rounded > 0 ? '↑' : '↓'} ${Math.abs(rounded).toFixed(decimals)}`}
          </EuiTextColor>
        )}
      </EuiText>
    </EuiToolTip>
  );
};

type SizeToken = keyof EuiThemeComputed['size'];

/** What a prototype version can change for every panel of the Overview at once. */
export interface OverviewLayout {
  /** Inset of the panels' content: headers, footers, list rows, coverage cells. */
  panelPadding: SizeToken;
  /** The same inset on the left and right only, when it differs from the top and bottom. */
  panelPaddingHorizontal?: SizeToken;
  /** Space between a panel's title and the description under it. */
  titleGap?: SizeToken;
  /** Drop the footer link of the cards that have one. */
  hideCardFooters?: boolean;
  /** Draw the coverage strip at the bottom on a subdued background, without a border. */
  subduedCoverage?: boolean;
  /** Draw the big counts in the numeric typeface of the All entities metric cards. */
  numericMetricFont?: boolean;
  /** Follow the Security time range instead of the panels' fixed windows. */
  followTimeRange?: boolean;
  /**
   * Offer the AI brief as the header's primary action, "Generate AI brief", with the All entities
   * header's menu (Settings, docs) behind the three dots.
   */
  aiBriefPrimaryAction?: boolean;
  /** Needs attention: the signal names are links, as the entity names in Riskiest entities. */
  signalNameLinks?: boolean;
  /**
   * Needs attention: "Investigate in risk graph" on hover, as on the Riskiest entities rows. Opens
   * the Risk graph on the signal's entities, the riskiest of them first.
   */
  signalRiskGraphAction?: boolean;
  /**
   * Watchlists and Asset criticality: each row leads to how many of its members are at high risk,
   * out of all of them, backed by a short distribution bar of the members by risk level (the bar
   * of the entity flyout's Alerts section). The panels' descriptions sum that up.
   */
  riskDistributionBars?: boolean;
  /** Less space between a panel's description and its action, so longer descriptions fit a line. */
  tightHeaderGap?: boolean;
  /**
   * Coverage strip: each cell ends with an action (a small button into the settings or the
   * integrations) instead of a note, and the data sources beyond the first few fold into "+N".
   */
  coverageActions?: boolean;
}

/** The typeface of the All entities metric cards' values; sizes stay the panels' own. */
export const getMetricFontCss = (euiTheme: EuiThemeComputed) => ({
  fontFamily: `'Elastic UI Numeric', ${euiTheme.font.family}`,
  fontWeight: euiTheme.font.weight.bold,
});

const DEFAULT_LAYOUT: OverviewLayout = { panelPadding: 'm' };
const OverviewLayoutContext = React.createContext<OverviewLayout>(DEFAULT_LAYOUT);
export const OverviewLayoutProvider = OverviewLayoutContext.Provider;

export const useOverviewLayout = () => {
  const { euiTheme } = useEuiTheme();
  const {
    panelPadding,
    panelPaddingHorizontal,
    titleGap,
    hideCardFooters,
    subduedCoverage,
    numericMetricFont,
    followTimeRange,
    aiBriefPrimaryAction,
    signalNameLinks,
    signalRiskGraphAction,
    riskDistributionBars,
    tightHeaderGap,
    coverageActions,
  } = React.useContext(OverviewLayoutContext);
  const panelPaddingX = euiTheme.size[panelPaddingHorizontal ?? panelPadding];
  return {
    /** Top/bottom and left/right, as a `padding` value. */
    panelPadding: `${euiTheme.size[panelPadding]} ${panelPaddingX}`,
    panelPaddingX,
    titleGap: titleGap ? euiTheme.size[titleGap] : 0,
    hideCardFooters: Boolean(hideCardFooters),
    subduedCoverage: Boolean(subduedCoverage),
    numericMetricFont: Boolean(numericMetricFont),
    followTimeRange: Boolean(followTimeRange),
    aiBriefPrimaryAction: Boolean(aiBriefPrimaryAction),
    signalNameLinks: Boolean(signalNameLinks),
    signalRiskGraphAction: Boolean(signalRiskGraphAction),
    riskDistributionBars: Boolean(riskDistributionBars),
    tightHeaderGap: Boolean(tightHeaderGap),
    coverageActions: Boolean(coverageActions),
  };
};

/** A bordered card with a title, a description, actions on the right and an optional footer link. */
export const OverviewCard: React.FC<{
  title: string;
  description: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  'aria-label'?: string;
}> = ({ title, description, actions, footer, children, ...rest }) => {
  const { panelPadding, titleGap, hideCardFooters, tightHeaderGap } = useOverviewLayout();
  const sectionCss = { padding: panelPadding };
  return (
  <EuiPanel
    hasBorder
    paddingSize="none"
    component="section"
    aria-label={rest['aria-label'] ?? title}
    css={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}
  >
    <div css={sectionCss}>
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize={tightHeaderGap ? 's' : 'm'}
      >
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h2>{title}</h2>
          </EuiTitle>
          <EuiText size="xs" color="subdued" css={{ marginTop: titleGap }}>
            {description}
          </EuiText>
        </EuiFlexItem>
        {actions && <EuiFlexItem grow={false}>{actions}</EuiFlexItem>}
      </EuiFlexGroup>
    </div>
    <EuiHorizontalRule margin="none" />
    <div css={{ flexGrow: 1 }}>{children}</div>
    {footer && !hideCardFooters && (
      <>
        <EuiHorizontalRule margin="none" />
        <div css={sectionCss}>
          <EuiText size="xs">{footer}</EuiText>
        </div>
      </>
    )}
  </EuiPanel>
  );
};

/** A whole-row link in a card list: hover tint, a hairline between rows. */
export const useRowCss = () => {
  const { euiTheme } = useEuiTheme();
  const { panelPaddingX } = useOverviewLayout();
  return css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.m};
    padding: ${euiTheme.size.s} ${panelPaddingX};
    min-height: 56px;
    color: inherit;
    cursor: pointer;
    &:hover,
    &:focus-within {
      background: ${euiTheme.colors.backgroundBaseInteractiveHover};
      text-decoration: none;
    }
    li + li > & {
      border-top: ${euiTheme.border.thin};
    }
  `;
};

export const listCss = css`
  list-style: none;
  margin: 0;
  padding: 0;
`;

/** The review queue's progress: one square per queued entity, its risk colour until reviewed. */
export const ReviewTrack: React.FC<{ levels: EntityRiskLevels[]; reviewed: boolean[] }> = ({
  levels,
  reviewed,
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <span aria-hidden={true} css={{ display: 'inline-flex', gap: 2, marginRight: euiTheme.size.s }}>
      {levels.map((level, i) => (
        <span
          key={i}
          css={{
            width: 8,
            height: 8,
            borderRadius: 2,
            background: reviewed[i]
              ? euiTheme.colors.success
              : getRiskLevelColor(euiTheme, level),
          }}
        />
      ))}
    </span>
  );
};

/** A row's size against the biggest row; its critical and high parts in their risk colours. */
export const ConcentrationBar: React.FC<{
  count: number;
  max: number;
  critical: number;
  high: number;
}> = ({ count, max, critical, high }) => {
  const { euiTheme } = useEuiTheme();
  const pct = (part: number, of: number) => `${(part / Math.max(1, of)) * 100}%`;
  return (
    <span
      aria-hidden={true}
      css={{
        display: 'block',
        width: 96,
        height: 6,
        borderRadius: 3,
        background: euiTheme.colors.backgroundBaseSubdued,
        overflow: 'hidden',
      }}
    >
      {count > 0 && (
        <span css={{ display: 'flex', height: '100%', width: pct(count, max) }}>
          <span css={{ width: pct(critical, count), background: euiTheme.colors.severity.danger }} />
          <span css={{ width: pct(high, count), background: euiTheme.colors.severity.risk }} />
          <span css={{ flexGrow: 1, background: euiTheme.colors.borderBasePlain }} />
        </span>
      )}
    </span>
  );
};

const TREND_LABEL = i18n.translate('xpack.securitySolution.entityAnalytics.overview.trend.label', {
  defaultMessage: 'High-risk entities per day, last 30 days',
});
const HIGH_RISK = i18n.translate('xpack.securitySolution.entityAnalytics.overview.trend.highRisk', {
  defaultMessage: 'High-risk entities',
});
const CRITICAL = i18n.translate('xpack.securitySolution.entityAnalytics.overview.trend.critical', {
  defaultMessage: 'Of them critical',
});

/** The 30-day trend of high-risk entities, with its critical part. */
export const HighRiskTrendChart: React.FC<{ points: TrendPoint[] }> = ({ points }) => {
  const { euiTheme } = useEuiTheme();
  const chartBaseTheme = useElasticChartsTheme();
  const today = points.at(-1)?.x ?? Date.now();
  const formatDay = (x: number) =>
    today - x < 12 * 3_600_000
      ? i18n.translate('xpack.securitySolution.entityAnalytics.overview.trend.today', {
          defaultMessage: 'Today',
        })
      : new Date(x).toLocaleDateString(i18n.getLocale(), { month: 'short', day: 'numeric' });
  return (
    <div css={{ height: 120, width: '100%' }}>
      <Chart size={['100%', '100%']}>
        <Settings
          baseTheme={chartBaseTheme}
          locale={i18n.getLocale()}
          showLegend={false}
          ariaLabel={TREND_LABEL}
          theme={{ background: { color: 'transparent' }, areaSeriesStyle: { area: { opacity: 0.15 } } }}
        />
        <Axis
          id="x"
          position={Position.Bottom}
          ticks={3}
          tickFormat={formatDay}
          style={{ tickLine: { visible: false } }}
        />
        <Axis
          id="y"
          position={Position.Left}
          ticks={2}
          gridLine={{ visible: true, dash: [3, 3] }}
          style={{ tickLine: { visible: false }, axisLine: { visible: false } }}
        />
        <AreaSeries
          id="high"
          name={HIGH_RISK}
          xScaleType={ScaleType.Linear}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['high']}
          data={points}
          curve={CurveType.CURVE_MONOTONE_X}
          color={euiTheme.colors.severity.risk}
        />
        <AreaSeries
          id="critical"
          name={CRITICAL}
          xScaleType={ScaleType.Linear}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['critical']}
          data={points}
          curve={CurveType.CURVE_MONOTONE_X}
          color={euiTheme.colors.severity.danger}
        />
      </Chart>
    </div>
  );
};
