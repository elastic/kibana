/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSkeletonRectangle,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import { SecurityPageName } from '../../../../app/types';
import { RiskEnginePrivilegesCallOut } from '../../risk_engine_privileges_callout';
import { TrendBadge } from '../../trend_badge';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../../home/entities_grid/hooks/use_entity_analytics_url_state';
import { QUERY_TIMEOUT_MS } from '../../home/queries/query_timeout';
import type { TimeRange } from '../../home/queries/time_range';
import { TimeRangeSelector } from '../../home/time_range_selector';
import { RiskPostureChart } from './risk_posture_chart';
import { RiskPostureLegend } from './risk_posture_legend';
import { POSTURE_LEVELS } from './risk_posture_types';
import type { LevelCounts, PostureLevel, PosturePoint } from './risk_posture_types';
import {
  ALL_LEVELS_HEADLINE,
  COUNTS_FAILED,
  FAILED_TITLE,
  NOT_ENOUGH_HISTORY_BODY,
  NOT_ENOUGH_HISTORY_TITLE,
  PRIVILEGES_FAILED,
  RISK_POSTURE_TITLE,
  STORE_UNAVAILABLE,
  VS_PREVIOUS_PERIOD,
  getHeadlineLabel,
  getHeadlineLevelPart,
  getHeadlineLinkLabel,
  getSubtitle,
  getTimedOutTitle,
} from './translations';
import { useRiskPosture } from './use_risk_posture';
import { StatusMessage } from '../status_message';

const SIDE_COLUMN_WIDTH = 220;
const DEFAULT_SELECTED_LEVELS: readonly PostureLevel[] = ['Critical', 'High'];

// The levels in severity order
const sortLevels = (levels: readonly PostureLevel[]): PostureLevel[] =>
  POSTURE_LEVELS.filter((level) => levels.includes(level));

const sumLevels = (counts: LevelCounts | null, levels: readonly PostureLevel[]): number | null =>
  counts === null ? null : levels.reduce((sum, level) => sum + counts[level], 0);

interface Headline {
  value: number;
  change: number | null;
}
const getHeadline = (
  points: readonly PosturePoint[],
  levels: readonly PostureLevel[]
): Headline | undefined => {
  const newest = sumLevels(points.at(-1)?.counts ?? null, levels);
  if (newest === null) return undefined;
  const oldest = sumLevels(points[0]?.counts ?? null, levels);
  return { value: newest, change: oldest === null ? null : newest - oldest };
};

const getLevelsLabel = (levels: readonly PostureLevel[]): string => {
  const sorted = sortLevels(levels);
  const locale = i18n.getLocale();
  if (sorted.length === POSTURE_LEVELS.length) return ALL_LEVELS_HEADLINE;
  const parts = sorted.map((level, index) =>
    getHeadlineLevelPart(level, index === sorted.length - 1)
  );
  const list = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(parts);
  const label = getHeadlineLabel(list);
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
};

interface RiskPostureSectionProps {
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
}

