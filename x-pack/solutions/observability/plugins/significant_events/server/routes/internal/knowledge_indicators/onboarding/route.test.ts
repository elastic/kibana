/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  KIsOnboardingStep,
  MAX_ID_LENGTH,
  NightshiftModelNotFoundError,
  SignificantEventsWorkflowStatus,
} from '@kbn/significant-events-schema';
import { forbidden } from '@hapi/boom';
import { assertSignificantEventsAccess } from '../../../utils/assert_significant_events_access';
import { canOnboard } from '../extraction/select_supported_candidates';
import { internalKIOnboardingRoutes } from './route';

jest.mock('../../../utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../extraction/select_supported_candidates', () => ({
  canOnboard: jest.fn(),
}));

const mockResolveNightshiftModelForRequest = jest.fn(async ({ step }: { step: string }) =>
  step === 'kiExtraction' ? 'canonical-features-model' : 'canonical-queries-model'
);

jest.mock('@kbn/nightshift-ai', () => ({
  ...jest.requireActual('@kbn/nightshift-ai'),
  resolveNightshiftModelForRequest: (options: { step: string }) =>
    mockResolveNightshiftModelForRequest(options),
}));

const route = internalKIOnboardingRoutes['POST /internal/streams/{sourceId}/onboarding/_execute'];
const bulkStatusRoute =
  internalKIOnboardingRoutes['POST /internal/streams/onboarding/_bulk_status'];
const statusRoute =
  internalKIOnboardingRoutes['GET /internal/streams/{sourceId}/onboarding/_status'];
const canOnboardRoute =
  internalKIOnboardingRoutes['GET /internal/streams/{sourceId}/onboarding/_can_onboard'];
type HandlerParams = Parameters<typeof route.handler>[0];

const makeHandlerParams = ({
  steps = [KIsOnboardingStep.FeaturesIdentification, KIsOnboardingStep.QueriesGeneration],
  connectors = { features: 'features-alias', queries: 'queries-alias' },
}: {
  steps?: KIsOnboardingStep[];
  connectors?: { features?: string; queries?: string };
} = {}) => {
  const run = jest.fn().mockResolvedValue({ executionId: 'execution-1' });
  const getSource = jest
    .fn()
    .mockResolvedValue({ source: { id: 'logs.test', slug: 'logs-test', enabled: true } });
  const request = { spaceId: 'default' };
  const server = {
    inference: {},
    core: { savedObjects: {}, uiSettings: {} },
  };
  const licensing = {};

  return {
    handlerParams: {
      params: {
        path: { sourceId: 'logs.test' },
        body: {
          action: 'schedule',
          from: 1,
          to: 2,
          steps,
          connectors,
        },
      },
      request,
      getScopedClients: jest.fn().mockResolvedValue({
        licensing,
        sourcesClient: { get: getSource },
      }),
      server,
      workflowClients: { streamsKIsOnboardingClient: { run } },
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
    } as unknown as HandlerParams,
    getSource,
    licensing,
    request,
    run,
    server,
  };
};

beforeEach(() => {
  jest.clearAllMocks();
});

it('bounds per-step connector overrides', () => {
  expect(
    route.params.safeParse({
      path: { sourceId: 'logs.test' },
      body: {
        action: 'schedule',
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-02T00:00:00.000Z',
        connectors: { features: 'x'.repeat(MAX_ID_LENGTH + 1) },
      },
    }).success
  ).toBe(false);
});

