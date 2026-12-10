/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppHeaderMenu } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { canManageRemoteClusters } from '../capabilities';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../ebt_constants';
import { RemoteClustersSettingsFlyout } from '../components/remote_clusters/remote_clusters_settings_flyout';
import { useIndices, useInvalidateIndices } from './use_indices';
import { useKibanaServices } from './use_kibana_services';

type AppHeaderMenuItem = NonNullable<AppHeaderMenu['items']>[number];

const MENU_LABEL = i18n.translate('xpack.digitalExperience.remoteClusters.settings.menuLabel', {
  defaultMessage: 'Remote clusters',
});

const SAVED_MESSAGE = i18n.translate('xpack.digitalExperience.remoteClusters.settings.savedToast', {
  defaultMessage: 'Remote clusters settings saved',
});

export interface RemoteClustersSettingsMenu {
  /** The header menu item that opens the settings; none for users who can't change them. */
  menuItem: AppHeaderMenuItem | undefined;
  /** The settings flyout while it's open, to render next to the page's header. */
  flyout: ReactNode;
}

/**
 * The remote clusters setting of the space: a header menu item and the flyout it opens, for users
 * with the Remote clusters sub-feature privilege. Saving reads the indices every view uses again.
 */
export const useRemoteClustersSettingsMenu = (): RemoteClustersSettingsMenu => {
  const { application, notifications } = useKibanaServices();
  const invalidateIndices = useInvalidateIndices();
  // Under cross-project search the space routes the searches and the settings choose nothing.
  const { isCrossProjectSearch } = useIndices();
  const canManage = canManageRemoteClusters(application.capabilities) && !isCrossProjectSearch;
  const [isOpen, setIsOpen] = useState(false);
  const returnFocusRef = useRef<(() => void) | undefined>();

  const open = useCallback((returnFocus?: () => void) => {
    returnFocusRef.current = returnFocus;
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);

  // Back to the menu once the flyout is gone.
  useLayoutEffect(() => {
    if (isOpen) {
      return;
    }
    const returnFocus = returnFocusRef.current;
    returnFocusRef.current = undefined;
    returnFocus?.();
  }, [isOpen]);

  const menuItem = useMemo<AppHeaderMenuItem | undefined>(
    () =>
      canManage
        ? {
            id: 'remoteClustersSettings',
            label: MENU_LABEL,
            iconType: 'cluster',
            overflow: true,
            testId: 'digitalExperienceRemoteClustersSettings',
            ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_REMOTE_CLUSTERS_SETTINGS },
            run: (params) => open(params?.returnFocus),
          }
        : undefined,
    [canManage, open]
  );

  const flyout =
    isOpen && canManage ? (
      <RemoteClustersSettingsFlyout
        onClose={close}
        onSaved={() => {
          close();
          notifications.toasts.addSuccess(SAVED_MESSAGE);
          void invalidateIndices();
        }}
      />
    ) : null;

  return { menuItem, flyout };
};
