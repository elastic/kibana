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

import type { SignalCardData } from '../../home/needs_attention_tiles/data';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { EMPTY_ENTITY_FILTERS } from '../../home/entities_grid/common';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../../home/entities_grid/hooks/use_entity_analytics_url_state';
import type { ReadAccess } from '../../home/entities_grid';
import { useNeedsAttentionSignals } from '../../needs_attention/use_needs_attention_signals';
import { OverviewSection } from '../overview_section';
import { useAllEntitiesLinks } from '../use_all_entities_links';
import { NeedsAttentionRow } from './needs_attention_row';
import type { SignalStatus } from './needs_attention_row';
import { StatusMessage } from '../status_message';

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

interface NeedsAttentionSectionProps {
  timeRange: TimeRange;
  readAccess: ReadAccess;
}

export const NeedsAttentionSection: React.FC<NeedsAttentionSectionProps> = ({
  timeRange,
  readAccess,
}) => {
  const spaceId = useSpaceId();
  const { getAllEntitiesLink } = useAllEntitiesLinks(timeRange);
  const { cards, tileEntityIds } = useNeedsAttentionSignals({
    page: 'overview',
    spaceId: spaceId ?? 'default',
    timeRange,
    entityFilters: EMPTY_ENTITY_FILTERS,
    readAccess,
    skip: !spaceId,
    withTrends: false,
  });

  const isWaitingForAccess =
    !spaceId ||
    readAccess.alerts === undefined ||
    readAccess.anomalies === undefined ||
    readAccess.risk === undefined;
  const statuses = cards.map((card) => getSignalStatus(card, isWaitingForAccess));

  const getSummary = (): React.ReactNode => {
    if (statuses.includes('pending')) {
      return (
        <EuiSkeletonRectangle
          width={220}
          height={16}
          borderRadius="m"
          contentAriaLabel={SUMMARY_SKELETON_LABEL}
        />
      )
    }

    const readyCards = cards.filter((_, index) => statuses[index] === 'ready');

    if (readyCards.length === 0) {
      return (
        <StatusMessage size="xs">
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.overview.needsAttention.summaryUnavailable"
            defaultMessage="No signal could be counted"
          />
        </StatusMessage>
      );
    }

    const count = new Set(readyCards.flatMap(({ id }) => tileEntityIds[id])).size;
    return (
      <EuiText size="xs" color="subdued">
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.overview.needsAttention.summary"
          defaultMessage="{formattedCount} {count, plural, one {entity matches} other {entities match}} a signal in the selected period"
          values={{ count, formattedCount: <strong>{count}</strong> }}
        />
      </EuiText>
    );
  }

  return (
    <OverviewSection
      title={NEEDS_ATTENTION_TITLE}
      subtitle={getSummary()}
      action={
        <EuiButton
          size="s"
          color="text"
          iconType="listBullet"
          {...getAllEntitiesLink({})}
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