it('resolves strict overrides and forwards canonical connector IDs', async () => {
  const { handlerParams, licensing, run, server } = makeHandlerParams();

  await expect(route.handler(handlerParams)).resolves.toEqual({
    status: SignificantEventsWorkflowStatus.InProgress,
    executionId: 'execution-1',
  });

  expect(assertSignificantEventsAccess).toHaveBeenCalledWith({ server, licensing });
  expect(mockResolveNightshiftModelForRequest).toHaveBeenCalledWith(
    expect.objectContaining({ step: 'kiExtraction', requestedId: 'features-alias' })
  );
  expect(mockResolveNightshiftModelForRequest).toHaveBeenCalledWith(
    expect.objectContaining({ step: 'kiQueryGeneration', requestedId: 'queries-alias' })
  );
  expect(run).toHaveBeenCalledWith({
    inputs: {
      sourceId: 'logs.test',
      sourceSlug: 'logs-test',
      features: {
        skip: false,
        start: 1,
        end: 2,
        connectorId: 'canonical-features-model',
      },
      queries: {
        skip: false,
        connectorId: 'canonical-queries-model',
      },
    },
    request: handlerParams.request,
  });
});

it('does not resolve or forward a model for a skipped step', async () => {
  const { handlerParams, run } = makeHandlerParams({
    steps: [KIsOnboardingStep.QueriesGeneration],
  });

  await route.handler(handlerParams);

  expect(mockResolveNightshiftModelForRequest).toHaveBeenCalledTimes(1);
  expect(mockResolveNightshiftModelForRequest).toHaveBeenCalledWith(
    expect.objectContaining({ step: 'kiQueryGeneration' })
  );
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({
      inputs: expect.objectContaining({
        features: { skip: true, start: 1, end: 2 },
      }),
    })
  );
});

it('maps an unknown strict override to a 400 response', async () => {
  const { handlerParams, run } = makeHandlerParams();
  mockResolveNightshiftModelForRequest.mockRejectedValueOnce(
    new NightshiftModelNotFoundError('missing-model')
  );

  await expect(route.handler(handlerParams)).rejects.toMatchObject({
    output: { statusCode: 400 },
  });
  expect(run).not.toHaveBeenCalled();
});

describe('canOnboardRoute', () => {
  it('reports why a source cannot be onboarded', async () => {
    const handlerParams = {
      params: { path: { sourceId: 'logs.test' }, query: { start: 1, end: 2 } },
      request: {},
      server: {},
      getScopedClients: jest.fn().mockResolvedValue({
        sourcesClient: {
          get: jest.fn().mockResolvedValue({ source: { view_name: 'view-logs-test' } }),
        },
      }),
    } as unknown as Parameters<typeof canOnboardRoute.handler>[0];

    const refusal = {
      canOnboard: false,
      code: 'invalid_timestamp',
      reason: 'no @timestamp',
    } as const;
    jest.mocked(canOnboard).mockResolvedValueOnce(refusal);
    await expect(canOnboardRoute.handler(handlerParams)).resolves.toEqual(refusal);
    expect(canOnboard).toHaveBeenCalledWith(
      expect.objectContaining({ index: 'view-logs-test', window: { start: 1, end: 2 } })
    );
  });

  it('defaults a missing bound to the last 24 hours', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-02T00:00:00.000Z'));
    const now = Date.now();
    const { query } = canOnboardRoute.params.shape;
    const handlerParams = {
      params: { path: { sourceId: 'logs.test' } },
      request: {},
      server: {},
      getScopedClients: jest.fn().mockResolvedValue({
        sourcesClient: {
          get: jest.fn().mockResolvedValue({ source: { view_name: 'view-logs-test' } }),
        },
      }),
    } as unknown as Parameters<typeof canOnboardRoute.handler>[0];

    await canOnboardRoute.handler(handlerParams);
    expect(canOnboard).toHaveBeenLastCalledWith(
      expect.objectContaining({ window: { start: now - 24 * 60 * 60_000, end: now } })
    );
    jest.useRealTimers();

    expect(query.parse(undefined)).toBeUndefined();
    expect(query.parse({ start: '1', end: '1' })).toEqual({ start: 1, end: 1 });
    expect(query.parse({ start: '1' })).toEqual({ start: 1 });
    expect(() => query.parse({ start: '', end: '' })).toThrow();
    expect(() => query.parse({ start: '2', end: '1' })).toThrow(
      '[start] must be less than or equal to [end]'
    );
    expect(() => query.parse({ start: '8640000000000001', end: '8640000000000001' })).toThrow();
  });
});

