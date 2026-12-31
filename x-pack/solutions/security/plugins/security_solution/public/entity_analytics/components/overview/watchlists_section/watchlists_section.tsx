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
import { useNavigation } from '@kbn/security-solution-navigation';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import { RiskSeverity } from '../../../../../common/search_strategy';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { SecurityPageName } from '../../../../app/types';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { useGetWatchlists } from '../../../api/hooks/use_get_watchlists';
import { TabId } from '../../../pages/entity_analytics_management_header';
import { ENTITY_ANALYTICS_URL_PARAMS } from '../../home/entities_grid/hooks/use_entity_analytics_url_state';
import { OverviewSection } from '../overview_section';
import { useWatchlistRiskCounts } from './use_watchlist_risk_counts';
import type { WatchlistRiskCounts } from './watchlist_risk_counts_query';
import { COUNTS_UNAVAILABLE, WatchlistRow, WatchlistRowSkeleton } from './watchlist_row';
import type { WatchlistRowData } from './watchlist_row';
import { StatusMessage } from '../status_message';

const MAX_WATCHLIST_ROWS = 5;
const SKELETON_ROWS = 3;

const TITLE = i18n.translate('xpack.securitySolution.entityAnalytics.overview.watchlists.title', {
  defaultMessage: 'Watchlists',
});
const SUMMARY_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.watchlists.loading',
  { defaultMessage: 'watchlists' }
);
const UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.watchlists.unavailable',
  { defaultMessage: 'Watchlists could not be loaded' }
);
const NO_WATCHLISTS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.watchlists.noWatchlists',
  { defaultMessage: 'No watchlists yet' }
);

interface WatchlistsSectionProps {
  timeRange: TimeRange;
}

export const WatchlistsSection: React.FC<WatchlistsSectionProps> = ({ timeRange }) => {
  const spaceId = useSpaceId();
  const getLinkProps = useGetLinkProps();
  const { navigateTo } = useNavigation();
  const watchlistsQuery = useGetWatchlists();
  const countsQuery = useWatchlistRiskCounts(spaceId);

  const getAllEntitiesPath = (params: Record<string, string>) =>
    `?${new URLSearchParams({
      [ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE]: timeRange,
      ...params,
    }).toString()}`;
  const getAllEntitiesLink = (params: Record<string, string>) =>
    getLinkProps({
      id: SecurityPageName.entityAnalyticsHomePage,
      path: getAllEntitiesPath(params),
    });

  const isListLoading = watchlistsQuery.isLoading;
  const isListError = watchlistsQuery.isError;
  const hasCountsError = countsQuery.isError;
  const isPending = isListLoading || (!isListError && countsQuery.isLoading);
  const isEmpty = !isListError && !isListLoading && (watchlistsQuery.data ?? []).length === 0;

  const rows = watchlistsQuery.data
    ? buildWatchlistRows(watchlistsQuery.data, countsQuery.counts ?? {}).slice(
        0,
        MAX_WATCHLIST_ROWS
      )
    : [];
  // header
  const { distinctByLevel = {} } = countsQuery;
  const severeTotal = countSevereAmount(distinctByLevel);
  const memberTotal = Object.values(distinctByLevel).reduce((sum, count) => sum + count, 0);

  const getSubtitle = (): React.ReactNode => {
    if (isPending) {
      return (
        <EuiSkeletonRectangle
          width={220}
          height={16}
          borderRadius="m"
          contentAriaLabel={SUMMARY_SKELETON_LABEL}
        />
      );
    }
    if (isListError) return <StatusMessage size="xs">{UNAVAILABLE}</StatusMessage>;
    if (isEmpty) return <StatusMessage size="xs">{NO_WATCHLISTS}</StatusMessage>;
    if (hasCountsError) return <StatusMessage size="xs">{COUNTS_UNAVAILABLE}</StatusMessage>;
    if (memberTotal === 0) {
      return (
        <EuiText size="xs" color="subdued">
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.overview.watchlists.noMembers"
            defaultMessage="No members on any watchlist yet"
          />
        </EuiText>
      );
    }

    return (
      <EuiText size="xs" color="subdued">
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.overview.watchlists.summary"
          defaultMessage="{severeTotal} of {memberTotal} {memberTotal, plural, one {member is} other {members are}} critical or high risk"
          values={{ severeTotal, memberTotal }}
        />
      </EuiText>
    );
  };

  const getRowContents = () => {
    if (isPending) {
      return Array.from({ length: SKELETON_ROWS }, (_, index) => ({
        id: `loading-${index}`,
        content: <WatchlistRowSkeleton />,
      }));
    }
    if (isListError || isEmpty) return [];

    return rows.map((watchlist) => ({
      id: watchlist.id,
      isClickable: true,
      content: (
        <WatchlistRow
          watchlist={watchlist}
          hasCountsError={hasCountsError}
          linkProps={getAllEntitiesLink({ [ENTITY_ANALYTICS_URL_PARAMS.WATCHLISTS]: watchlist.id })}
          onRiskClick={(level) =>
            navigateTo({
              deepLinkId: SecurityPageName.entityAnalyticsHomePage,
              path: getAllEntitiesPath({
                [ENTITY_ANALYTICS_URL_PARAMS.WATCHLISTS]: watchlist.id,
                [ENTITY_ANALYTICS_URL_PARAMS.RISK_LEVELS]: level,
              }),
            })
          }
        />
      ),
    }));
  };

  return (
    <OverviewSection
      title={TITLE}
      subtitle={getSubtitle()}
      action={
        <EuiButton
          size="s"
          color="text"
          iconType="listBullet"
          {...getLinkProps({
            id: SecurityPageName.entityAnalyticsManagement,
            path: `/${TabId.Watchlists}`,
          })}
        >
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.overview.watchlists.viewAll"
            defaultMessage="View all"
          />
        </EuiButton>
      }
      rows={getRowContents()}
    />
  );
};

const buildWatchlistRows = (
  watchlists: ReadonlyArray<{ id?: string; name: string }>,
  counts: WatchlistRiskCounts
): WatchlistRowData[] =>
  watchlists
    .flatMap(({ id, name }) => {
      if (!id) return [];
      const byLevel = counts[id] ?? {};
      return [
        {
          id,
          name,
          byLevel,
          total: Object.values(byLevel).reduce((sum, count) => sum + count, 0),
          severeCount: countSevereAmount(byLevel),
        },
      ];
    })
    .sort(
      (a, b) =>
        // Watchlists with the most critical or high-risk members go on top
        // Then ties by critical count, then total count, then name
        b.severeCount - a.severeCount ||
        (b.byLevel[RiskSeverity.Critical] ?? 0) - (a.byLevel[RiskSeverity.Critical] ?? 0) ||
        b.total - a.total ||
        a.name.localeCompare(b.name)
    );

const countSevereAmount = (byLevel: Record<string, number>) => {
  return (byLevel[RiskSeverity.Critical] ?? 0) + (byLevel[RiskSeverity.High] ?? 0);
};
