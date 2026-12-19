/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { UiSettingsServiceSetup } from '@kbn/core-ui-settings-server';
import { i18n } from '@kbn/i18n';
import { NOTIFICATION_CENTER_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';

/**
 * Advanced setting for the notifications bell. It controls only whether the
 * header bell mounts (together with the `notificationCenter.uiEnabled` feature flag). It does not
 * gate ingestion or the APIs: producers can still submit and the routes still answer. A server
 * setup cannot read a feature flag, so the flag gates the behaviour, not the registration.
 */
export const registerNotificationCenterUiSettings = (uiSettings: UiSettingsServiceSetup): void => {
  uiSettings.register({
    [NOTIFICATION_CENTER_ENABLED_SETTING_ID]: {
      name: i18n.translate('xpack.notificationCenter.uiSettings.enabled.name', {
        defaultMessage: 'Notifications center',
      }),
      description: i18n.translate('xpack.notificationCenter.uiSettings.enabled.description', {
        defaultMessage:
          'Show the notifications bell in the header. Notifications are still collected when this is off.',
      }),
      category: ['notifications'],
      schema: schema.boolean(),
      value: true,
      requiresPageReload: false,
      readonly: false,
    },
  });
};
