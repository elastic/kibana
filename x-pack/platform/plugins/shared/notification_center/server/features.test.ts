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
import type { KibanaFeature } from '@kbn/features-plugin/common';
import type { NotificationNamespaceDefinition } from '../common/notification_registry_types';
import { registerFeatures, findUnregisteredRegistryPrivileges } from './features';

describe('registerFeatures', () => {
  it('registers read and all, and keeps the update privilege off read', () => {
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

describe('findUnregisteredRegistryPrivileges', () => {
  const registry = {
    inference: {
      pretty_name: 'Inference',
      icon: 'machineLearningApp',
      types: {
        gated: { display_name: 'x', description: 'x', visible_with_privilege: 'manage_inference' },
      },
    },
  } as Record<string, NotificationNamespaceDefinition>;

  const feature = (all: string[], subApi: string[] = []) =>
    ({
      privileges: { all: { api: all }, read: { api: [] } },
      subFeatures: [{ privilegeGroups: [{ privileges: [{ api: subApi }] }] }],
    }) as unknown as KibanaFeature;

  it('accepts a privilege registered on a feature or a sub-feature', () => {
    expect(findUnregisteredRegistryPrivileges(registry, [feature(['manage_inference'])])).toEqual(
      []
    );
    expect(
      findUnregisteredRegistryPrivileges(registry, [feature([], ['manage_inference'])])
    ).toEqual([]);
  });

  it('names a privilege no feature registers', () => {
    expect(findUnregisteredRegistryPrivileges(registry, [feature(['other'])])).toEqual([
      'manage_inference',
    ]);
  });
});
