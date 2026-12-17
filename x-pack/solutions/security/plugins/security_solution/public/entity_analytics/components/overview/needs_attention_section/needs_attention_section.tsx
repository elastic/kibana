/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiSkeletonRectangle, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';

import type { SignalCardData, SignalCardId } from '../../home/needs_attention_tiles/data';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { SecurityPageName } from '../../../../app/types';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../../home/entities_grid/hooks/use_entity_analytics_url_state';
import { OverviewSection } from '../overview_section';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { getEntityAnalyticsOverviewScopeId } from '../../../common/scope_time_ranges';
import { useOpenEntitiesInGraph } from '../use_open_entities_in_graph';
import { useCanOpenOverviewGraph } from '../use_can_open_overview_graph';
import { NeedsAttentionRow } from './needs_attention_row';
import type { SignalStatus } from './needs_attention_row';

const NEEDS_ATTENTION_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.needsAttention.title',
  { defaultMessage: 'Needs attention' }
);
const SUMMARY_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.needsAttention.summarySkeletonAriaLabel',
  { defaultMessage: 'entities matching a signal' }
);

const getSignalStatus = (
  { isLoading, hasCount, countIssue }: SignalCardData,
  isWaitingForAccess: boolean
): SignalStatus => {
  if (isLoading || isWaitingForAccess) return 'pending';
  return countIssue || !hasCount ? 'unavailable' : 'ready';
};

type NeedsAttentionSummary =
  | { status: 'pending' }
  | { status: 'unavailable' }
  | { status: 'ready'; count: number };

const getNeedsAttentionSummary = (
  statuses: readonly SignalStatus[],
  cards: readonly SignalCardData[],
  signalsEntityIds: Readonly<Record<SignalCardId, readonly string[]>>
): NeedsAttentionSummary => {
  if (statuses.includes('pending')) return { status: 'pending' };

  const readyCards = cards.filter((_, index) => statuses[index] === 'ready');
  if (readyCards.length === 0) return { status: 'unavailable' };

  return {
    status: 'ready',
    count: new Set(readyCards.flatMap(({ id }) => signalsEntityIds[id])).size,
  };
};

const getSummaryText = (summary: NeedsAttentionSummary): React.ReactNode => {
  if (summary.status === 'ready') {
    return (
      <FormattedMessage
        id="xpack.securitySolution.entityAnalytics.overview.needsAttention.summary"
        defaultMessage="{formattedCount} {count, plural, one {entity matches} other {entities match}} a signal in the selected period"
        values={{ count: summary.count, formattedCount: <strong>{summary.count}</strong> }}
      />
    );
  }
  if (summary.status === 'unavailable') {
    return i18n.translate(
      'xpack.securitySolution.entityAnalytics.overview.needsAttention.summaryUnavailable',
      {
        defaultMessage: 'No signal could be counted',
      }
    );
  }
};

interface NeedsAttentionSectionProps {
  timeRange: TimeRange;
  cards: SignalCardData[];
  signalsEntityIds: Readonly<Record<SignalCardId, readonly string[]>>;
  isWaitingForAccess: boolean;
}

export const NeedsAttentionSection: React.FC<NeedsAttentionSectionProps> = ({
  timeRange,
  cards,
  signalsEntityIds,
  isWaitingForAccess,
}) => {
  const getLinkProps = useGetLinkProps();

  const openInGraph = useOpenEntitiesInGraph({
    scopeId: getEntityAnalyticsOverviewScopeId(timeRange),
    origin: FLYOUT_ORIGIN.ENTITY_ANALYTICS_OVERVIEW,
  });
  const canOpenGraph = useCanOpenOverviewGraph();

  const getAllEntitiesLink = (params: Record<string, string>) =>
    getLinkProps({
      id: SecurityPageName.entityAnalyticsHomePage,
      path: `?${new URLSearchParams(params).toString()}`,
    });

  const statuses = cards.map((card) => getSignalStatus(card, isWaitingForAccess));

  const summary = getNeedsAttentionSummary(statuses, cards, signalsEntityIds);
  const summaryText = getSummaryText(summary);

  return (
    <OverviewSection
      title={NEEDS_ATTENTION_TITLE}
      subtitle={
        summary.status === 'pending' ? (
          <EuiSkeletonRectangle
            width={220}
            height={20}
            borderRadius="m"
            contentAriaLabel={SUMMARY_SKELETON_LABEL}
          />
        ) : (
          <EuiText size="xs" color="subdued">
            {summaryText}
          </EuiText>
        )
      }
      action={
        <EuiButton
          size="s"
          color="text"
          iconType="listBullet"
          {...getAllEntitiesLink({ [ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE]: timeRange })}
        >
          {i18n.translate(
            'xpack.securitySolution.entityAnalytics.overview.needsAttention.browseAllEntities',
            {
              defaultMessage: 'Browse all entities',
            }
          )}
        </EuiButton>
      }
      rows={cards.map((card, index) => {
        const status = statuses[index];
        const hasEntities = status === 'ready' && card.value > 0;
        const linkProps = getAllEntitiesLink({
          [ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE]: timeRange,
          [ENTITY_ANALYTICS_URL_PARAMS.ACTIVE_TILE]: card.id,
        });

        return {
          id: card.id,
          isClickable: hasEntities,
          content: (
            <NeedsAttentionRow
              card={card}
              status={status}
              hasEntities={hasEntities}
              timeRange={timeRange}
              linkProps={linkProps}
              onInvestigateInGraph={
                canOpenGraph
                  ? () =>
                      openInGraph({
                        entityIds: signalsEntityIds[card.id],
                        label: card.title,
                        entryPoint: 'overview_needs_attention',
                        mode: 'resolved',
                      })
                  : undefined
              }
            />
          ),
        };
      })}
    />
  );
};
