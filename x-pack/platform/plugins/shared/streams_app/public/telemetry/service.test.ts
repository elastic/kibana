/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { StreamsTelemetryService } from './service';
import { hashUnitId } from './hash_unit_id';
import { UNIT_CONTEXT_PROVIDER_NAME, UNIT_EVENT_TYPES } from './unit_constants';

const createAnalytics = () => ({
  registerEventType: jest.fn(),
  registerContextProvider: jest.fn(),
  reportEvent: jest.fn(),
});

describe('StreamsTelemetryService', () => {
  it('registers the 18 unit event types once each', () => {
    const analytics = createAnalytics();
    new StreamsTelemetryService().setup(analytics as unknown as AnalyticsServiceSetup);

    const types = analytics.registerEventType.mock.calls.map(([{ eventType }]) => eventType);
    expect(types).toEqual(expect.arrayContaining(Object.values(UNIT_EVENT_TYPES)));
    expect(Object.values(UNIT_EVENT_TYPES)).toHaveLength(18);
    expect(new Set(types).size).toBe(types.length);
  });

  describe('unit context provider', () => {
    const setup = () => {
      const analytics = createAnalytics();
      const service = new StreamsTelemetryService();
      service.setup(analytics as unknown as AnalyticsServiceSetup);
      const [provider] = analytics.registerContextProvider.mock.calls[0];
      const emitted: unknown[] = [];
      provider.context$.subscribe((value: unknown) => emitted.push(value));
      return { analytics, client: service.getClient(), provider, emitted };
    };

    it('registers one context provider named streams_unit that starts empty', () => {
      const { analytics, provider, emitted } = setup();

      expect(analytics.registerContextProvider).toHaveBeenCalledTimes(1);
      expect(provider.name).toBe(UNIT_CONTEXT_PROVIDER_NAME);
      expect(provider.name).toBe('streams_unit');
      expect(emitted).toEqual([{}]);
    });

    it('emits unit_id and user_role after setUnitContext and {} after clearUnitContext', () => {
      const { client, emitted } = setup();

      client.setUnitContext({ unitId: 'default', canManage: false });
      expect(emitted.at(-1)).toEqual({ unit_id: hashUnitId('default'), user_role: 'viewer' });

      client.setUnitContext({ unitId: 'edge', canManage: true });
      expect(emitted.at(-1)).toEqual({ unit_id: hashUnitId('edge'), user_role: 'editor' });

      client.clearUnitContext();
      expect(emitted.at(-1)).toEqual({});
    });

    it('shares one context between the clients it creates', () => {
      const analytics = createAnalytics();
      const service = new StreamsTelemetryService();
      service.setup(analytics as unknown as AnalyticsServiceSetup);
      const [provider] = analytics.registerContextProvider.mock.calls[0];
      const emitted: unknown[] = [];
      provider.context$.subscribe((value: unknown) => emitted.push(value));

      service.getClient().setUnitContext({ unitId: 'default', canManage: true });
      service.getClient().clearUnitContext();

      expect(emitted.slice(1)).toEqual([
        { unit_id: hashUnitId('default'), user_role: 'editor' },
        {},
      ]);
    });
  });

  describe('entry point', () => {
    const setupWithApps = () => {
      const analytics = createAnalytics();
      const service = new StreamsTelemetryService();
      service.setup(analytics as unknown as AnalyticsServiceSetup);
      const currentAppId$ = new BehaviorSubject<string | undefined>(undefined);
      service.start({ currentAppId$ });
      return { analytics, service, currentAppId$ };
    };

    it('hands the entry point tag and the previous app to the client it creates', () => {
      const { analytics, service, currentAppId$ } = setupWithApps();
      currentAppId$.next('discover');
      currentAppId$.next('streams');

      service.getClient({ taggedEntryPoint: undefined }).trackPageViewed({ page: 'map' });

      expect(analytics.reportEvent).toHaveBeenCalledWith(
        UNIT_EVENT_TYPES.pageViewed,
        expect.objectContaining({ entry_point: 'navigation', from_app: 'discover' })
      );
    });

    it('forwards the tag to the client', () => {
      const { analytics, service } = setupWithApps();

      service.getClient({ taggedEntryPoint: 'onboarding' }).trackPageViewed({ page: 'map' });

      expect(analytics.reportEvent).toHaveBeenCalledWith(
        UNIT_EVENT_TYPES.pageViewed,
        expect.objectContaining({ entry_point: 'onboarding' })
      );
    });

    it('keeps the last app that is not streams', () => {
      const { analytics, service, currentAppId$ } = setupWithApps();
      currentAppId$.next('dashboards');
      currentAppId$.next('streams');
      currentAppId$.next(undefined);

      service.getClient().trackPageViewed({ page: 'map' });

      expect(analytics.reportEvent).toHaveBeenCalledWith(
        UNIT_EVENT_TYPES.pageViewed,
        expect.objectContaining({ from_app: 'dashboards' })
      );
    });
  });
});
