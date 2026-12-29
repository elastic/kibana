/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { hideOverviewNavItem } from '../data/overview_nav/hide_overview_nav_item';
import { isNightshiftSetUp } from '../data/service_accounts/is_nightshift_set_up';
import type { NightshiftStartDependencies } from '../types';

/**
 * The page-load trigger: hides Overview for users of a space where Nightshift was set up since
 * their last visit. The setup status is only read when the cheaper checks pass.
 */
export const hideOverviewNavOnLoad = ({
  coreStart,
  pluginsStart,
  isServerless,
}: {
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  isServerless: boolean;
}): Promise<void> =>
  hideOverviewNavItem({
    coreStart,
    pluginsStart,
    isServerless,
    isNightshiftSetUp: async () => {
      const investigationsClient = pluginsStart.nightshiftInvestigations?.investigationsClient;
      if (!investigationsClient) return false;
      const status = await investigationsClient.fetch(
        'GET /internal/nightshift/investigations/service_account',
        { signal: null }
      );
      return isNightshiftSetUp(status);
    },
  });
