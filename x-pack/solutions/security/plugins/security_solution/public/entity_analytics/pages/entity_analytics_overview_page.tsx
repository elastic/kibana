/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGrid, EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { SecurityPageName } from '../../app/types';
import { PageLoader } from '../../common/components/page_loader';
import { SecuritySolutionPageWrapper } from '../../common/components/page_wrapper';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useEntityStoreStatus } from '../components/entity_store/hooks/use_entity_store';
import { AssetCriticalitySection } from '../components/overview/asset_criticality_section/asset_criticality_section';
import { TimeRangeSelector } from '../components/home/time_range_selector';
import { useEntityAnalyticsTimeRange } from '../components/home/use_entity_analytics_time_range';
import { WatchlistsSection } from '../components/overview/watchlists_section/watchlists_section';
import { useEntityAnalyticsReadAccess } from '../components/needs_attention/use_entity_analytics_read_access';
import { useRefreshOnCriticalityChange } from '../components/overview/use_refresh_on_criticality_change';
import { NeedsAttentionSection } from '../components/overview/needs_attention_section/needs_attention_section';
import { RiskiestEntitiesSection } from '../components/overview/riskiest_entities_section/riskiest_entities_section';
import { EntityAnalyticsHomeHeader } from './entity_analytics_home_header';
import { EntityStoreDisabledEmptyPrompt } from './entity_store_disabled_empty_prompt';
import { OVERVIEW_PAGE_TITLE } from './translations';

export const EntityAnalyticsOverviewPage = React.memo(() => {
  const { euiTheme } = useEuiTheme();
  const { data: entityStoreStatus, isLoading } = useEntityStoreStatus();
  const { timeRange, setTimeRange } = useEntityAnalyticsTimeRange();
  const { readAccess } = useEntityAnalyticsReadAccess();
  useRefreshOnCriticalityChange();

  if (isLoading || entityStoreStatus?.status === 'installing') return <PageLoader />;

  const isEntityStoreDisabled =
    entityStoreStatus?.status === 'not_installed' || entityStoreStatus?.status === 'stopped';

  return (
    <>
      {isEntityStoreDisabled ? (
        <EntityStoreDisabledEmptyPrompt title={OVERVIEW_PAGE_TITLE} />
      ) : (
        <>
          <EntityAnalyticsHomeHeader title={OVERVIEW_PAGE_TITLE} />
          <SecuritySolutionPageWrapper>
            <EuiFlexGroup direction="column" gutterSize="m" css={{ padding: euiTheme.size.base }}>
              <EuiFlexItem grow={false} css={{ alignSelf: 'flex-end' }}>
                <TimeRangeSelector timeRange={timeRange} onTimeRangeChange={setTimeRange} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFlexGrid columns={2} gutterSize="m">
                  <RiskiestEntitiesSection timeRange={timeRange} readAccess={readAccess} />
                  <NeedsAttentionSection timeRange={timeRange} readAccess={readAccess} />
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
