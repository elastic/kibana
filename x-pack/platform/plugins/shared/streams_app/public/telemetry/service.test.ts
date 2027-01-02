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
import { registerUnitTelemetry } from './unit_events';
import { MAX_QUEUED_UNIT_EVENTS } from './unit_telemetry_queue';
import type { StreamsUnitContext } from './unit_types';

jest.mock('./unit_events', () => {
  const actual = jest.requireActual('./unit_events');
  return { ...actual, registerUnitTelemetry: jest.fn(actual.registerUnitTelemetry) };
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Rejects what the real client rejects: duplicate registrations and unregistered events.
const setup = () => {
  const types = new Set<string>();
  const reported: Array<{ type: string; props: object; context: StreamsUnitContext }> = [];
  let context$: BehaviorSubject<StreamsUnitContext> | undefined;
  const analytics = {
    registerEventType: jest.fn(({ eventType }: { eventType: string }) => {
      if (types.has(eventType)) throw new Error(`${eventType} is already registered`);
      types.add(eventType);
    }),
    registerContextProvider: jest.fn(
      (provider: { context$: BehaviorSubject<StreamsUnitContext> }) => {
        if (context$) throw new Error('Context provider already registered');
        context$ = provider.context$;
      }
    ),
    reportEvent: jest.fn((type: string, props: object) => {
      if (!types.has(type)) throw new Error(`${type} is not registered`);
      reported.push({ type, props, context: context$?.getValue() ?? {} });
    }),
  };
  const service = new StreamsTelemetryService();
  service.setup(analytics as unknown as AnalyticsServiceSetup);
  return { analytics, service, types, reported };
};

describe('StreamsTelemetryService', () => {
  it('replays the calls made before loading in order, each with its own unit', async () => {
    const { analytics, service, reported } = setup();
    const client = service.getClient();
    client.setUnitContext({ unitId: 'default', canManage: true });
    client.trackPageViewed({ page: 'map' });
    client.trackNodeOpened({ node_type: 'source', status: 'healthy' });
    client.clearUnitContext();
    client.setUnitContext({ unitId: 'other', canManage: false });
    client.trackPageViewed({ page: 'sources' });
    expect(analytics.reportEvent).not.toHaveBeenCalled();

    await settle();
    client.trackPageViewed({ page: 'destinations' });

    const first = { unit_id: hashUnitId('default'), user_role: 'editor' };
    const second = { unit_id: hashUnitId('other'), user_role: 'viewer' };
    expect(reported).toEqual([
      {
        type: UNIT_EVENT_TYPES.pageViewed,
        props: { page: 'map', entry_point: 'link' },
        context: first,
      },
      {
        type: UNIT_EVENT_TYPES.nodeOpened,
        props: { node_type: 'source', status: 'healthy' },
        context: first,
      },
      {
        type: UNIT_EVENT_TYPES.pageViewed,
        props: { page: 'sources', entry_point: 'in_app' },
        context: second,
      },
      {
        type: UNIT_EVENT_TYPES.pageViewed,
        props: { page: 'destinations', entry_point: 'in_app' },
        context: second,
      },
    ]);
  });

  it('drops the queue when loading fails, never throws, and loads on the next mount', async () => {
    const { service, reported } = setup();
    jest.mocked(registerUnitTelemetry).mockImplementationOnce(() => {
      throw new Error('ChunkLoadError');
    });

    const failed = service.getClient();
    failed.setUnitContext({ unitId: 'default', canManage: true });
    failed.trackPageViewed({ page: 'map' });
    await settle();
    expect(() => failed.trackPageViewed({ page: 'sources' })).not.toThrow();
    expect(() => failed.clearUnitContext()).not.toThrow();

    const next = service.getClient();
    next.setUnitContext({ unitId: 'default', canManage: true });
    next.trackPageViewed({ page: 'destinations' });
    await settle();

    expect(reported).toEqual([
      {
        type: UNIT_EVENT_TYPES.pageViewed,
        props: { page: 'destinations', entry_point: 'link' },
        context: { unit_id: hashUnitId('default'), user_role: 'editor' },
      },
    ]);
  });

  it.each(['some', 'all'])(
    'registers only what is missing when the first attempt fails after %s event types',
    async (registered) => {
      const { analytics, service, types, reported } = setup();
      const fail = () => {
        throw new Error('Registration failed');
      };
      if (registered === 'all') {
        analytics.registerContextProvider.mockImplementationOnce(fail);
      } else {
        const register = analytics.registerEventType.getMockImplementation()!;
        let hasFailed = false;
        analytics.registerEventType.mockImplementation((event) => {
          if (event.eventType === UNIT_EVENT_TYPES.mapViewed && !hasFailed) {
            hasFailed = true;
            fail();
          }
          register(event);
        });
      }

      service.getClient().trackPageViewed({ page: 'map' });
      await settle();
      expect(types).toContain(UNIT_EVENT_TYPES.pageViewed);
      expect(reported).toEqual([]);

      const next = service.getClient();
      next.setUnitContext({ unitId: 'default', canManage: true });
      next.trackPageViewed({ page: 'sources' });
      await settle();

      const attempts = analytics.registerEventType.mock.calls.map(([{ eventType }]) => eventType);
      expect(attempts.filter((type) => type === UNIT_EVENT_TYPES.pageViewed)).toHaveLength(1);
      expect(attempts).toHaveLength(registered === 'all' ? types.size : types.size + 1);
      expect([...types]).toEqual(expect.arrayContaining(Object.values(UNIT_EVENT_TYPES)));
      expect(reported).toEqual([
        {
          type: UNIT_EVENT_TYPES.pageViewed,
          props: { page: 'sources', entry_point: 'link' },
          context: { unit_id: hashUnitId('default'), user_role: 'editor' },
        },
      ]);
    }
  );

  it('registers once, only when Streams mounts, and keeps the unit ID on every mount', async () => {
    const { analytics, service, types, reported } = setup();
    expect(types).not.toContain(UNIT_EVENT_TYPES.pageViewed);
    expect(analytics.registerContextProvider).not.toHaveBeenCalled();

    for (let mount = 0; mount < 2; mount++) {
      const client = service.getClient();
      client.setUnitContext({ unitId: 'default', canManage: true });
      client.trackPageViewed({ page: 'map' });
      client.clearUnitContext();
      await settle();
    }

    expect([...types]).toEqual(expect.arrayContaining(Object.values(UNIT_EVENT_TYPES)));
    expect(analytics.registerEventType).toHaveBeenCalledTimes(types.size);
    expect(analytics.registerContextProvider).toHaveBeenCalledTimes(1);
    expect(reported.map(({ context }) => context.unit_id)).toEqual([
      hashUnitId('default'),
      hashUnitId('default'),
    ]);
  });

  it('limits the queue but keeps the latest unit', async () => {
    const { service, reported } = setup();
    const client = service.getClient();
    client.setUnitContext({ unitId: 'default', canManage: true });
    for (let event = 0; event < MAX_QUEUED_UNIT_EVENTS * 2; event++) {
      client.trackPageViewed({ page: 'map' });
    }
    client.clearUnitContext();
    client.setUnitContext({ unitId: 'other', canManage: true });
    await settle();
    expect(reported).toHaveLength(MAX_QUEUED_UNIT_EVENTS - 1);

    client.trackPageViewed({ page: 'sources' });
    expect(reported.at(-1)?.context.unit_id).toBe(hashUnitId('other'));
  });

  it('reports the other Streams events right away', () => {
    const { service, reported } = setup();
    service.getClient().trackRetentionChanged({ inherit: {} }, 'wired');
    expect(reported).toHaveLength(1);
  });

  it('salts the unit ID hash with the Cloud ID', async () => {
    const { service, reported } = setup();
    const client = service.getClient({ cloudId: 'my-cloud-id' });
    client.setUnitContext({ unitId: 'default', canManage: true });
    client.trackPageViewed({ page: 'map' });
    await settle();

    expect(reported[0].context).toEqual({
      // printf 'my-cloud-id:default' | shasum -a 256
      unit_id: '48026856b774940dfc8132245de01a73a68824d3c4fb6d5d8f04114cfed0b842',
      user_role: 'editor',
    });
  });

  it('attributes only the first page view to the previous app', async () => {
    const { service, reported } = setup();
    const currentAppId$ = new BehaviorSubject<string | undefined>('discover');
    service.start({ currentAppId$ });
    currentAppId$.next(undefined);
    currentAppId$.next('streams');
    const client = service.getClient();
    client.trackPageViewed({ page: 'map' });
    client.trackPageViewed({ page: 'sources' });
    await settle();

    expect(reported.map(({ props }) => props)).toEqual([
      { page: 'map', entry_point: 'navigation', from_app: 'discover' },
      { page: 'sources', entry_point: 'in_app' },
    ]);
  });
});
