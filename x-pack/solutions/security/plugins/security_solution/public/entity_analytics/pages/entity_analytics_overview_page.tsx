/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { SecurityPageName } from '../../app/types';
import { PageLoader } from '../../common/components/page_loader';
import { SpyRoute } from '../../common/utils/route/spy_routes';
import { useEntityStoreStatus } from '../components/entity_store/hooks/use_entity_store';
import { EntityAnalyticsHomeHeader } from './entity_analytics_home_header';
import { EntityStoreDisabledEmptyPrompt } from './entity_store_disabled_empty_prompt';
import { OVERVIEW_PAGE_TITLE } from './translations';

export const EntityAnalyticsOverviewPage = React.memo(() => {
  const { data: entityStoreStatus, isLoading } = useEntityStoreStatus();

  if (isLoading || entityStoreStatus?.status === 'installing') return <PageLoader />;

  const isEntityStoreDisabled =
    entityStoreStatus?.status === 'not_installed' || entityStoreStatus?.status === 'stopped';

  return (
    <>
      {isEntityStoreDisabled ? (
        <EntityStoreDisabledEmptyPrompt title={OVERVIEW_PAGE_TITLE} />
      ) : (
        <EntityAnalyticsHomeHeader title={OVERVIEW_PAGE_TITLE} />
      )}
      <SpyRoute pageName={SecurityPageName.entityAnalyticsOverview} />
    </>
  );
});

EntityAnalyticsOverviewPage.displayName = 'EntityAnalyticsOverviewPage';