describe('onboardingBulkStatusRoute', () => {
  it('returns not_started for ids outside the space catalog', async () => {
    const getStatuses = jest.fn().mockResolvedValue({
      'source-a': {
        status: SignificantEventsWorkflowStatus.InProgress,
        executionId: 'exec-1',
      },
    });
    const handlerParams = {
      params: { body: { sourceIds: ['source-a', 'other-space-source'] } },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: {
          list: jest.fn().mockResolvedValue({
            sources: [{ id: 'source-a', slug: 'slug-a' }],
            total: 1,
            page: 1,
            per_page: 10_000,
          }),
        },
      }),
      server: {},
      workflowClients: {
        streamsKIsOnboardingClient: { getStatuses },
      },
    } as unknown as Parameters<typeof bulkStatusRoute.handler>[0];

    const result = await bulkStatusRoute.handler(handlerParams);

    expect(getStatuses).toHaveBeenCalledWith({
      sources: [{ id: 'source-a', slug: 'slug-a' }],
      request: handlerParams.request,
    });
    expect(result).toEqual({
      'source-a': {
        status: SignificantEventsWorkflowStatus.InProgress,
        executionId: 'exec-1',
      },
      'other-space-source': {
        status: SignificantEventsWorkflowStatus.NotStarted,
        executionId: null,
      },
    });
    expect(assertSignificantEventsAccess).toHaveBeenCalled();
  });

  it('keeps the cancellation reason from a caller who cannot read the source', async () => {
    const cancelled = (
      executionId: string,
      code = 'invalid_timestamp',
      reason: string | null = 'names a field'
    ) => ({
      status: SignificantEventsWorkflowStatus.Canceled,
      executionId,
      cancellation: reason ? { code, reason } : { code },
    });
    const handlerParams = {
      params: { body: { sourceIds: ['readable', 'readable-no-reason', 'unreadable', 'quiet'] } },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: {
          list: jest.fn().mockResolvedValue({
            sources: [
              { id: 'readable', slug: 'slug-a' },
              { id: 'readable-no-reason', slug: 'slug-d' },
              { id: 'unreadable', slug: 'slug-b' },
              { id: 'quiet', slug: 'slug-c' },
            ],
            total: 4,
            page: 1,
            per_page: 10_000,
          }),
          assertReadable: jest.fn(async (sourceId: string) => {
            if (!sourceId.startsWith('readable')) {
              throw forbidden();
            }
          }),
        },
      }),
      server: {},
      workflowClients: {
        streamsKIsOnboardingClient: {
          getStatuses: jest.fn().mockResolvedValue({
            readable: cancelled('exec-1'),
            'readable-no-reason': cancelled('exec-4', 'no_documents', null),
            unreadable: cancelled('exec-2'),
            quiet: cancelled('exec-3', 'no_recent_documents'),
          }),
        },
      },
    } as unknown as Parameters<typeof bulkStatusRoute.handler>[0];

    const result = await bulkStatusRoute.handler(handlerParams);

    expect(result).toEqual({
      readable: cancelled('exec-1'),
      'readable-no-reason': cancelled('exec-4', 'no_documents', null),
      unreadable: { ...cancelled('exec-2'), cancellation: { code: 'invalid_timestamp' } },
      quiet: { status: SignificantEventsWorkflowStatus.Canceled, executionId: 'exec-3' },
    });
  });
});

