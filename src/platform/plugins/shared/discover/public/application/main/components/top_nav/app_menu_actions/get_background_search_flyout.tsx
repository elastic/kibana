/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoverAppMenuItemType } from '@kbn/discover-utils';
import { AppMenuActionId } from '@kbn/discover-utils';
import { i18n } from '@kbn/i18n';
import type { DiscoverServices } from '../../../../../build_services';
import type { InternalStateDispatch } from '../../../state_management/redux';
import { internalStateActions } from '../../../state_management/redux';

/**
 * Returns the menu item opening the background searches flyout, or undefined when they are unavailable
 */
export const getBackgroundSearchFlyout = ({
  appId,
  services,
  dispatch,
}: {
  appId: string | undefined;
  services: DiscoverServices;
  dispatch: InternalStateDispatch;
}): DiscoverAppMenuItemType | undefined => {
  const { searchSessionsManagement } = services;

  if (
    !appId ||
    !searchSessionsManagement ||
    !services.data.search.isBackgroundSearchEnabled ||
    !services.capabilities.discover_v2.storeSearchSession
  ) {
    return undefined;
  }

  return {
    id: AppMenuActionId.backgroundsearch,
    order: 6,
    label: i18n.translate('discover.localMenu.openBackgroundSearchFlyoutTitle', {
      defaultMessage: 'Background searches',
    }),
    iconType: 'backgroundTask',
    testId: 'openBackgroundSearchFlyoutButton',
    run: ({ context: { onFinishAction } }) => {
      searchSessionsManagement.openFlyout({
        appId,
        trackingProps: { openedFrom: 'background search button' },
        onBackgroundSearchOpened: ({ session, event }) => {
          event?.preventDefault();
          void dispatch(internalStateActions.openSearchSessionInNewTab({ searchSession: session }));
        },
        onClose: onFinishAction,
      });
    },
  };
};
