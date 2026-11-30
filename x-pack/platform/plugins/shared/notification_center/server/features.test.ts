/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ApiPrivileges } from '@kbn/core-security-server';
import { featuresPluginMock } from '@kbn/features-plugin/server/mocks';
import { apiPrivileges } from './api_privileges';
import { uiPrivileges } from '../common/features';
import { registerFeatures } from './features';

describe('registerFeatures', () => {
  it('registers read and all, and keeps mark-read off the read privilege', () => {
    const features = featuresPluginMock.createSetup();

    registerFeatures(features);

    expect(features.registerKibanaFeature).toHaveBeenCalledTimes(1);
    const feature = features.registerKibanaFeature.mock.calls[0][0];
    expect(feature.id).toBe('notificationCenter');
    expect(apiPrivileges.readNotifications).toBe(ApiPrivileges.read('notifications'));
    expect(apiPrivileges.updateNotifications).toBe(ApiPrivileges.update('notifications'));
    expect(feature.privileges).toMatchObject({
      read: {
        api: [apiPrivileges.readNotifications],
        ui: [uiPrivileges.show],
      },
      all: {
        api: [apiPrivileges.readNotifications, apiPrivileges.updateNotifications],
        ui: [uiPrivileges.show, uiPrivileges.update],
      },
    });
    expect(feature.privileges?.read.api).not.toContain(apiPrivileges.updateNotifications);
  });
});
