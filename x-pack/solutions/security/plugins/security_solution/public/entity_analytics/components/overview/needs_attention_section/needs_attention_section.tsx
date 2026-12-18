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
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { EMPTY_ENTITY_FILTERS } from '../../home/entities_grid/common';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../../home/entities_grid/hooks/use_entity_analytics_url_state';
import { useNeedsAttentionAccess } from '../../needs_attention/use_needs_attention_access';
import { useNeedsAttentionSignals } from '../../needs_attention/use_needs_attention_signals';
import { OverviewSection } from '../overview_section';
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
  tileEntityIds: Readonly<Record<SignalCardId, readonly string[]>>
): NeedsAttentionSummary => {
  if (statuses.includes('pending')) return { status: 'pending' };

  const readyCards = cards.filter((_, index) => statuses[index] === 'ready');
  if (readyCards.length === 0) return { status: 'unavailable' };

  return {
    status: 'ready',
    count: new Set(readyCards.flatMap(({ id }) => tileEntityIds[id])).size,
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
}

export const NeedsAttentionSection: React.FC<NeedsAttentionSectionProps> = ({ timeRange }) => {
  const spaceId = useSpaceId();
  const getLinkProps = useGetLinkProps();
  const { readAccess } = useNeedsAttentionAccess();
  const { cards, tileEntityIds } = useNeedsAttentionSignals({
    page: 'overview',
    spaceId: spaceId ?? 'default',
    timeRange,
    entityFilters: EMPTY_ENTITY_FILTERS,
    readAccess,
    skip: !spaceId,
    withTrends: false,
  });

  const getAllEntitiesLink = (params: Record<string, string>) =>
    getLinkProps({
      id: SecurityPageName.entityAnalyticsHomePage,
      path: `?${new URLSearchParams(params).toString()}`,
    });


  const isWaitingForAccess =
    !spaceId ||
    readAccess.alerts === undefined ||
    readAccess.anomalies === undefined ||
    readAccess.risk === undefined;
  const statuses = cards.map((card) => getSignalStatus(card, isWaitingForAccess));

  const summary = getNeedsAttentionSummary(statuses, cards, tileEntityIds);
  const summaryText = getSummaryText(summary);

  return (
    <OverviewSection
      title={NEEDS_ATTENTION_TITLE}
      subtitle={
        summary.status === 'pending' ? (
          <EuiSkeletonRectangle
            width={220}
            height={16}
            borderRadius="m"
            contentAriaLabel={SUMMARY_SKELETON_LABEL}
          />
        ) : (
          <EuiText size="s" color="subdued">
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
            />
          ),
        };
      })}
    />
  );
};
