/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppUpdater } from '@kbn/core/public';
import { BehaviorSubject } from 'rxjs';
import { FocusedSignificantEventService } from './chat/focused_significant_event_service';
import { startNightshiftServices } from './start_services';

const mockCleanup = jest.fn();

jest.mock('./chat/agent_builder/significant_event_attachments', () => ({
  registerNightshiftAgentBuilderAttachments: jest.fn(() => mockCleanup),
}));

describe('startNightshiftServices', () => {
  beforeEach(() => {
    mockCleanup.mockClear();
  });

  it('cleans up a late attachment registration after services stop', async () => {
    const onAvailabilityChange = jest.fn();
    const subscription = startNightshiftServices({
      pluginsStart: {
        agentBuilder: {},
        share: {},
        significantEvents: {
          significantEventsRepositoryClient: {
            fetch: jest.fn().mockResolvedValue({ available: true }),
          },
        },
      } as never,
      appUpdater$: new BehaviorSubject<AppUpdater>(() => ({})),
      context: {
        logger: {
          get: jest.fn(() => ({ error: jest.fn() })),
        },
      } as never,
      chrome: {} as never,
      application: { capabilities: {} } as never,
      focusedSignificantEventService: new FocusedSignificantEventService(),
      onAvailabilityChange,
    });

    subscription.unsubscribe();
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(mockCleanup).toHaveBeenCalledTimes(1);
    expect(onAvailabilityChange).not.toHaveBeenCalled();
  });

  it('reports Significant Events availability', async () => {
    const onAvailabilityChange = jest.fn();
    const subscription = startNightshiftServices({
      pluginsStart: {
        significantEvents: {
          significantEventsRepositoryClient: {
            fetch: jest.fn().mockResolvedValue({ available: true }),
          },
        },
      } as never,
      appUpdater$: new BehaviorSubject<AppUpdater>(() => ({})),
      context: {
        logger: {
          get: jest.fn(() => ({ error: jest.fn() })),
        },
      } as never,
      chrome: {} as never,
      application: { capabilities: {} } as never,
      focusedSignificantEventService: new FocusedSignificantEventService(),
      onAvailabilityChange,
    });

    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(onAvailabilityChange).toHaveBeenCalledWith(true);
    subscription.unsubscribe();
  });

  it('shows the Automations deep link only when Nightshift investigations is loaded', async () => {
    const getDeepLinkIds = async (nightshiftInvestigations?: object) => {
      const appUpdater$ = new BehaviorSubject<AppUpdater>(() => ({}));
      const subscription = startNightshiftServices({
        pluginsStart: {
          nightshiftInvestigations,
          significantEvents: {
            significantEventsRepositoryClient: {
              fetch: jest.fn().mockResolvedValue({ available: true }),
            },
          },
        } as never,
        appUpdater$,
        context: {
          logger: {
            get: jest.fn(() => ({ error: jest.fn() })),
          },
        } as never,
        chrome: {} as never,
        application: { capabilities: {} } as never,
        focusedSignificantEventService: new FocusedSignificantEventService(),
        onAvailabilityChange: jest.fn(),
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      subscription.unsubscribe();

      const app = {
        deepLinks: [
          { id: 'automations', title: 'Automations', path: '/automations' },
          { id: 'detections', title: 'Detections', path: '/detections' },
        ],
      };
      return appUpdater$
        .getValue()(app as never)
        ?.deepLinks?.map(({ id }) => id);
    };

    expect(await getDeepLinkIds()).toEqual(['detections']);
    expect(await getDeepLinkIds({ investigationsClient: {} })).toEqual([
      'automations',
      'detections',
    ]);
  });
});
