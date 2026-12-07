/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertingV2KibanaServices } from './kibana_services';

const createMockServices = (): AlertingV2KibanaServices => ({
  http: {} as AlertingV2KibanaServices['http'],
  data: {} as AlertingV2KibanaServices['data'],
  dataViews: {} as AlertingV2KibanaServices['dataViews'],
  notifications: {} as AlertingV2KibanaServices['notifications'],
  application: {} as AlertingV2KibanaServices['application'],
  lens: {} as AlertingV2KibanaServices['lens'],
  expressions: {} as AlertingV2KibanaServices['expressions'],
  uiActions: {} as AlertingV2KibanaServices['uiActions'],
  uiSettings: {} as AlertingV2KibanaServices['uiSettings'],
  featureFlags: {} as AlertingV2KibanaServices['featureFlags'],
  container: {} as AlertingV2KibanaServices['container'],
});

describe('kibana_services', () => {
  let setKibanaServices: typeof import('./kibana_services').setKibanaServices;
  let untilPluginStartServicesReady: typeof import('./kibana_services').untilPluginStartServicesReady;

  beforeEach(async () => {
    jest.resetModules();
    // Re-import to get a fresh BehaviorSubject for each test
    const mod = await import('./kibana_services');
    setKibanaServices = mod.setKibanaServices;
    untilPluginStartServicesReady = mod.untilPluginStartServicesReady;
  });

  it('resolves immediately when services are already set', async () => {
    const mockServices = createMockServices();
    setKibanaServices(mockServices);

    const result = await untilPluginStartServicesReady();
    expect(result).toBe(mockServices);
  });

  it('resolves after services are set asynchronously', async () => {
    const mockServices = createMockServices();

    // Start waiting before services are set
    let resolved = false;
    const promise = untilPluginStartServicesReady().then((res) => {
      resolved = true;
      return res;
    });

    // Verify it hasn't resolved yet before services are set
    await new Promise((r) => setTimeout(r, 0));
    expect(resolved).toBe(false);

    // Set services after verifying pending state
    setKibanaServices(mockServices);

    const result = await promise;
    expect(resolved).toBe(true);
    expect(result).toBe(mockServices);
  });
});
