/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { DiscoverAppMenuItemType } from '@kbn/discover-utils';
import { AppMenuActionId } from '@kbn/discover-utils';
import { i18n } from '@kbn/i18n';
import type { DiscoverSession } from '@kbn/saved-search-plugin/common';
import type { DiscoverServices } from '../../../../../build_services';
import type { InternalStateDispatch } from '../../../state_management/redux';
import { internalStateActions } from '../../../state_management/redux';
import { DeleteDiscoverSessionModal } from '../delete_discover_session_modal';

/**
 * Returns the menu item deleting the open Discover session, or undefined when there is no saved
 * session to delete or the user can't delete it
 */
export const getDeleteSessionAppMenuItem = ({
  services,
  persistedDiscoverSession,
  dispatch,
}: {
  services: DiscoverServices;
  persistedDiscoverSession: DiscoverSession | undefined;
  dispatch: InternalStateDispatch;
}): DiscoverAppMenuItemType | undefined => {
  if (
    !services.capabilities.discover_v2.save ||
    !persistedDiscoverSession ||
    persistedDiscoverSession.managed ||
    services.embeddableEditor.isEmbeddedEditor()
  ) {
    return undefined;
  }

  return {
    id: AppMenuActionId.deleteSession,
    order: 100,
    label: i18n.translate('discover.localMenu.deleteDiscoverSessionTitle', {
      defaultMessage: 'Delete session',
    }),
    iconType: 'trash',
    testId: 'discoverDeleteSessionButton',
    overflow: true,
    isDestructive: true,
    separator: 'above',
    render: ({ context: { onFinishAction } }) => (
      <DeleteDiscoverSessionModal
        title={persistedDiscoverSession.title}
        onDelete={() => dispatch(internalStateActions.deleteDiscoverSession()).unwrap()}
        onClose={onFinishAction}
      />
    ),
  };
};
