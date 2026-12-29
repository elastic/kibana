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

const getDeepLinkIds = async ({
  nightshiftInvestigations,
  hidesSectionLinks = false,
}: {
  nightshiftInvestigations?: object;
  hidesSectionLinks?: boolean;
}) => {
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
    application: {
      capabilities: { nightshift: { show: true, manage: true, configure: true } },
    } as never,
    focusedSignificantEventService: new FocusedSignificantEventService(),
    hidesSectionLinks$: new BehaviorSubject(hidesSectionLinks),
    onAvailabilityChange: jest.fn(),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  subscription.unsubscribe();

  const app = {
    deepLinks: [
      { id: 'overview', title: 'Overview', path: '/' },
      { id: 'automations', title: 'Automations', path: '/automations' },
      { id: 'detections', title: 'Detections', path: '/detections' },
      { id: 'knowledge', title: 'Knowledge', path: '/knowledge' },
      { id: 'settings', title: 'Settings', path: '/settings' },
      { id: 'rules', title: 'Rules', path: '/detections/rules' },
      { id: 'sources', title: 'Sources', path: '/sources' },
    ],
  };
  return appUpdater$
    .getValue()(app as never)
    ?.deepLinks?.map(({ id }) => id);
};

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
      hidesSectionLinks$: new BehaviorSubject(false),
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
      hidesSectionLinks$: new BehaviorSubject(false),
      onAvailabilityChange,
    });

    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(onAvailabilityChange).toHaveBeenCalledWith(true);
    subscription.unsubscribe();
  });

  it('shows the Automations deep link only when Nightshift investigations is loaded', async () => {
    expect(await getDeepLinkIds({})).toEqual([
      'overview',
      'detections',
      'knowledge',
      'settings',
      'rules',
      'sources',
    ]);
    expect(
      await getDeepLinkIds({ nightshiftInvestigations: { investigationsClient: {} } })
    ).toEqual([
      'overview',
      'automations',
      'detections',
      'knowledge',
      'settings',
      'rules',
      'sources',
    ]);
  });

  it('hides the Nightshift section links while the space sets up or onboards', async () => {
    expect(
      await getDeepLinkIds({
        nightshiftInvestigations: { investigationsClient: {} },
        hidesSectionLinks: true,
      })
    ).toEqual(['overview', 'settings', 'sources']);
  });

  // A failed check reads as unavailable, but acting on it would put Overview back and then hide it
  // again, with its toast, on the next load that succeeds.
  it.each([
    ['an unavailable answer', () => Promise.resolve({ available: false }), [[false]]],
    ['a failed check', () => Promise.reject(new Error('Bad Gateway')), []],
  ])('reports known availability only for an answer: %s', async (_label, fetch, expected) => {
    const onAvailabilityChange = jest.fn();
    const onAvailabilityKnown = jest.fn();
    const subscription = startNightshiftServices({
      pluginsStart: {
        significantEvents: { significantEventsRepositoryClient: { fetch: jest.fn(fetch) } },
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
      hidesSectionLinks$: new BehaviorSubject(false),
      onAvailabilityChange,
      onAvailabilityKnown,
    });

    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(onAvailabilityChange).toHaveBeenCalledWith(false);
    expect(onAvailabilityKnown.mock.calls).toEqual(expected);
    subscription.unsubscribe();
  });
});