describe('onboardingExecuteRoute', () => {
  it('rejects scheduling a disabled source', async () => {
    const run = jest.fn();
    const handlerParams = {
      params: {
        path: { sourceId: 'source-a' },
        body: { action: 'schedule', from: Date.now(), to: Date.now(), steps: [] },
      },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: {
          get: jest.fn().mockResolvedValue({
            source: { id: 'source-a', enabled: false },
          }),
        },
      }),
      server: {},
      workflowClients: {
        streamsKIsOnboardingClient: { run },
      },
      maintenanceService: { getState: jest.fn() },
    } as unknown as HandlerParams;

    const error = await route.handler(handlerParams).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      message: 'Cannot schedule onboarding for a disabled source',
      output: { statusCode: 400 },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('answers a cancel only after the source runs have stopped', async () => {
    const order: string[] = [];
    const cancel = jest.fn(async () => {
      order.push('cancel');
    });
    const waitForSourceRunsToStop = jest.fn(async () => {
      order.push('wait');
      return true;
    });
    const getStatus = jest.fn(async () => {
      order.push('status');
      return { status: 'canceled', executionId: 'exec-1' };
    });
    const handlerParams = {
      params: { path: { sourceId: 'source-a' }, body: { action: 'cancel' } },
      request: { spaceId: 'default' },
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: {
          get: jest.fn().mockResolvedValue({
            source: { id: 'source-a', slug: 'a', enabled: true, esql_updated_at: '2026-01-01' },
          }),
          assertReadable: jest.fn().mockResolvedValue(undefined),
        },
      }),
      server: {},
      workflowClients: {
        streamsKIsOnboardingClient: { cancel, waitForSourceRunsToStop, getStatus },
      },
      maintenanceService: { getState: jest.fn() },
    } as unknown as HandlerParams;

    await route.handler(handlerParams);

    expect(order).toEqual(['cancel', 'wait', 'status']);
    expect(waitForSourceRunsToStop).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'source-a' })
    );
  });

  describe('stored output of a completed run', () => {
    const completed = {
      status: SignificantEventsWorkflowStatus.Completed,
      executionId: 'exec-1',
      features: { discovered: ['f1'] },
      queries: { persisted: ['q1'] },
      keepAlive: { kept: 1 },
    };
    const setup = ({ readable }: { readable: boolean }) => {
      const getStatus = jest.fn().mockResolvedValue(completed);
      const assertReadable = jest.fn(async () => {
        if (!readable) {
          throw forbidden('Cannot read source');
        }
      });
      const base = {
        request: { spaceId: 'default' },
        getScopedClients: jest.fn().mockResolvedValue({
          licensing: {},
          sourcesClient: {
            get: jest.fn().mockResolvedValue({
              source: { id: 'source-a', slug: 'a', enabled: true, esql_updated_at: '2026-01-01' },
            }),
            assertReadable,
          },
        }),
        server: {},
        workflowClients: {
          streamsKIsOnboardingClient: {
            cancel: jest.fn(),
            waitForSourceRunsToStop: jest.fn().mockResolvedValue(true),
            getStatus,
          },
        },
        maintenanceService: { getState: jest.fn() },
      };
      return { base, getStatus };
    };

    it('does not return the status of a source the caller cannot read', async () => {
      const { base, getStatus } = setup({ readable: false });

      await expect(
        statusRoute.handler({
          ...base,
          params: { path: { sourceId: 'source-a' } },
        } as unknown as Parameters<typeof statusRoute.handler>[0])
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(getStatus).not.toHaveBeenCalled();
    });

    it('returns the output of a source the caller can read', async () => {
      const { base } = setup({ readable: true });

      await expect(
        statusRoute.handler({
          ...base,
          params: { path: { sourceId: 'source-a' } },
        } as unknown as Parameters<typeof statusRoute.handler>[0])
      ).resolves.toEqual(completed);
    });

    it('drops the stored output from the cancel response when the caller cannot read the source', async () => {
      const { base } = setup({ readable: false });

      await expect(
        route.handler({
          ...base,
          params: { path: { sourceId: 'source-a' }, body: { action: 'cancel' } },
        } as unknown as HandlerParams)
      ).resolves.toEqual({
        status: SignificantEventsWorkflowStatus.Completed,
        executionId: 'exec-1',
      });
    });
  });
});
