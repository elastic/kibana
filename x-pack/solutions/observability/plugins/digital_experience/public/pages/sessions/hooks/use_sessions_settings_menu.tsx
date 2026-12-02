/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppHeaderMenu } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../../ebt_constants';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { SessionsSettingsFlyout } from '../components/sessions_settings_flyout';

type AppHeaderMenuItem = NonNullable<AppHeaderMenu['items']>[number];

// Short enough for one line of the menu; the flyout's title says what they're for.
const MENU_LABEL = i18n.translate('xpack.digitalExperience.sessions.settings.menuLabel', {
  defaultMessage: 'Sessions settings',
});

const SAVED_MESSAGE = i18n.translate('xpack.digitalExperience.sessions.settings.savedToast', {
  defaultMessage: 'Session summaries settings saved',
});

export interface SessionsSettingsMenu {
  /** The header menu item that opens the settings. */
  menuItem: AppHeaderMenuItem | undefined;
  /** Opens the settings. */
  openSettings: (() => void) | undefined;
  /** The settings flyout while it's open, to render next to the page's header. */
  flyout: ReactNode;
}

/**
 * The session summaries settings, which serve every application and every space: a header menu
 * item and the flyout it opens, which also turns sessions off. Only once sessions are set up, for
 * users who manage them in every space, and while `enabled`.
 */
export const useSessionsSettingsMenu = ({
  enabled,
}: {
  enabled: boolean;
}): SessionsSettingsMenu => {
  const { notifications } = useKibanaServices();
  const { status, refresh, disable, disabling, disableError } = useSessionsStatus({ enabled });
  const [isOpen, setIsOpen] = useState(false);
  const returnFocusRef = useRef<(() => void) | undefined>();
  const canManage = enabled && status?.installed === true && status.canManage;
  const disabled = status?.disabled === true;

  const open = useCallback((returnFocus?: () => void) => {
    returnFocusRef.current = returnFocus;
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);
  const openSettings = useCallback(() => open(), [open]);

  // Back to the menu once the flyout is gone.
  useLayoutEffect(() => {
    if (isOpen) {
      return;
    }
    const returnFocus = returnFocusRef.current;
    returnFocusRef.current = undefined;
    returnFocus?.();
  }, [isOpen]);

  // Once sessions are turned off, the page says so and offers turning them back on.
  const wasDisabled = useRef(disabled);
  useEffect(() => {
    if (disabled && !wasDisabled.current) {
      close();
    }
    wasDisabled.current = disabled;
  }, [disabled, close]);

  // Not left open for another tab, or for a user who no longer manages sessions.
  useEffect(() => {
    if (!canManage) {
      close();
    }
  }, [canManage, close]);

  const menuItem = useMemo<AppHeaderMenuItem | undefined>(
    () =>
      canManage
        ? {
            id: 'sessionsSettings',
            label: MENU_LABEL,
            iconType: 'gear',
            overflow: true,
            testId: 'digitalExperienceSessionsSettings',
            ebt: { action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_SESSIONS_SETTINGS },
            run: (params) => open(params?.returnFocus),
          }
        : undefined,
    [canManage, open]
  );

  const flyout =
    isOpen && canManage ? (
      <SessionsSettingsFlyout
        turnOff={disabled ? undefined : { onDisable: disable, disabling, disableError }}
        onClose={close}
        onSaved={() => {
          close();
          notifications.toasts.addSuccess(SAVED_MESSAGE);
          // A changed frequency changes when sessions count as behind.
          refresh();
        }}
      />
    ) : null;

  return { menuItem, openSettings: canManage ? openSettings : undefined, flyout };
};
