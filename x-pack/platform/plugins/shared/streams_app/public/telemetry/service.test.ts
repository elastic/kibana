/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { hashUnitId } from './hash_unit_id';
import { StreamsTelemetryService } from './service';
import { UNIT_EVENT_TYPES } from './unit_constants';
import { registerUnitEventTypes } from './unit_events';

jest.mock('./unit_events', () => {
  const actual = jest.requireActual('./unit_events');
  return { ...actual, registerUnitEventTypes: jest.fn(actual.registerUnitEventTypes) };
});

const setup = () => {
  const analytics = {
    registerEventType: jest.fn(),
    registerContextProvider: jest.fn(),
    reportEvent: jest.fn(),
  };
  const service = new StreamsTelemetryService();
  service.setup(analytics as unknown as AnalyticsServiceSetup);
  return { analytics, service };
};

describe('StreamsTelemetryService', () => {
  it('registers each unit event once across mounts, only when loaded', async () => {
    const { analytics, service } = setup();
    const getTypes = () =>
      analytics.registerEventType.mock.calls.map(([{ eventType }]) => eventType);
    expect(getTypes()).not.toContain(UNIT_EVENT_TYPES.pageViewed);

    await service.loadUnitEvents();
    const types = getTypes();
    expect(types).toEqual(expect.arrayContaining(Object.values(UNIT_EVENT_TYPES)));

    await service.loadUnitEvents();
    expect(getTypes()).toEqual(types);
    expect(new Set(types).size).toBe(types.length);
  });

  it('does not block or throw when loading fails, and retries on the next mount', async () => {
    const { analytics, service } = setup();
    jest.mocked(registerUnitEventTypes).mockImplementationOnce(() => {
      throw new Error('ChunkLoadError');
    });
    analytics.reportEvent.mockImplementation(() => {
      throw new Error('before registering it');
    });

    await expect(service.loadUnitEvents()).resolves.toBeUndefined();
    expect(() => service.getClient().trackPageViewed({ page: 'map' })).not.toThrow();
    expect(analytics.reportEvent).toHaveBeenCalledTimes(1);

    await service.loadUnitEvents();
    expect(analytics.registerEventType).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: UNIT_EVENT_TYPES.pageViewed })
    );
  });

  it('stops waiting when loading hangs', async () => {
    jest.useFakeTimers();
    try {
      const { service } = setup();
      jest.mocked(registerUnitEventTypes).mockImplementationOnce(() => new Promise<void>(() => {}));

      const loaded = service.loadUnitEvents();
      await jest.advanceTimersByTimeAsync(2000);
      await expect(loaded).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the unit ID on the first page view of every mount', async () => {
    const { analytics, service } = setup();
    const [{ context$ }] = analytics.registerContextProvider.mock.calls[0];
    const unitIds: unknown[] = [];
    analytics.reportEvent.mockImplementation(() => unitIds.push(context$.getValue().unit_id));

    for (let mount = 0; mount < 2; mount++) {
      await service.loadUnitEvents();
      const client = service.getClient();
      client.setUnitContext({ unitId: 'default', canManage: true });
      client.trackPageViewed({ page: 'map' });
      client.clearUnitContext();
    }

    expect(unitIds).toEqual([hashUnitId('default'), hashUnitId('default')]);
  });

  it('shares hashed unit context across clients and clears it on exit', () => {
    const { analytics, service } = setup();
    const [provider] = analytics.registerContextProvider.mock.calls[0];
    const emitted: unknown[] = [];
    provider.context$.subscribe((value: unknown) => emitted.push(value));

    service.getClient().setUnitContext({ unitId: 'default', canManage: false });
    service.getClient().clearUnitContext();

    expect(emitted).toEqual([
      {},
      {
        unit_id: '37a8eec1ce19687d132fe29051dca629d164e2c4958ba141d5f4133a33f0688f',
        user_role: 'viewer',
      },
      {},
    ]);
  });

  it('salts the unit ID hash with the Cloud ID', () => {
    const { analytics, service } = setup();
    const [{ context$ }] = analytics.registerContextProvider.mock.calls[0];

    service
      .getClient({ cloudId: 'my-cloud-id' })
      .setUnitContext({ unitId: 'default', canManage: true });

    expect(context$.getValue()).toEqual({
      // printf 'my-cloud-id:default' | shasum -a 256
      unit_id: '48026856b774940dfc8132245de01a73a68824d3c4fb6d5d8f04114cfed0b842',
      user_role: 'editor',
    });
  });

  it('attributes only the first page view to the previous app', () => {
    const { analytics, service } = setup();
    const currentAppId$ = new BehaviorSubject<string | undefined>('discover');
    service.start({ currentAppId$ });
    currentAppId$.next(undefined);
    currentAppId$.next('streams');
    const client = service.getClient();
    client.trackPageViewed({ page: 'map' });
    client.trackPageViewed({ page: 'sources' });

    expect(analytics.reportEvent.mock.calls).toEqual([
      [
        UNIT_EVENT_TYPES.pageViewed,
        { page: 'map', entry_point: 'navigation', from_app: 'discover' },
      ],
      [UNIT_EVENT_TYPES.pageViewed, { page: 'sources', entry_point: 'in_app' }],
    ]);
  });
});
