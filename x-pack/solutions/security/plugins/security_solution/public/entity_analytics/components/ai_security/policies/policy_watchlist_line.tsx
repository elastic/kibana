/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink, EuiText } from '@elastic/eui';
import { SecurityPageName } from '../../../../app/types';
import { useGetSecuritySolutionLinkProps } from '../../../../common/components/links';
import { useEntityStoreStatus } from '../../entity_store/hooks/use_entity_store';
import { usePolicyWatchlist } from '../hooks/use_policy_watchlist';
import { POLICIES_TEST_IDS } from './test_ids';
import * as i18n from './translations';

/**
 * One line under the Policies description, once the built-in watchlist of users with a finding exists in
 * this space and Entity Store is on. Otherwise nothing. No count: the list holds store records, and one
 * person can be three of them.
 */
export const PolicyWatchlistLine = () => {
  const getLinkProps = useGetSecuritySolutionLinkProps();
  const storeStatus = useEntityStoreStatus();
  const { data: watchlist } = usePolicyWatchlist({
    enabled: storeStatus.data?.status === 'running',
  });
  if (storeStatus.data?.status !== 'running' || !watchlist) return null;

  const linkProps = getLinkProps({
    deepLinkId: SecurityPageName.entityAnalyticsHomePage,
    path: `?eaWatchlists=${encodeURIComponent(watchlist.id)}`,
  });
  return (
    <EuiText size="s" color="subdued" data-test-subj={POLICIES_TEST_IDS.watchlist}>
      {i18n.WATCHLIST_MADE}{' '}
      <EuiLink {...linkProps} data-test-subj={POLICIES_TEST_IDS.watchlistView}>
        {i18n.WATCHLIST_VIEW}
      </EuiLink>
    </EuiText>
  );
};
