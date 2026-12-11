/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { of, BehaviorSubject } from 'rxjs';
import type { TelemetryConfigType } from '../../config';
import type { TelemetrySavedObject } from '../../saved_objects';
import { createCollectorFetch } from './telemetry_plugin_collector';

const createConfig = (overrides: Partial<TelemetryConfigType> = {}): TelemetryConfigType =>
  ({
    sendUsageFrom: 'server',
    allowChangingOptInStatus: true,
    optIn: true,
    labels: {},
    ...overrides,
  } as TelemetryConfigType);

describe('createCollectorFetch', () => {
  it('reports the fields from the last polled telemetry saved object', async () => {
    const telemetrySavedObject$ = new BehaviorSubject<TelemetrySavedObject>({
      enabled: true,
      sendUsageFrom: 'browser',
      lastReported: 12345,
    });

    const fetchUsageStats = createCollectorFetch({
      currentKibanaVersion: '9.0.0',
      config$: of(createConfig()),
      getSavedObjectsClient: () => {
        throw new Error('fetch must not read the saved object directly');
      },
      getIsOptedInFromFeatureFlag: () => true,
      telemetrySavedObject$,
    });

    await expect(fetchUsageStats()).resolves.toEqual({
      opt_in_status: true,
      last_reported: 12345,
      usage_fetcher: 'browser',
      labels: {},
    });
  });

  it('falls back to the kibana.yml config values until the first successful poll', async () => {
    const telemetrySavedObject$ = new BehaviorSubject<TelemetrySavedObject>({});

    const fetchUsageStats = createCollectorFetch({
      currentKibanaVersion: '9.0.0',
      config$: of(createConfig()),
      getSavedObjectsClient: () => undefined,
      getIsOptedInFromFeatureFlag: () => true,
      telemetrySavedObject$,
    });

    await expect(fetchUsageStats()).resolves.toEqual({
      opt_in_status: true,
      last_reported: undefined,
      usage_fetcher: 'server',
      labels: {},
    });
  });

  it('keeps reporting the last polled value', async () => {
    const telemetrySavedObject$ = new BehaviorSubject<TelemetrySavedObject>({
      enabled: false,
      lastVersionChecked: '9.0.0',
    });

    const fetchUsageStats = createCollectorFetch({
      currentKibanaVersion: '9.0.0',
      config$: of(createConfig()),
      getSavedObjectsClient: () => undefined,
      getIsOptedInFromFeatureFlag: () => true,
      telemetrySavedObject$,
    });

    await expect(fetchUsageStats()).resolves.toEqual({
      opt_in_status: false,
      last_reported: undefined,
      usage_fetcher: 'server',
      labels: {},
    });
  });
});
