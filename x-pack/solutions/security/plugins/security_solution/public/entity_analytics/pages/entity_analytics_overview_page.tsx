/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGrid, EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { SecurityPageName } from '../../app/types';
import { NoPrivileges } from '../../common/components/no_privileges';
import { PageLoader } from '../../common/components/page_loader';
import { SecuritySolutionPageWrapper } from '../../common/components/page_wrapper';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useEntityStoreStatus } from '../components/entity_store/hooks/use_entity_store';
import { useEntityEnginePrivileges } from '../components/entity_store/hooks/use_entity_engine_privileges';
import { EntityAnalyticsReadPrivilegesCallout } from '../components/entity_analytics_read_privileges_callout';
import { AssetCriticalitySection } from '../components/overview/asset_criticality_section/asset_criticality_section';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { EMPTY_ENTITY_FILTERS } from '../components/home/entities_grid/common';
import { TimeRangeSelector } from '../components/home/time_range_selector';
import { useEntityAnalyticsTimeRange } from '../components/home/use_entity_analytics_time_range';
import { WatchlistsSection } from '../components/overview/watchlists_section/watchlists_section';
import { useEntityAnalyticsReadAccess } from '../components/needs_attention/use_entity_analytics_read_access';
import { useRefreshOnCriticalityChange } from '../components/overview/use_refresh_on_criticality_change';
import { NeedsAttentionSection } from '../components/overview/needs_attention_section/needs_attention_section';
import { useOverviewAiBriefAction } from '../components/overview/ai_brief/use_overview_ai_brief_action';
import { useNeedsAttentionSignals } from '../components/needs_attention/use_needs_attention_signals';
import { RiskiestEntitiesSection } from '../components/overview/riskiest_entities_section/riskiest_entities_section';
import { EntityAnalyticsHomeHeader } from './entity_analytics_home_header';
import { EntityStoreDisabledEmptyPrompt } from './entity_store_disabled_empty_prompt';
import { OVERVIEW_PAGE_TITLE } from './translations';

export const EntityAnalyticsOverviewPage = React.memo(() => {
  const { euiTheme } = useEuiTheme();
  const spaceId = useSpaceId();
  const { data: entityStoreStatus, isLoading } = useEntityStoreStatus();
  const { timeRange, setTimeRange } = useEntityAnalyticsTimeRange();
  const entityEnginePrivilegesQuery = useEntityEnginePrivileges();
  const {
    readAccess,
    riskEngineReadPrivileges,
    anomalyPrivilegesQuery,
    alertsIndexPrivileges,
    alertsFeatureMissing,
  } = useEntityAnalyticsReadAccess();
  useRefreshOnCriticalityChange();

  // Without read access to the entity store there is nothing to show, so nothing is read either.
  const hasNoEntityStoreReadAccess =
    !entityEnginePrivilegesQuery.isError && !entityEnginePrivilegesQuery.data?.has_read_permissions;

  // Nothing is shown, so nothing is read, until the entity store is on.
  const isEntityStoreDisabled =
    entityStoreStatus?.status === 'not_installed' || entityStoreStatus?.status === 'stopped';
  const isEntityStoreReady =
    !isLoading &&
    entityStoreStatus?.status !== 'installing' &&
    !isEntityStoreDisabled &&
    !hasNoEntityStoreReadAccess;

  const { cards: needsAttentionCards, signalsEntityIds: needsAttentionSignalsEntityIds } =
    useNeedsAttentionSignals({
      page: 'overview',
      spaceId: spaceId ?? 'default',
      timeRange,
      entityFilters: EMPTY_ENTITY_FILTERS,
      readAccess,
      skip: !spaceId || !isEntityStoreReady,
      withTrends: false,
    });
  const needsAttentionIsWaitingForAccess =
    !spaceId ||
    readAccess.alerts === undefined ||
    readAccess.anomalies === undefined ||
    readAccess.risk === undefined;

  const aiBriefAction = useOverviewAiBriefAction({
    cards: needsAttentionCards,
    timeRange,
    isWaitingForAccess: needsAttentionIsWaitingForAccess,
  });

  const isRiskEngineReadPrivilegesLoading =
    riskEngineReadPrivileges.isLoading && !riskEngineReadPrivileges.isError;

  if (
    isLoading ||
    entityStoreStatus?.status === 'installing' ||
    entityEnginePrivilegesQuery.isLoading ||
    isRiskEngineReadPrivilegesLoading
  ) {
    return <PageLoader />;
  }

  return (
    <>
      <div
        data-test-subj="entityAnalyticsPrivilegesCalloutWrapper"
        css={css`
          padding: ${euiTheme.size.base} ${euiTheme.size.base} 0;
          &:empty {
            display: none;
          }
        `}
      >
        <EntityAnalyticsReadPrivilegesCallout
          riskEngineReadPrivileges={riskEngineReadPrivileges}
          entityEnginePrivileges={entityEnginePrivilegesQuery.data}
          anomalyPrivileges={anomalyPrivilegesQuery.data}
          alertsIndexPrivileges={alertsIndexPrivileges}
          alertsFeatureMissing={alertsFeatureMissing}
          id="entity-analytics-overview"
        />
      </div>
      {hasNoEntityStoreReadAccess ? (
        <SecuritySolutionPageWrapper data-test-subj="entityAnalyticsOverviewNoPrivileges">
          <NoPrivileges
            pageName={OVERVIEW_PAGE_TITLE.toLowerCase()}
            docLinkSelector={(docLinks) =>
              docLinks.securitySolution.entityAnalytics.riskScorePrerequisites
            }
          />
        </SecuritySolutionPageWrapper>
      ) : isEntityStoreDisabled ? (
        <EntityStoreDisabledEmptyPrompt title={OVERVIEW_PAGE_TITLE} />
      ) : (
        <>
          <EntityAnalyticsHomeHeader
            title={OVERVIEW_PAGE_TITLE}
            primaryActionItem={aiBriefAction}
          />
          <SecuritySolutionPageWrapper>
            <EuiFlexGroup direction="column" gutterSize="m" css={{ padding: euiTheme.size.base }}>
              <EuiFlexItem grow={false} css={{ alignSelf: 'flex-end' }}>
                <TimeRangeSelector timeRange={timeRange} onTimeRangeChange={setTimeRange} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFlexGrid columns={2} gutterSize="m">
                  <RiskiestEntitiesSection timeRange={timeRange} readAccess={readAccess} />
                  <NeedsAttentionSection
                    timeRange={timeRange}
                    cards={needsAttentionCards}
                    signalsEntityIds={needsAttentionSignalsEntityIds}
                    isWaitingForAccess={needsAttentionIsWaitingForAccess}
                  />
                </EuiFlexGrid>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFlexGrid columns={2} gutterSize="m">
                  <WatchlistsSection timeRange={timeRange} />
                  <AssetCriticalitySection timeRange={timeRange} />
                </EuiFlexGrid>
              </EuiFlexItem>
            </EuiFlexGroup>
          </SecuritySolutionPageWrapper>
        </>
      )}
      <SpyRoute pageName={SecurityPageName.entityAnalyticsOverview} />
    </>
  );
});

EntityAnalyticsOverviewPage.displayName = 'EntityAnalyticsOverviewPage';
