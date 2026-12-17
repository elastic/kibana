/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { syncRoutes } from './sync_route';
import { assertSignificantEventsAccess } from '../../utils/assert_significant_events_access';
import { StatusError } from '../../../lib/errors/status_error';

jest.mock('../../utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn().mockResolvedValue(undefined),
}));

const route = syncRoutes['GET /internal/streams/_knowledge_indicators/_streams_with_indicators'];

type HandlerParams = Parameters<typeof route.handler>[0];

const makeHandlerParams = ({ sourceIds }: { sourceIds: string[] }): HandlerParams =>
  ({
    params: {},
    request: { spaceId: 'default' },
    getScopedClients: jest.fn().mockResolvedValue({
      licensing: {},
      sourcesClient: {
        list: jest.fn().mockResolvedValue({
          sources: sourceIds.map((id) => ({ id, enabled: true })),
          total: sourceIds.length,
          page: 1,
          per_page: 100,
        }),
      },
      getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({
        getSourceIdsToReconcile: jest.fn().mockResolvedValue(sourceIds),
        findSourceIdsWithOwnedRules: jest.fn().mockResolvedValue(sourceIds),
        findSourceIdsWithRulesInState: jest.fn().mockResolvedValue([]),
        setSourceRulesEnabled: jest.fn().mockResolvedValue(undefined),
        deleteOwnedRules: jest.fn().mockResolvedValue(undefined),
        deleteAllQueries: jest.fn().mockResolvedValue(undefined),
        deleteIndicators: jest.fn().mockResolvedValue(undefined),
      }),
    }),
    workflowClients: {},
    maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
    logger: { warn: jest.fn() },
    server: {} as HandlerParams['server'],
  }) as unknown as HandlerParams;

describe('streamsWithIndicatorsRoute', () => {
  beforeEach(() => {
    (assertSignificantEventsAccess as jest.Mock).mockClear();
  });

  it('maps source ids to the foreach item shape', async () => {
    const result = await route.handler(
      makeHandlerParams({ sourceIds: ['logs.nginx', 'logs.app'] })
    );

    expect(result).toEqual({
      sources: [{ sourceId: 'logs.nginx' }, { sourceId: 'logs.app' }],
    });
  });

  it('returns an empty list when there is nothing to reconcile', async () => {
    const result = await route.handler(makeHandlerParams({ sourceIds: [] }));

    expect(result).toEqual({ sources: [] });
  });

  it('enforces significant events access', async () => {
    await route.handler(makeHandlerParams({ sourceIds: [] }));

    expect(assertSignificantEventsAccess).toHaveBeenCalledTimes(1);
  });
});

