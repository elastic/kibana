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
import { OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED } from '@kbn/management-settings-ids';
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

const makeHandlerParams = ({
  continuousOnboardingEnabled = true,
  storedContinuousOnboardingEnabled = continuousOnboardingEnabled ? true : undefined,
  storedSettingsReadable = true,
  maintenanceState = 'enabled',
  ensureWorkflow = jest.fn().mockResolvedValue(undefined),
}: {
  /** Value of the space's continuous onboarding setting as the settings cache holds it. */
  continuousOnboardingEnabled?: boolean;
  /** Stored value of the same setting, when the cache is behind it. Without one the key is absent, as the browser write left it. */
  storedContinuousOnboardingEnabled?: boolean;
  /** False when the stored settings read fails, which the settings client answers with no values. */
  storedSettingsReadable?: boolean;
  /** Maintenance state of the request space. */
  maintenanceState?: 'enabled' | 'paused';
  /** Stands in for the workflow service's `ensureWorkflow`. */
  ensureWorkflow?: jest.Mock;
} = {}): HandlerParams =>
  ({
    params: undefined,
    request: { spaceId: 'default' },
    server: {},
    logger: loggingSystemMock.createLogger(),
    maintenanceService: { getState: jest.fn().mockResolvedValue(maintenanceState) },
    continuousOnboardingWorkflowService: { ensureWorkflow },
    workflowClients: {
      streamsKIsOnboardingClient: { getRecentExecutions: jest.fn().mockResolvedValue([]) },
    },
    getScopedClients: jest.fn().mockResolvedValue({
      sourcesClient: {},
      streamDataEsClient: {
        esql: { query: jest.fn().mockResolvedValue({ values: [[1]] }) },
      },
      licensing: {},
      uiSettingsClient: {
        get: jest.fn(async (key: string) =>
          key === OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED
            ? continuousOnboardingEnabled
            : 24
        ),
        getUserProvided: jest.fn(async (bypassCache?: boolean) => {
          if (!storedSettingsReadable) {
            return {};
          }
          const userValue = bypassCache
            ? storedContinuousOnboardingEnabled
            : continuousOnboardingEnabled;
          return {
            buildNum: { userValue: 1 },
            ...(userValue && {
              [OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED]: { userValue },
            }),
          };
        }),
      },
      getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({}),
    }),
  }) as unknown as HandlerParams;

const NOTHING_TO_SCHEDULE = {
  candidates: [],
  alreadyRunning: [],
  upToDate: [],
  unsupported: [],
  skipped: [],
  disabled: [],
  settings: { enabled: false, intervalHours: 24 },
};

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
  });

  it('keeps scheduling when only the settings cache says continuous onboarding is off', async () => {
    (reconcileSourceCatalog as jest.Mock).mockResolvedValue({ sources: [makeSource('on', true)] });
    const ensureWorkflow = jest.fn().mockResolvedValue(undefined);

    const response = await eligibleRoute.handler(
      makeHandlerParams({
        continuousOnboardingEnabled: false,
        storedContinuousOnboardingEnabled: true,
        ensureWorkflow,
      })
    );

    expect(response.candidates.map(({ sourceId }) => sourceId)).toEqual(['on']);
    expect(response.settings.enabled).toBe(true);
    expect(ensureWorkflow).not.toHaveBeenCalled();
  });

  describe('when continuous onboarding is off in the space', () => {
    it('returns nothing to schedule and stops the workflow schedule without cancelling runs', async () => {
      const ensureWorkflow = jest.fn().mockResolvedValue(undefined);

      const response = await eligibleRoute.handler(
        makeHandlerParams({ continuousOnboardingEnabled: false, ensureWorkflow })
      );

      expect(response).toMatchObject(NOTHING_TO_SCHEDULE);
      expect(ensureWorkflow).toHaveBeenCalledTimes(1);
      expect(ensureWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: false, spaceId: 'default', skipExecutionDrain: true })
      );
      expect(reconcileSourceCatalog).not.toHaveBeenCalled();
    });

    it('still returns nothing to schedule when the workflow cannot be disabled', async () => {
      const ensureWorkflow = jest.fn().mockRejectedValue(new Error('not allowed'));

      await expect(
        eligibleRoute.handler(
          makeHandlerParams({ continuousOnboardingEnabled: false, ensureWorkflow })
        )
      ).resolves.toMatchObject(NOTHING_TO_SCHEDULE);
    });

    it('leaves the workflow enabled when the stored settings cannot be read', async () => {
      const ensureWorkflow = jest.fn().mockResolvedValue(undefined);

      await expect(
        eligibleRoute.handler(
          makeHandlerParams({
            continuousOnboardingEnabled: false,
            storedSettingsReadable: false,
            ensureWorkflow,
          })
        )
      ).resolves.toMatchObject(NOTHING_TO_SCHEDULE);
      expect(ensureWorkflow).not.toHaveBeenCalled();
    });

    it('leaves the workflow to Pause and Resume while the space is paused', async () => {
      const ensureWorkflow = jest.fn().mockResolvedValue(undefined);

      await expect(
        eligibleRoute.handler(
          makeHandlerParams({
            continuousOnboardingEnabled: false,
            maintenanceState: 'paused',
            ensureWorkflow,
          })
        )
      ).resolves.toMatchObject(NOTHING_TO_SCHEDULE);
      expect(ensureWorkflow).not.toHaveBeenCalled();
    });
  });
});
