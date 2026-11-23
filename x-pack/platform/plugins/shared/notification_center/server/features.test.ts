/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { featuresPluginMock } from '@kbn/features-plugin/server/mocks';
import { apiPrivileges } from '../common/features';
import { registerFeatures } from './features';

describe('registerFeatures', () => {
  it('registers a space-toggleable feature whose All privilege adds system notifications', () => {
    const features = featuresPluginMock.createSetup();

    registerFeatures(features);

    expect(features.registerKibanaFeature).toHaveBeenCalledTimes(1);
    const feature = features.registerKibanaFeature.mock.calls[0][0];
    expect(feature.id).toBe('notificationCenter');
    expect(feature.privileges).toMatchObject({
      read: { api: [apiPrivileges.readNotifications] },
      all: { api: [apiPrivileges.readNotifications, apiPrivileges.readSystemNotifications] },
    });
  });
});
