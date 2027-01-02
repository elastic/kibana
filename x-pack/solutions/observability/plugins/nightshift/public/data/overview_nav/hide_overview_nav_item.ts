/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { getOverviewNavItemId } from '../../common/overview_nav';
import type { NightshiftStartDependencies } from '../../types';
import { showOverviewHiddenToast } from './overview_hidden_toast';

/** Without it, the Serverless nav item is "Get started" rather than "Overview". */
const COMPLETE_OVERVIEW_FEATURE_ID = 'observability:complete_overview';

/**
 * Once per user and space, moves the Observability "Overview" nav item under More, and tells the
 * user how to bring it back. For callers that know Nightshift is set up: Overview misleads users
 * looking for Nightshift's problems (nightshift-program#2578).
 * Rejects when saving fails; the next call retries.
 */
export const hideOverviewNavItem = async ({
  coreStart,
  pluginsStart: { navigation, spaces },
  isServerless,
}: {
  coreStart: CoreStart;
  pluginsStart: Pick<NightshiftStartDependencies, 'navigation' | 'spaces'>;
  isServerless: boolean;
}): Promise<void> => {
  if (!navigation) return;
  if (!getNightshiftCapabilities(coreStart.application.capabilities.nightshift).canShow) return;

  const id = getOverviewNavItemId(isServerless);
  if (navigation.hasHideItemByDefaultRun(id)) return;

  if (isServerless) {
    if (!coreStart.pricing.isFeatureAvailable(COMPLETE_OVERVIEW_FEATURE_ID)) return;
  } else {
    // Only the Observability solution nav has the item; other solutions and the classic nav don't.
    const activeSpace = await spaces?.getActiveSpace();
    if (activeSpace?.solution !== 'oblt') return;
  }

  const result = await navigation.hideItemByDefault(id);
  if (result === 'hidden') {
    showOverviewHiddenToast({
      coreStart,
      onCustomizeNavigation: navigation.openCustomizeNavigation,
    });
  }
};