describe('reconcileSourceRoute', () => {
  const reconcileSource = syncRoutes['POST /internal/streams/{sourceId}/_reconcile_source'];
  type ReconcileParams = Parameters<typeof reconcileSource.handler>[0];

  const SOURCE = { id: 'source-1', slug: 'nginx', enabled: true, esql_updated_at: 'rev-2' };

  const makeReconcileParams = ({
    sources = [SOURCE],
    getDetectionClient,
  }: { sources?: Array<typeof SOURCE>; getDetectionClient?: jest.Mock } = {}) => {
    const order: string[] = [];
    const state = { revision: 'rev-1', onboardingScheduled: true };
    const scheduleSourceOnboarding = jest.fn(async () => {
      order.push('schedule');
      return true;
    });
    const sourceKnowledgeState = {
      runExclusive: jest.fn(
        async ({
          run,
        }: {
          run: (
            current: typeof state & { lease: null },
            checkpoint: (patch: Partial<typeof state>) => Promise<void>
          ) => Promise<unknown>;
        }) => {
          order.push('lease:start');
          try {
            return await run({ ...state, lease: null }, async (patch) => {
              Object.assign(state, patch);
            });
          } finally {
            order.push('lease:end');
          }
        }
      ),
      retire: jest.fn(async ({ run }: { run: () => Promise<void> }) => run()),
    };
    const logger = { error: jest.fn(), warn: jest.fn() };
    const handlerParams = {
      params: { path: { sourceId: SOURCE.id }, body: { sourceSlug: SOURCE.slug } },
      request: { spaceId: 'default' },
      logger,
      getScopedClients: jest.fn().mockResolvedValue({
        licensing: {},
        sourcesClient: {
          list: jest.fn().mockResolvedValue({ sources }),
          get: jest.fn().mockResolvedValue({ source: sources[0] ?? SOURCE }),
        },
        sourceKnowledgeState,
        scheduleSourceOnboarding,
        getDetectionClient,
        getKnowledgeIndicatorClient: jest.fn().mockResolvedValue({
          setSourceRulesEnabled: jest.fn(async () => {
            order.push('rules');
          }),
          deleteOwnedRules: jest.fn().mockResolvedValue(undefined),
          deleteAllQueries: jest.fn().mockResolvedValue(undefined),
          deleteIndicators: jest.fn().mockResolvedValue(undefined),
        }),
      }),
      workflowClients: {},
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      server: {} as ReconcileParams['server'],
    } as unknown as ReconcileParams;
    return { handlerParams, scheduleSourceOnboarding, sourceKnowledgeState, logger, order };
  };

  it('schedules the new revision even when continuous onboarding is off', async () => {
    const { handlerParams, scheduleSourceOnboarding } = makeReconcileParams();

    await expect(reconcileSource.handler(handlerParams)).resolves.toEqual({ reconciled: true });

    expect(scheduleSourceOnboarding).toHaveBeenCalledWith(SOURCE, {
      ignoreContinuousSetting: true,
    });
  });

  it('schedules onboarding after the rules lease is released', async () => {
    const { handlerParams, order } = makeReconcileParams();

    await reconcileSource.handler(handlerParams);

    expect(order).toEqual([
      'lease:start',
      'lease:end',
      'lease:start',
      'rules',
      'lease:end',
      'lease:start',
      'lease:end',
      'schedule',
    ]);
  });

  it('marks the detections of a deleted source as processed', async () => {
    const markSourceDetectionsProcessed = jest.fn().mockResolvedValue(2);
    const { handlerParams } = makeReconcileParams({
      sources: [],
      getDetectionClient: jest.fn().mockResolvedValue({ markSourceDetectionsProcessed }),
    });

    await expect(reconcileSource.handler(handlerParams)).resolves.toEqual({ reconciled: true });

    expect(markSourceDetectionsProcessed).toHaveBeenCalledWith({
      sourceId: SOURCE.id,
      processedBy: 'source-deleted',
    });
  });

  it('retires the knowledge state of a deleted source, and logs a failed cleanup before rethrowing', async () => {
    const { handlerParams, sourceKnowledgeState, logger } = makeReconcileParams({ sources: [] });

    await reconcileSource.handler(handlerParams);

    expect(sourceKnowledgeState.retire).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: SOURCE.id })
    );

    sourceKnowledgeState.retire.mockRejectedValueOnce(new Error('cleanup failed'));

    await expect(reconcileSource.handler(handlerParams)).rejects.toThrow('cleanup failed');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining(SOURCE.id));
  });

  it('only warns when the cleanup of a deleted source waits on a held lease', async () => {
    const { handlerParams, sourceKnowledgeState, logger } = makeReconcileParams({ sources: [] });
    sourceKnowledgeState.retire.mockRejectedValueOnce(new StatusError('lease held', 409));

    await expect(reconcileSource.handler(handlerParams)).rejects.toThrow('lease held');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(SOURCE.id));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('only warns when the cleanup of a deleted source hits a Task Manager task that is already running', async () => {
    const { handlerParams, sourceKnowledgeState, logger } = makeReconcileParams({ sources: [] });
    handlerParams.workflowClients.streamsKIsOnboardingClient = {
      cancelBySource: jest.fn().mockRejectedValue(new TaskAlreadyRunningError('workflow-wake-1')),
    } as unknown as typeof handlerParams.workflowClients.streamsKIsOnboardingClient;

    await expect(reconcileSource.handler(handlerParams)).rejects.toThrow(
      'Failed to run task "workflow-wake-1" as it is currently running'
    );
    expect(sourceKnowledgeState.retire).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(SOURCE.id));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('leaves the detections of a live source alone', async () => {
    const markSourceDetectionsProcessed = jest.fn();
    const { handlerParams } = makeReconcileParams({
      getDetectionClient: jest.fn().mockResolvedValue({ markSourceDetectionsProcessed }),
    });

    await reconcileSource.handler(handlerParams);

    expect(markSourceDetectionsProcessed).not.toHaveBeenCalled();
  });

  // With the multi-space flag off, a source removed or disabled in another space must still be
  // retired: the source change listener enqueues this route for it there.
  describe('outside a Nightshift space', () => {
    const inMarketing = (params: ReconcileParams): ReconcileParams =>
      ({ ...params, request: { spaceId: 'marketing' } }) as unknown as ReconcileParams;

    it('retires a deleted source', async () => {
      const markSourceDetectionsProcessed = jest.fn();
      const { handlerParams, sourceKnowledgeState } = makeReconcileParams({
        sources: [],
        getDetectionClient: jest.fn().mockResolvedValue({ markSourceDetectionsProcessed }),
      });

      await expect(reconcileSource.handler(inMarketing(handlerParams))).resolves.toEqual({
        reconciled: true,
      });
      expect(markSourceDetectionsProcessed).toHaveBeenCalled();
      expect(sourceKnowledgeState.retire).toHaveBeenCalled();
    });

    it('turns off the rules of a disabled source without scheduling onboarding', async () => {
      const { handlerParams, scheduleSourceOnboarding, order } = makeReconcileParams({
        sources: [{ ...SOURCE, enabled: false }],
      });

      await expect(reconcileSource.handler(inMarketing(handlerParams))).resolves.toEqual({
        reconciled: true,
      });
      expect(order).toContain('rules');
      expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    });

    it('refuses an enabled source', async () => {
      const { handlerParams, scheduleSourceOnboarding, order } = makeReconcileParams();

      await expect(reconcileSource.handler(inMarketing(handlerParams))).rejects.toThrow(
        /only available in the "default" space/
      );
      expect(order).toEqual([]);
      expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    });
  });
});
