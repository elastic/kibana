/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import { apiPrivileges } from './api_privileges';
import { NOTIFICATION_CENTER_FEATURE_ID, uiPrivileges } from '../common/features';

/**
 * Register the feature so it can be disabled per space and granted as Read or All.
 * All grants the update API privilege as well as read. Marking notifications read needs only
 * Read, since it writes the caller's own read state.
 */
export const registerFeatures = (features: FeaturesPluginSetup) => {
  features.registerKibanaFeature({
    id: NOTIFICATION_CENTER_FEATURE_ID,
    name: i18n.translate('xpack.notificationCenter.feature.name', {
      defaultMessage: 'Notification Center',
    }),
    minimumLicense: 'basic',
    order: 850,
    category: DEFAULT_APP_CATEGORIES.management,
    app: [NOTIFICATION_CENTER_FEATURE_ID],
    catalogue: [NOTIFICATION_CENTER_FEATURE_ID],
    privileges: {
      all: {
        app: [NOTIFICATION_CENTER_FEATURE_ID],
        catalogue: [NOTIFICATION_CENTER_FEATURE_ID],
        api: [apiPrivileges.readNotifications, apiPrivileges.updateNotifications],
        savedObject: { all: [], read: [] },
        ui: [uiPrivileges.show, uiPrivileges.update],
      },
      read: {
        app: [NOTIFICATION_CENTER_FEATURE_ID],
        catalogue: [NOTIFICATION_CENTER_FEATURE_ID],
        api: [apiPrivileges.readNotifications],
        savedObject: { all: [], read: [] },
        ui: [uiPrivileges.show],
      },
    },
  });
};
