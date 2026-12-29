/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import type { NightshiftStartDependencies } from '../../types';
import { showOverviewHiddenToast } from './overview_hidden_toast';

/**
 * The Observability "Overview" nav item: Serverless gives it an `id`, the stateful solution nav
 * only a `link`, which then serves as its id.
 */
export const OVERVIEW_NAV_ITEM_ID = {
  serverless: 'observability_project_nav',
  stateful: 'observability-overview',
} as const;

const getOverviewNavItemId = (isServerless: boolean): string =>
  isServerless ? OVERVIEW_NAV_ITEM_ID.serverless : OVERVIEW_NAV_ITEM_ID.stateful;

/** Without it, the Serverless nav item is "Get started" rather than "Overview". */
const COMPLETE_OVERVIEW_FEATURE_ID = 'observability:complete_overview';

/**
 * Once per user and space, moves the Observability "Overview" nav item under More where
 * Nightshift is set up, and tells the user how to bring it back. Overview misleads users looking
 * for Nightshift's problems (nightshift-program#2578).
 *
 * Checks run cheapest first. `isNightshiftSetUp` is only called once every other check passes,
 * so a caller may pass one that costs a request.
 * Rejects when saving fails; the next call retries.
 */
export const hideOverviewNavItem = async ({
  coreStart,
  pluginsStart: { navigation, spaces },
  isServerless,
  isNightshiftSetUp,
}: {
  coreStart: CoreStart;
  pluginsStart: Pick<NightshiftStartDependencies, 'navigation' | 'spaces'>;
  isServerless: boolean;
  isNightshiftSetUp: () => Promise<boolean>;
}): Promise<void> => {
  if (!navigation) return;
  if (!getNightshiftCapabilities(coreStart.application.capabilities.nightshift).canShow) return;

  const id = getOverviewNavItemId(isServerless);
  if (navigation.isItemHiddenByDefault(id)) return;

  if (isServerless) {
    if (!coreStart.pricing.isFeatureAvailable(COMPLETE_OVERVIEW_FEATURE_ID)) return;
  } else {
    // Only the Observability solution nav has the item; other solutions and the classic nav don't.
    const activeSpace = await spaces?.getActiveSpace();
    if (activeSpace?.solution !== 'oblt') return;
  }

  if (!(await isNightshiftSetUp())) return;

  const result = await navigation.hideItemByDefault(id);
  if (result === 'hidden') {
    showOverviewHiddenToast({
      coreStart,
      onCustomizeNavigation: navigation.openCustomizeNavigation,
    });
  }
};

/**
 * Puts Overview back once Nightshift is no longer set up, if `hideOverviewNavItem` moved it and the
 * user hasn't brought it back; the rest of their nav stays as they left it. No toast: an item
 * coming back needs no explanation. Rejects when saving fails; the next call retries.
 */
export const restoreOverviewNavItem = async ({
  pluginsStart: { navigation },
  isServerless,
}: {
  pluginsStart: Pick<NightshiftStartDependencies, 'navigation'>;
  isServerless: boolean;
}): Promise<void> => {
  const id = getOverviewNavItemId(isServerless);
  if (!navigation?.isItemHiddenByDefault(id)) return;
  await navigation.restoreItemHiddenByDefault(id);
};
