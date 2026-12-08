/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../../../utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../reconcile_source_catalog', () => ({
  reconcileSourceCatalog: jest.fn(),
}));
jest.mock('@kbn/ai-tools', () => ({
  ...jest.requireActual('@kbn/ai-tools'),
  getEsqlColumnSchema: jest.fn(),
}));

import { getEsqlColumnSchema } from '@kbn/ai-tools';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { reconcileSourceCatalog } from '../reconcile_source_catalog';
import { internalKIEligibleStreamsRoutes } from './eligible_streams_route';

const eligibleRoute = Object.values(internalKIEligibleStreamsRoutes)[0];
type HandlerParams = Parameters<typeof eligibleRoute.handler>[0];

const makeSource = (id: string, enabled: boolean) => ({
  id,
  slug: `${id}-slug`,
  view_name: `view-${id}`,
  enabled,
  esql_updated_at: '2020-01-01T00:00:00.000Z',
});

const keepAlivePersistentIndicators = jest.fn().mockResolvedValue({ refreshed: 0 });

const scheduleSourceOnboarding = jest.fn().mockResolvedValue(true);
const hasDocumentsByView: Record<string, boolean> = {};

const makeHandlerParams = (): HandlerParams =>
  ({
    params: undefined,
    request: {},
    server: {},
    logger: loggingSystemMock.createLogger(),
    maintenanceService: {},
    workflowClients: {
      streamsKIsOnboardingClient: { getRecentExecutions: jest.fn().mockResolvedValue([]) },
    },
    getScopedClients: jest.fn().mockResolvedValue({
      sourcesClient: {},
      scheduleSourceOnboarding,
      streamDataEsClient: {
        esql: {
          query: jest.fn(async ({ query }: { query: string }) => ({
            values: [
              [
                Object.entries(hasDocumentsByView).some(
                  ([view, has]) => query.includes(view) && !has
                )
                  ? 0
                  : 1,
              ],
            ],
          })),
        },
      },
      licensing: {},
      uiSettingsClient: { get: jest.fn().mockResolvedValue(true) },
      getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({ keepAlivePersistentIndicators }),
    }),
  }) as unknown as HandlerParams;

describe('eligibleStreamsRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getEsqlColumnSchema).mockResolvedValue([{ name: '@timestamp', type: 'date' }]);
  });

  it('returns a disabled source only in the disabled bucket', async () => {
    (reconcileSourceCatalog as jest.Mock).mockResolvedValue({
      sources: [makeSource('on', true), makeSource('off-a', false), makeSource('off-b', false)],
    });

    const response = await eligibleRoute.handler(makeHandlerParams());

    expect(response.disabled.map(({ sourceId }) => sourceId)).toEqual(['off-a', 'off-b']);
    expect(response.candidates.map(({ sourceId }) => sourceId)).toEqual(['on']);
  });

  it('does not let reconciliation schedule a new source with nothing to sample', async () => {
    hasDocumentsByView['view-empty'] = false;
    (reconcileSourceCatalog as jest.Mock).mockImplementation(
      async ({ scheduleSourceOnboarding: schedule }) => {
        const sources = [makeSource('empty', true), makeSource('populated', true)];
        const scheduled = [];
        for (const source of sources) {
          scheduled.push(await schedule(source));
        }
        expect(scheduled).toEqual([false, true]);
        return { sources };
      }
    );

    await eligibleRoute.handler(makeHandlerParams());

    expect(scheduleSourceOnboarding.mock.calls.map(([{ id }]) => id)).toEqual(['populated']);
  });

  it('leaves a source that cannot be sampled out of the candidates', async () => {
    (reconcileSourceCatalog as jest.Mock).mockResolvedValue({
      sources: [makeSource('no-timestamp', true), makeSource('ok', true)],
    });
    jest
      .mocked(getEsqlColumnSchema)
      .mockImplementation(async ({ index, fields }) =>
        index !== 'view-no-timestamp'
          ? [{ name: '@timestamp', type: 'date' }]
          : fields
            ? []
            : [{ name: 'message', type: 'text' }]
      );

    const response = await eligibleRoute.handler(makeHandlerParams());

    expect(response.candidates.map(({ sourceId }) => sourceId)).toEqual(['ok']);
    expect(response.unsupported.map(({ sourceId }) => sourceId)).toEqual(['no-timestamp']);
    expect(keepAlivePersistentIndicators.mock.calls.map(([sourceId]) => sourceId)).toEqual([
      'no-timestamp',
    ]);
  });
});