export const RiskPostureSection: React.FC<RiskPostureSectionProps> = ({
  timeRange,
  onTimeRangeChange,
}) => {
  const { euiTheme } = useEuiTheme();
  const getLinkProps = useGetLinkProps();
  const { privileges, canRead, counts, series } = useRiskPosture(timeRange);

  const [selectedLevels, setSelectedLevels] =
    useState<readonly PostureLevel[]>(DEFAULT_SELECTED_LEVELS);
  const [highlightedLevel, setHighlightedLevel] = useState<PostureLevel | null>(null);

  const toggleLevel = useCallback((level: PostureLevel) => {
    setSelectedLevels((current) => {
      if (!current.includes(level)) return sortLevels([...current, level]);
      // always keep at least one level selected
      return current.length === 1 ? current : current.filter((shown) => shown !== level);
    });
  }, []);

  const getAllEntitiesLink = (levels: readonly PostureLevel[]) =>
    getLinkProps({
      id: SecurityPageName.entityAnalyticsHomePage,
      path: `?${new URLSearchParams({
        [ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE]: timeRange,
        [ENTITY_ANALYTICS_URL_PARAMS.RISK_LEVELS]: levels.join(','),
      }).toString()}`,
    });

  let headline: Headline | undefined;
  if (series.status === 'ready') {
    headline = getHeadline(series.points, selectedLevels);
  } else if (counts.status === 'ready') {
    headline = { value: sumLevels(counts.levels, selectedLevels) ?? 0, change: null };
  }

  const renderHeadline = () => {
    if (!headline) {
      return counts.status === 'loading' ? (
        <EuiSkeletonRectangle width={80} height={60} borderRadius="m" />
      ) : (
        <StatusMessage>{COUNTS_FAILED}</StatusMessage>
      );
    }

    const label = getLevelsLabel(selectedLevels);
    const { value, change } = headline;
    return (
      <EuiToolTip content={getHeadlineLinkLabel(label)}>
        <a
          {...getAllEntitiesLink(selectedLevels)}
          data-test-subj="riskPostureHeadline"
          css={{
            display: 'block',
            color: 'inherit',
            textDecoration: 'none',
            '&:hover': { textDecoration: 'none' },
            paddingTop: euiTheme.size.l,
          }}
        >
          <EuiText
            size="s"
            css={{ fontWeight: euiTheme.font.weight.bold, marginBottom: euiTheme.size.s }}
          >
            {label}
          </EuiText>
          <span
            css={{
              fontSize: euiTheme.size.xxxl,
              lineHeight: 1.2,
              fontWeight: euiTheme.font.weight.bold,
            }}
          >
            {value.toLocaleString()}
          </span>
          {!!change && (
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
              <EuiFlexItem grow={false}>
                <TrendBadge delta={change} data-test-subj="riskPostureChange" />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s" color="subdued">
                  {VS_PREVIOUS_PERIOD}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </a>
      </EuiToolTip>
    );
  };

  const renderChart = () => {
    switch (series.status) {
      case 'ready':
        if (series.points.filter(({ counts: pointCounts }) => pointCounts !== null).length < 2) {
          return (
            <EuiEmptyPrompt
              titleSize="xs"
              iconType="chartAreaStack"
              title={<h4>{NOT_ENOUGH_HISTORY_TITLE}</h4>}
              body={<p>{NOT_ENOUGH_HISTORY_BODY}</p>}
              data-test-subj="riskPostureNotEnoughHistory"
            />
          );
        }
        return (
          <RiskPostureChart
            points={series.points}
            timeRange={timeRange}
            selectedLevels={sortLevels(selectedLevels)}
            highlightedLevel={highlightedLevel}
          />
        );
      case 'failed':
      case 'timed_out':
        return (
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={
              series.status === 'timed_out'
                ? getTimedOutTitle(QUERY_TIMEOUT_MS / 1000)
                : FAILED_TITLE
            }
            data-test-subj="riskPostureSeriesError"
          />
        );
      default:
        return <EuiSkeletonRectangle width="100%" height={200} borderRadius="m" />;
    }
  };

  const renderBody = () => {
    if (privileges.isLoading && privileges.isError) {
      return (
        <div css={{ padding: euiTheme.size.l }}>
          <StatusMessage>{PRIVILEGES_FAILED}</StatusMessage>
        </div>
      );
    }
    if (privileges.isLoading) {
      return (
        <div css={{ padding: euiTheme.size.l }}>
          <EuiSkeletonRectangle width="100%" height={200} borderRadius="m" />
        </div>
      );
    }
    if (!canRead) {
      return (
        <div css={{ padding: euiTheme.size.l }}>
          <RiskEnginePrivilegesCallOut privileges={privileges} />
        </div>
      );
    }
    if (counts.status === 'unavailable') {
      return (
        <div css={{ padding: euiTheme.size.l }}>
          <StatusMessage>{STORE_UNAVAILABLE}</StatusMessage>
        </div>
      );
    }
    return (
      <EuiFlexGroup
        gutterSize="xl"
        alignItems="flexStart"
        responsive={false}
        wrap
        css={{ padding: euiTheme.size.l }}
      >
        <EuiFlexItem
          grow={false}
          css={{
            width: SIDE_COLUMN_WIDTH,
            marginBlock: !headline ? 'auto' : undefined,
          }}
        >
          {renderHeadline()}
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 280 }}>{renderChart()}</EuiFlexItem>
        <EuiFlexItem grow={false} css={{ width: SIDE_COLUMN_WIDTH }}>
          <RiskPostureLegend
            levelCounts={counts.status === 'ready' ? counts.levels : undefined}
            isLoadingCounts={counts.status === 'loading'}
            selectedLevels={selectedLevels}
            onLevelToggle={toggleLevel}
            onLevelHighlight={setHighlightedLevel}
            getLevelLinkProps={(level) => getAllEntitiesLink([level])}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  };

  return (
    <EuiPanel hasBorder paddingSize="none" role="region" aria-label={RISK_POSTURE_TITLE}>
      <EuiFlexGroup
        alignItems="center"
        gutterSize="m"
        responsive={false}
        css={{ padding: `${euiTheme.size.base} ${euiTheme.size.l}` }}
      >
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h2>{RISK_POSTURE_TITLE}</h2>
          </EuiTitle>
          <EuiText size="xs" color="subdued" css={{ marginTop: euiTheme.size.xs }}>
            {getSubtitle(timeRange)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <TimeRangeSelector timeRange={timeRange} onTimeRangeChange={onTimeRangeChange} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <div css={{ borderTop: euiTheme.border.thin }}>{renderBody()}</div>
    </EuiPanel>
  );
};
