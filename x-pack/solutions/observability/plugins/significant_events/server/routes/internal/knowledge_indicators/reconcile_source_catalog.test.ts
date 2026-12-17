/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { SourcesClient } from '@kbn/nightshift-sources-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { ExecutionStatus } from '@kbn/workflows';
import type { SourceChangeEvent } from '@kbn/nightshift-sources-plugin/server';
import type { SourceKnowledgeStateClient } from '../../../lib/knowledge_indicators/source_knowledge_state';
import { loggerMock } from '@kbn/logging-mocks';
import { StatusError } from '../../../lib/errors/status_error';
import {
  createSourceChangeListener,
  reconcileSourceCatalog,
  reconcileSourceRevision,
  resetSourceKnowledge,
} from './reconcile_source_catalog';

const request = { spaceId: 'default' } as KibanaRequest;
const logger = loggerMock.create();

// `makeSource` derives a slug as `<id>-slug`, so the id is recovered by stripping the suffix.
const idOfSlug = (sourceSlug: string) => sourceSlug.replace(/-slug$/, '');

const runningExecution = (sourceSlug: string) => ({
  status: ExecutionStatus.RUNNING,
  concurrencyGroupKey: `nightshift-source-onboarding-${sourceSlug}:${idOfSlug(sourceSlug)}`,
});

const makeSource = (
  overrides: Partial<NightshiftSource> & Pick<NightshiftSource, 'id'>
): NightshiftSource => ({
  title: overrides.id,
  description: '',
  tags: [],
  esql: 'FROM logs-*',
  type: 'logs',
  slug: `${overrides.id}-slug`,
  view_name: `$.nightshift.sources.default.${overrides.id}`,
  enabled: true,
  created_by: 'user',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  esql_updated_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const makeSourcesClient = (sources: NightshiftSource[]): SourcesClient =>
  ({
    list: jest.fn().mockResolvedValue({
      sources,
      total: sources.length,
      page: 1,
      per_page: 100,
    }),
  }) as unknown as SourcesClient;

const makeKiClient = (reconcileIds: string[] = [], ownedRuleIds: string[] = reconcileIds) => ({
  setSourceRulesEnabled: jest.fn().mockResolvedValue(undefined),
  findSourceIdsWithOwnedRules: jest.fn().mockResolvedValue(ownedRuleIds),
  // Every source asked about is out of line by default, so its rules are toggled as before.
  findSourceIdsWithRulesInState: jest.fn(
    async (sourceIds: string[], _enabled: boolean) => sourceIds
  ),
  getSourceIdsToReconcile: jest.fn().mockResolvedValue(reconcileIds),
  deleteOwnedRules: jest.fn().mockResolvedValue(undefined),
  deleteAllQueries: jest.fn().mockResolvedValue(undefined),
  deleteIndicators: jest.fn().mockResolvedValue(undefined),
});

describe('reconcileSourceCatalog', () => {
  const cancelBySource = jest.fn().mockResolvedValue(null);
  const onboardingWithRuns = (sourceSlugs: string[]) => ({
    cancelBySource,
    getNonTerminalExecutions: jest.fn().mockResolvedValue(sourceSlugs.map(runningExecution)),
  });

  beforeEach(() => {
    cancelBySource.mockClear();
  });

  it('disables rules and cancels onboarding by slug for a disabled source', async () => {
    const kiClient = makeKiClient(['disabled-source']);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'disabled-source', enabled: false })]),
      kiClient,
      onboardingClient: onboardingWithRuns(['disabled-source-slug']),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'disabled-source',
      sourceSlug: 'disabled-source-slug',
      request,
    });
    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('disabled-source', false);
    expect(cancelBySource.mock.invocationCallOrder[0]).toBeLessThan(
      kiClient.setSourceRulesEnabled.mock.invocationCallOrder[0]
    );
    expect(kiClient.deleteOwnedRules).not.toHaveBeenCalled();
  });

  it('aligns the remaining sources and sweeps orphans before reporting a failing source', async () => {
    const kiClient = makeKiClient(['first', 'second']);
    cancelBySource.mockRejectedValueOnce(new Error('cancel rejected'));

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([
          makeSource({ id: 'first', enabled: false }),
          makeSource({ id: 'second', enabled: false }),
        ]),
        kiClient,
        onboardingClient: onboardingWithRuns(['first-slug', 'orphan-slug']),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).rejects.toThrow('cancel rejected');

    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('first', false);
    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('second', false);
    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'orphan',
      sourceSlug: 'orphan-slug',
      request,
    });
  });

  it('skips a source whose lease is held and still aligns the others', async () => {
    const kiClient = makeKiClient(['busy', 'idle']);
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(async ({ sourceId, run }) => {
        if (sourceId === 'busy') {
          throw new StatusError('A write is in progress', 409);
        }
        return run(
          { revision: '2026-01-01T00:00:00.000Z', onboardingScheduled: true, lease: null },
          jest.fn()
        );
      }),
      write: jest.fn(),
      retire: jest.fn(),
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn(),
    };

    await expect(
      reconcileSourceCatalog({
        sourcesClient: {
          ...makeSourcesClient([makeSource({ id: 'busy' }), makeSource({ id: 'idle' })]),
          get: jest.fn(async (id: string) => ({ source: makeSource({ id }) })),
        } as unknown as SourcesClient,
        kiClient,
        onboardingClient: onboardingWithRuns([]),
        sourceKnowledgeState,
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).resolves.toEqual(expect.objectContaining({ reconcileIds: ['busy', 'idle'] }));

    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('idle', true);
  });

  it('stops scheduling onboarding once the sweep budget is spent', async () => {
    const sources = ['a', 'b', 'c'].map((id) => makeSource({ id }));
    const states = new Map<
      string,
      { revision?: string; onboardingScheduled: boolean; onboardingReservedAt?: number | null }
    >();
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(async ({ sourceId, run }) => {
        const state = states.get(sourceId) ?? { revision: undefined, onboardingScheduled: false };
        states.set(sourceId, state);
        return run({ ...state, lease: null }, async (patch) => {
          Object.assign(state, patch);
        });
      }),
      write: jest.fn(),
      retire: jest.fn(),
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn(),
    };
    const scheduleSourceOnboarding = jest.fn(async () => true);

    await reconcileSourceCatalog({
      sourcesClient: {
        ...makeSourcesClient(sources),
        get: jest.fn(async (id: string) => ({ source: makeSource({ id }) })),
      } as unknown as SourcesClient,
      kiClient: makeKiClient(),
      onboardingClient: onboardingWithRuns(['running-slug']),
      sourceKnowledgeState,
      scheduleSourceOnboarding,
      maxScheduled: 2,
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    // One slot is taken by the run already going, so only one new source starts.
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
    expect(states.get('a')?.onboardingReservedAt).toEqual(expect.any(Number));
    expect(states.get('b')?.onboardingScheduled).toBe(false);
    expect(states.get('c')?.onboardingScheduled).toBe(false);
  });

  it('cancels a disabled source run before waiting for its lease', async () => {
    const kiClient = makeKiClient(['disabled-source']);
    const order: string[] = [];
    cancelBySource.mockImplementationOnce(async () => {
      order.push('cancel');
      return null;
    });
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(async ({ run }) => {
        order.push('lease');
        return run({ revision: undefined, onboardingScheduled: false, lease: null }, jest.fn());
      }),
      write: jest.fn(),
      retire: jest.fn(),
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn(),
    };

    const disabled = makeSource({ id: 'disabled-source', enabled: false });
    await reconcileSourceCatalog({
      sourcesClient: {
        ...makeSourcesClient([disabled]),
        get: jest.fn(async () => ({ source: disabled })),
      } as unknown as SourcesClient,
      kiClient,
      onboardingClient: onboardingWithRuns(['disabled-source-slug']),
      sourceKnowledgeState,
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    // The first lease is the revision reconcile; the enabled-flag alignment must cancel before its own.
    expect(order).toEqual(['lease', 'cancel', 'lease']);
  });

  it('cancels the other orphan runs and retires gone sources when one orphan cancel fails', async () => {
    const kiClient = makeKiClient(['gone-1']);
    cancelBySource.mockRejectedValueOnce(new Error('orphan cancel rejected'));

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        onboardingClient: onboardingWithRuns(['orphan-a-slug', 'orphan-b-slug']),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).rejects.toThrow('orphan cancel rejected');

    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'orphan-b',
      sourceSlug: 'orphan-b-slug',
      request,
    });
    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-1');
  });

  it("does not fail the sweep when an orphan run's task is already running, and still retires gone sources", async () => {
    const kiClient = makeKiClient(['gone-1']);
    cancelBySource.mockRejectedValueOnce(new TaskAlreadyRunningError('workflow-wake-1'));

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        onboardingClient: onboardingWithRuns(['orphan-a-slug']),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).resolves.toEqual(expect.objectContaining({ reconcileIds: [] }));

    expect(cancelBySource).toHaveBeenCalledTimes(1);
    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-1');
  });

  it('does not fail the sweep when every orphan cancel failure is a retryable conflict', async () => {
    const kiClient = makeKiClient(['gone-1']);
    cancelBySource.mockRejectedValueOnce(
      new AggregateError(
        [new TaskAlreadyRunningError('workflow-wake-1'), new StatusError('lease held', 409)],
        'Failed to cancel several executions'
      )
    );

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        onboardingClient: onboardingWithRuns(['orphan-a-slug']),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).resolves.toEqual(expect.objectContaining({ reconcileIds: [] }));

    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-1');
  });

  it('still reports an orphan cancel failure that arrives with a task already running', async () => {
    const kiClient = makeKiClient(['gone-1']);
    cancelBySource.mockRejectedValueOnce(
      new AggregateError(
        [new TaskAlreadyRunningError('workflow-wake-1'), new Error('cancel rejected')],
        'Failed to cancel several executions'
      )
    );

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        onboardingClient: onboardingWithRuns(['orphan-a-slug']),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).rejects.toThrow('Failed to cancel several executions');

    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-1');
  });

  it('retires the other gone sources when retiring one fails', async () => {
    const kiClient = makeKiClient(['gone-1', 'gone-2']);
    kiClient.deleteOwnedRules.mockRejectedValueOnce(new Error('rules unavailable'));

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        onboardingClient: onboardingWithRuns([]),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).rejects.toThrow('rules unavailable');

    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-2');
  });

  it('enables rules for an enabled source and leaves onboarding running', async () => {
    const kiClient = makeKiClient(['enabled-source']);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'enabled-source' })]),
      kiClient,
      onboardingClient: onboardingWithRuns(['enabled-source-slug']),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('enabled-source', true);
    expect(cancelBySource).not.toHaveBeenCalled();
    expect(kiClient.deleteIndicators).not.toHaveBeenCalled();
  });

  it('does not re-enable rules while maintenance is paused', async () => {
    const kiClient = makeKiClient([], ['enabled-source', 'disabled-source']);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([
        makeSource({ id: 'enabled-source' }),
        makeSource({ id: 'disabled-source', enabled: false }),
      ]),
      kiClient,
      onboardingClient: onboardingWithRuns(['disabled-source-slug']),
      maintenanceService: { getState: jest.fn().mockResolvedValue('paused') },
      request,
      logger,
    });

    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledTimes(1);
    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('disabled-source', false);
    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'disabled-source',
      sourceSlug: 'disabled-source-slug',
      request,
    });
  });

  it('skips cancel when no onboarding client is available', async () => {
    const kiClient = makeKiClient([], ['disabled-source']);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'disabled-source', enabled: false })]),
      kiClient,
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('disabled-source', false);
    expect(cancelBySource).not.toHaveBeenCalled();
  });

  it('cancels a disabled source that owns no rules without toggling rules or taking a second lease', async () => {
    const kiClient = makeKiClient([], []);
    const disabled = makeSource({ id: 'disabled-source', enabled: false });
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(async ({ run }) =>
        run(
          { revision: disabled.esql_updated_at, onboardingScheduled: false, lease: null },
          jest.fn()
        )
      ),
      write: jest.fn(),
      retire: jest.fn(),
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn(),
    };
    await reconcileSourceCatalog({
      sourcesClient: {
        ...makeSourcesClient([disabled]),
        get: jest.fn(async () => ({ source: disabled })),
      } as unknown as SourcesClient,
      kiClient,
      onboardingClient: onboardingWithRuns(['disabled-source-slug']),
      sourceKnowledgeState,
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'disabled-source',
      sourceSlug: 'disabled-source-slug',
      request,
    });
    expect(kiClient.setSourceRulesEnabled).not.toHaveBeenCalled();
    // Only the revision reconcile locks: with no rule to toggle, the second lease guards nothing.
    expect(sourceKnowledgeState.runExclusive).toHaveBeenCalledTimes(1);
  });

  describe('locking a source only when its revision needs reconciling', () => {
    const revision = '2026-01-01T00:00:00.000Z';
    type StoredState = Parameters<
      Parameters<SourceKnowledgeStateClient['runExclusive']>[0]['run']
    >[0];

    it.each<
      [string, { enabled: boolean; stored?: StoredState; readFails?: boolean; locks: boolean }]
    >([
      ['a source with no state object yet', { enabled: true, locks: true }],
      [
        'a source whose query changed',
        {
          enabled: true,
          stored: { revision: 'older', onboardingScheduled: true, lease: null },
          locks: true,
        },
      ],
      [
        'an enabled source that still needs onboarding',
        {
          enabled: true,
          stored: { revision, onboardingReservedAt: null, lease: null },
          locks: true,
        },
      ],
      [
        'any source when the states cannot be read',
        {
          enabled: false,
          stored: { revision, lease: null },
          readFails: true,
          locks: true,
        },
      ],
      [
        'an enabled source whose onboarding is already scheduled',
        {
          enabled: true,
          stored: { revision, onboardingScheduled: true, lease: null },
          locks: false,
        },
      ],
      [
        'an unchanged disabled source',
        { enabled: false, stored: { revision, lease: null }, locks: false },
      ],
    ])('%s', async (_, { enabled, stored, readFails = false, locks }) => {
      const source = makeSource({ id: 'source', enabled, esql_updated_at: revision });
      const sourceKnowledgeState: SourceKnowledgeStateClient = {
        runExclusive: jest.fn(async ({ run }) =>
          run(stored ?? { lease: null, onboardingScheduled: false }, jest.fn())
        ),
        getStates: readFails
          ? jest.fn().mockRejectedValue(new Error('read failed'))
          : jest.fn().mockResolvedValue(new Map(stored ? [['source', stored]] : [])),
        write: jest.fn(),
        retire: jest.fn(),
        listSourceIds: jest.fn().mockResolvedValue([]),
      };

      await reconcileSourceCatalog({
        sourcesClient: {
          ...makeSourcesClient([source]),
          get: jest.fn(async () => ({ source })),
        } as unknown as SourcesClient,
        // No owned rules, so the rule toggle takes no lease and every lease is the revision's.
        kiClient: makeKiClient([], []),
        onboardingClient: {
          ...onboardingWithRuns([]),
          getLatestExecution: jest.fn().mockResolvedValue(undefined),
        },
        sourceKnowledgeState,
        scheduleSourceOnboarding: jest.fn(async () => true),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      });

      if (locks) {
        expect(sourceKnowledgeState.runExclusive).toHaveBeenCalled();
      } else {
        expect(sourceKnowledgeState.runExclusive).not.toHaveBeenCalled();
      }
    });
  });

  describe('toggling rules only for a source whose rules are out of line', () => {
    it.each<
      [
        string,
        {
          enabled: boolean;
          rulesOn: boolean;
          paused?: boolean;
          readFails?: boolean;
          toggledTo?: boolean;
        },
      ]
    >([
      ['an enabled source whose rules are off', { enabled: true, rulesOn: false, toggledTo: true }],
      ['a disabled source whose rules are on', { enabled: false, rulesOn: true, toggledTo: false }],
      [
        'any source that owns rules when the rule states cannot be read',
        { enabled: true, rulesOn: true, readFails: true, toggledTo: true },
      ],
      ['an enabled source whose rules are on', { enabled: true, rulesOn: true }],
      ['a disabled source whose rules are off', { enabled: false, rulesOn: false }],
      [
        'an enabled source whose rules are off while maintenance is paused',
        { enabled: true, rulesOn: false, paused: true },
      ],
    ])('%s', async (_, { enabled, rulesOn, paused = false, readFails = false, toggledTo }) => {
      const revision = '2026-01-01T00:00:00.000Z';
      const stored = { revision, onboardingScheduled: true, lease: null };
      const source = makeSource({ id: 'source', enabled, esql_updated_at: revision });
      const kiClient = makeKiClient([], ['source']);
      kiClient.findSourceIdsWithRulesInState.mockImplementation(
        async (sourceIds: string[], state: boolean) => {
          if (readFails) {
            throw new Error('rules unavailable');
          }
          return state === rulesOn ? sourceIds : [];
        }
      );
      const sourceKnowledgeState: SourceKnowledgeStateClient = {
        runExclusive: jest.fn(async ({ run }) => run(stored, jest.fn())),
        getStates: jest.fn().mockResolvedValue(new Map([['source', stored]])),
        write: jest.fn(),
        retire: jest.fn(),
        listSourceIds: jest.fn().mockResolvedValue([]),
      };

      await reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([source]),
        kiClient,
        onboardingClient: onboardingWithRuns([]),
        sourceKnowledgeState,
        scheduleSourceOnboarding: jest.fn(async () => true),
        maintenanceService: {
          getState: jest.fn().mockResolvedValue(paused ? 'paused' : 'enabled'),
        },
        request,
        logger,
      });

      // The revision is unchanged and onboarding scheduled, so the only lease is the rule toggle's.
      if (toggledTo === undefined) {
        expect(kiClient.setSourceRulesEnabled).not.toHaveBeenCalled();
        expect(sourceKnowledgeState.runExclusive).not.toHaveBeenCalled();
      } else {
        expect(kiClient.setSourceRulesEnabled).toHaveBeenCalledWith('source', toggledTo);
        expect(sourceKnowledgeState.runExclusive).toHaveBeenCalledTimes(1);
      }
    });
  });

  it('leaves a disabled source alone when it has no running execution and no rules', async () => {
    const kiClient = makeKiClient([], []);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'disabled-source', enabled: false })]),
      kiClient,
      onboardingClient: onboardingWithRuns([]),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(cancelBySource).not.toHaveBeenCalled();
    expect(kiClient.setSourceRulesEnabled).not.toHaveBeenCalled();
  });

  it('retires knowledge for an id that is no longer in the catalog', async () => {
    const kiClient = makeKiClient(['gone-source', 'enabled-source']);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'enabled-source' })]),
      kiClient,
      onboardingClient: onboardingWithRuns([]),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-source');
    expect(kiClient.deleteAllQueries).toHaveBeenCalledWith('gone-source');
    expect(kiClient.deleteIndicators).toHaveBeenCalledWith('gone-source');
    expect(kiClient.deleteOwnedRules).not.toHaveBeenCalledWith('enabled-source');
  });

  it('retires the state object of a deleted source that has no indicators or rules left', async () => {
    const retire = jest.fn(async ({ run }: { run: () => Promise<void> }) => run());
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(),
      write: jest.fn(),
      retire,
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn().mockResolvedValue(['live-source', 'gone-source']),
    };

    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'live-source' })]),
      kiClient: makeKiClient([]),
      sourceKnowledgeState,
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(retire).toHaveBeenCalledTimes(1);
    expect(retire).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'gone-source' }));
  });

  it('skips a deleted source whose lease is held and still retires the others', async () => {
    const retire = jest.fn(
      async ({ sourceId, run }: { sourceId: string; run: () => Promise<void> }) => {
        if (sourceId === 'busy-gone') {
          throw new StatusError('A write is in progress', 409);
        }
        return run();
      }
    );
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(),
      write: jest.fn(),
      retire,
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn().mockResolvedValue(['busy-gone', 'idle-gone']),
    };
    const kiClient = makeKiClient([]);

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        sourceKnowledgeState,
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).resolves.toEqual(expect.objectContaining({ reconcileIds: [] }));

    expect(kiClient.deleteIndicators).toHaveBeenCalledWith('idle-gone');
    expect(kiClient.deleteIndicators).not.toHaveBeenCalledWith('busy-gone');
  });

  it('does not retire a source created after its state object was listed', async () => {
    const retire = jest.fn(async ({ run }: { run: () => Promise<void> }) => run());
    const catalog: NightshiftSource[] = [];
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(),
      write: jest.fn(),
      retire,
      // The source and its state object appear while the sweep is listing state objects.
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn(async () => {
        catalog.push(makeSource({ id: 'new-source' }));
        return ['new-source'];
      }),
    };

    const sourcesClient = makeSourcesClient([]);
    jest.mocked(sourcesClient.list).mockImplementation(async () => ({
      sources: [...catalog],
      total: catalog.length,
      page: 1,
      per_page: 100,
    }));

    await reconcileSourceCatalog({
      sourcesClient,
      kiClient: makeKiClient([]),
      sourceKnowledgeState,
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(retire).not.toHaveBeenCalled();
  });

  it('marks the detections of an id that is no longer in the catalog as processed', async () => {
    const markSourceDetectionsProcessed = jest.fn().mockResolvedValue(0);

    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'enabled-source' })]),
      kiClient: makeKiClient(['gone-source', 'enabled-source']),
      onboardingClient: onboardingWithRuns([]),
      getDetectionClient: jest.fn().mockResolvedValue({ markSourceDetectionsProcessed }),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(markSourceDetectionsProcessed).toHaveBeenCalledTimes(1);
    expect(markSourceDetectionsProcessed).toHaveBeenCalledWith({
      sourceId: 'gone-source',
      processedBy: 'source-deleted',
    });
  });

  it('keeps the rules and indicators of a deleted source when its detections fail to retire', async () => {
    const kiClient = makeKiClient(['gone-source']);
    const markSourceDetectionsProcessed = jest.fn().mockRejectedValue(new Error('write failed'));

    await expect(
      reconcileSourceCatalog({
        sourcesClient: makeSourcesClient([]),
        kiClient,
        onboardingClient: onboardingWithRuns([]),
        getDetectionClient: jest.fn().mockResolvedValue({ markSourceDetectionsProcessed }),
        maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
        request,
        logger,
      })
    ).rejects.toThrow('write failed');

    expect(kiClient.deleteOwnedRules).not.toHaveBeenCalled();
    expect(kiClient.deleteIndicators).not.toHaveBeenCalled();
  });

  it('cancels a running execution whose slug has no catalog row', async () => {
    const kiClient = makeKiClient([]);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'enabled-source' })]),
      kiClient,
      onboardingClient: onboardingWithRuns(['gone-source-slug', 'enabled-source-slug']),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(cancelBySource).toHaveBeenCalledTimes(1);
    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'gone-source',
      sourceSlug: 'gone-source-slug',
      request,
    });
    expect(kiClient.deleteOwnedRules).not.toHaveBeenCalled();
  });

  it('cancels the run of a deleted source before retiring its knowledge', async () => {
    const kiClient = makeKiClient(['gone-source']);
    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([]),
      kiClient,
      onboardingClient: onboardingWithRuns(['gone-source-slug']),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request,
      logger,
    });

    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'gone-source',
      sourceSlug: 'gone-source-slug',
      request,
    });
    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('gone-source');
    expect(cancelBySource.mock.invocationCallOrder[0]).toBeLessThan(
      kiClient.deleteOwnedRules.mock.invocationCallOrder[0]
    );
  });

  it('cancels a run for a deleted source in a space other than default', async () => {
    const otherRequest = { spaceId: 'other' } as KibanaRequest;

    await reconcileSourceCatalog({
      sourcesClient: makeSourcesClient([makeSource({ id: 'enabled-source' })]),
      kiClient: makeKiClient([]),
      onboardingClient: onboardingWithRuns(['gone-source-slug']),
      maintenanceService: { getState: jest.fn().mockResolvedValue('enabled') },
      request: otherRequest,
      logger,
    });

    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'gone-source',
      sourceSlug: 'gone-source-slug',
      request: otherRequest,
    });
  });
});

describe('resetSourceKnowledge', () => {
  it('cancels the onboarding run by slug and id before dropping rules, queries and indicators', async () => {
    const kiClient = makeKiClient();
    const cancelBySource = jest.fn().mockResolvedValue(null);

    await resetSourceKnowledge({
      source: { id: 'source-1', slug: 'nginx-errors' },
      kiClient,
      onboardingClient: { cancelBySource },
      request,
    });

    expect(cancelBySource).toHaveBeenCalledWith({
      sourceId: 'source-1',
      sourceSlug: 'nginx-errors',
      request,
    });
    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('source-1');
    expect(kiClient.deleteAllQueries).toHaveBeenCalledWith('source-1');
    expect(kiClient.deleteIndicators).toHaveBeenCalledWith('source-1');
    expect(cancelBySource.mock.invocationCallOrder[0]).toBeLessThan(
      kiClient.deleteOwnedRules.mock.invocationCallOrder[0]
    );
  });

  it('still drops the knowledge when workflows are unavailable', async () => {
    const kiClient = makeKiClient();

    await resetSourceKnowledge({
      source: { id: 'source-1', slug: 'nginx-errors' },
      kiClient,
      request,
    });

    expect(kiClient.deleteIndicators).toHaveBeenCalledWith('source-1');
  });

  it('keeps knowledge available for retry when rule cleanup fails', async () => {
    const kiClient = makeKiClient();
    kiClient.deleteOwnedRules.mockRejectedValue(new Error('Rule cleanup failed'));

    await expect(
      resetSourceKnowledge({ source: { id: 'source-1', slug: 'nginx-errors' }, kiClient, request })
    ).rejects.toThrow('Rule cleanup failed');

    expect(kiClient.deleteAllQueries).not.toHaveBeenCalled();
    expect(kiClient.deleteIndicators).not.toHaveBeenCalled();
  });

  it('drops the knowledge even when cancelling the run fails, then reports the failure', async () => {
    const kiClient = makeKiClient();
    const cancelBySource = jest.fn().mockRejectedValue(new Error('no workflows privilege'));

    await expect(
      resetSourceKnowledge({
        source: { id: 'source-1', slug: 'nginx-errors' },
        kiClient,
        onboardingClient: { cancelBySource },
        request,
      })
    ).rejects.toThrow('no workflows privilege');

    expect(kiClient.deleteOwnedRules).toHaveBeenCalledWith('source-1');
    expect(kiClient.deleteIndicators).toHaveBeenCalledWith('source-1');
  });
});

describe('createSourceChangeListener', () => {
  const source = makeSource({ id: 'source' });
  const setup = () => {
    const enqueueReconciliation = jest.fn(async () => {});
    const ensurePeriodicReconciliation = jest.fn(async () => {});
    const syncContinuousOnboarding = jest.fn(async () => {});
    const syncScheduledDiscovery = jest.fn(async () => {});
    const listener = createSourceChangeListener({
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    });
    return {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    };
  };

  it.each<SourceChangeEvent>([
    { type: 'created', source, request },
    { type: 'deleted', source, request },
    { type: 'updated', source: { ...source, enabled: false }, previous: source, request },
    {
      type: 'updated',
      source: { ...source, esql_updated_at: 'new revision' },
      previous: source,
      request,
    },
  ])('queues a $type change in its request space', async (event) => {
    const {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    } = setup();
    await listener(event);
    expect(enqueueReconciliation).toHaveBeenCalledWith({
      sourceId: source.id,
      sourceSlug: source.slug,
      request,
    });
    expect(ensurePeriodicReconciliation).toHaveBeenCalledWith(request);
    expect(syncContinuousOnboarding).toHaveBeenCalledWith(event);
    expect(syncScheduledDiscovery).toHaveBeenCalledWith(event);
  });

  // Each branch installs or enables a workflow in the event's space, and Nightshift only runs in
  // the default one — including for a write made through `getSourcesClient()` rather than a route.
  it('ignores a change made outside the default space', async () => {
    const {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    } = setup();
    const otherRequest = { spaceId: 'marketing' } as KibanaRequest;

    await listener({ type: 'created', source, request: otherRequest });

    expect(enqueueReconciliation).not.toHaveBeenCalled();
    expect(ensurePeriodicReconciliation).not.toHaveBeenCalled();
    expect(syncContinuousOnboarding).not.toHaveBeenCalled();
    expect(syncScheduledDiscovery).not.toHaveBeenCalled();
  });

  // A space set up while the multi-space flag was on must still be taken down once it is off.
  it.each<SourceChangeEvent>([
    { type: 'deleted', source, request: { spaceId: 'marketing' } as KibanaRequest },
    {
      type: 'updated',
      source: { ...source, enabled: false },
      previous: source,
      request: { spaceId: 'marketing' } as KibanaRequest,
    },
  ])('tears down a $type change outside the default space', async (event) => {
    const {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    } = setup();

    await listener(event);

    expect(enqueueReconciliation).toHaveBeenCalledWith({
      sourceId: source.id,
      sourceSlug: source.slug,
      request: event.request,
    });
    expect(syncContinuousOnboarding).toHaveBeenCalledWith(event);
    expect(syncScheduledDiscovery).toHaveBeenCalledWith(event);
    // Periodic repair enables a workflow, which a space Nightshift does not run in must not get.
    expect(ensurePeriodicReconciliation).not.toHaveBeenCalled();
  });

  it('ignores an enabling update made outside the default space', async () => {
    const { listener, enqueueReconciliation } = setup();
    const otherRequest = { spaceId: 'marketing' } as KibanaRequest;

    await listener({
      type: 'updated',
      source: { ...source, esql_updated_at: 'new revision' },
      previous: source,
      request: otherRequest,
    });

    expect(enqueueReconciliation).not.toHaveBeenCalled();
  });

  it('retains queued cleanup when periodic recovery setup fails', async () => {
    const { listener, enqueueReconciliation, ensurePeriodicReconciliation } = setup();
    ensurePeriodicReconciliation.mockRejectedValue(new Error('workflow installation unavailable'));
    await expect(listener({ type: 'created', source, request })).rejects.toThrow(
      'workflow installation unavailable'
    );
    expect(enqueueReconciliation).toHaveBeenCalledTimes(1);
  });

  it('enables periodic recovery when enqueueing the immediate job fails', async () => {
    const { listener, enqueueReconciliation, ensurePeriodicReconciliation } = setup();
    enqueueReconciliation.mockRejectedValue(new Error('queue unavailable'));
    await expect(listener({ type: 'created', source, request })).rejects.toThrow(
      'queue unavailable'
    );
    expect(ensurePeriodicReconciliation).toHaveBeenCalledWith(request);
  });

  it('keeps reconciliation tasks when continuous onboarding sync fails', async () => {
    const {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    } = setup();
    syncContinuousOnboarding.mockRejectedValue(new Error('settings unavailable'));

    await expect(listener({ type: 'created', source, request })).rejects.toThrow(
      'settings unavailable'
    );

    expect(enqueueReconciliation).toHaveBeenCalledTimes(1);
    expect(ensurePeriodicReconciliation).toHaveBeenCalledWith(request);
    expect(syncScheduledDiscovery).toHaveBeenCalledWith({ type: 'created', source, request });
  });

  it('keeps reconciliation tasks when scheduled discovery sync fails', async () => {
    const {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    } = setup();
    syncScheduledDiscovery.mockRejectedValue(new Error('settings unavailable'));

    await expect(listener({ type: 'created', source, request })).rejects.toThrow(
      'settings unavailable'
    );

    expect(enqueueReconciliation).toHaveBeenCalledTimes(1);
    expect(ensurePeriodicReconciliation).toHaveBeenCalledWith(request);
    expect(syncContinuousOnboarding).toHaveBeenCalledWith({ type: 'created', source, request });
  });

  it('ignores title changes that preserve the query and enabled flag', async () => {
    const {
      listener,
      enqueueReconciliation,
      ensurePeriodicReconciliation,
      syncContinuousOnboarding,
      syncScheduledDiscovery,
    } = setup();
    await listener({
      type: 'updated',
      source: { ...source, title: 'Renamed' },
      previous: source,
      request,
    });
    expect(enqueueReconciliation).not.toHaveBeenCalled();
    expect(ensurePeriodicReconciliation).not.toHaveBeenCalled();
    expect(syncContinuousOnboarding).not.toHaveBeenCalled();
    expect(syncScheduledDiscovery).not.toHaveBeenCalled();
  });
});

describe('durable source revision reconciliation', () => {
  const setup = () => {
    const source = makeSource({ id: 'source', esql_updated_at: 'revision-2' });
    const state: Parameters<Parameters<SourceKnowledgeStateClient['runExclusive']>[0]['run']>[0] = {
      revision: 'revision-1',
      onboardingScheduled: true,
      lease: null,
    };
    const checkpoint = jest.fn(async (patch: Partial<typeof state>) => {
      Object.assign(state, patch);
    });
    const sourceKnowledgeState: SourceKnowledgeStateClient = {
      runExclusive: jest.fn(async ({ run }) => run({ ...state }, checkpoint)),
      write: jest.fn(),
      retire: jest.fn(),
      getStates: jest.fn().mockResolvedValue(new Map()),
      listSourceIds: jest.fn(),
    };
    const scheduleSourceOnboarding = jest.fn(async () => true);
    const kiClient = makeKiClient();
    const onboardingClient = {
      cancelBySource: jest.fn(async () => null),
      getNonTerminalExecutions: jest.fn().mockResolvedValue([]),
      getLatestExecution: jest.fn().mockResolvedValue(undefined),
      isFullOnboardingRun: jest.fn().mockResolvedValue(true),
    };
    const sourcesClient = { get: jest.fn(async () => ({ source })) } as unknown as SourcesClient;
    const reconcile = async () => {
      const scheduleOnboarding = await reconcileSourceRevision({
        source,
        sourcesClient,
        kiClient,
        onboardingClient,
        sourceKnowledgeState,
        scheduleSourceOnboarding,
        request,
      });
      await scheduleOnboarding?.();
    };
    return {
      reconcile,
      source,
      state,
      checkpoint,
      scheduleSourceOnboarding,
      kiClient,
      onboardingClient,
    };
  };

  it('starts onboarding for a new source without deleting knowledge', async () => {
    const { reconcile, state, scheduleSourceOnboarding, kiClient, source } = setup();
    state.revision = undefined;
    state.onboardingScheduled = false;
    await reconcile();
    expect(scheduleSourceOnboarding).toHaveBeenCalledWith(source);
    expect(kiClient.deleteIndicators).not.toHaveBeenCalled();
    expect(state.revision).toBe('revision-2');
  });

  it('clears an old reservation when the revision changes and schedules the new revision', async () => {
    const { reconcile, state, checkpoint, scheduleSourceOnboarding } = setup();
    state.onboardingReservedAt = Date.now();

    await reconcile();

    expect(checkpoint).toHaveBeenCalledWith({
      revision: 'revision-2',
      onboardingScheduled: false,
      onboardingReservedAt: null,
    });
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
  });

  it('retries failed cleanup before scheduling the replacement exactly once', async () => {
    const { reconcile, state, kiClient, scheduleSourceOnboarding } = setup();
    kiClient.deleteIndicators.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(reconcile()).rejects.toThrow('storage unavailable');
    expect(state.revision).toBe('revision-1');
    expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    await reconcile();
    await reconcile();
    expect(kiClient.deleteIndicators).toHaveBeenCalledTimes(2);
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
    expect(state).toMatchObject({
      revision: 'revision-2',
      onboardingScheduled: false,
      lease: null,
    });
    expect(state.onboardingReservedAt).toEqual(expect.any(Number));
  });

  it('waits for cancellation to complete before queuing the replacement', async () => {
    const { reconcile, state, onboardingClient, scheduleSourceOnboarding, kiClient } = setup();
    onboardingClient.getNonTerminalExecutions.mockResolvedValueOnce([
      runningExecution('source-slug'),
    ]);
    await expect(reconcile()).rejects.toThrow('previous onboarding');
    expect(state.onboardingScheduled).toBe(false);
    expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    await reconcile();
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
    expect(kiClient.deleteIndicators).toHaveBeenCalledTimes(1);
  });

  it('retries a failed enqueue without deleting the cleaned revision again', async () => {
    const { reconcile, state, scheduleSourceOnboarding, kiClient } = setup();
    scheduleSourceOnboarding.mockRejectedValueOnce(new Error('queue unavailable'));
    await expect(reconcile()).rejects.toThrow('queue unavailable');
    expect(state.onboardingScheduled).toBe(false);
    await reconcile();
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(2);
    expect(kiClient.deleteIndicators).toHaveBeenCalledTimes(1);
  });

  it('leaves onboarding pending when continuous onboarding is off', async () => {
    const { reconcile, state, checkpoint, scheduleSourceOnboarding } = setup();
    scheduleSourceOnboarding.mockResolvedValue(false);
    await reconcile();
    expect(state.onboardingScheduled).toBe(false);
    expect(state.onboardingReservedAt).toBeNull();
    expect(checkpoint).toHaveBeenCalledWith({ onboardingReservedAt: null });
  });

  it('starts no run for a source created disabled, and exactly one when it is first enabled', async () => {
    const { reconcile, source, state, scheduleSourceOnboarding } = setup();
    state.revision = undefined;
    state.onboardingScheduled = false;
    source.enabled = false;

    await reconcile();
    expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    expect(state).toMatchObject({ revision: 'revision-2', onboardingScheduled: false });

    source.enabled = true;
    await reconcile();
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
    expect(state.onboardingReservedAt).toEqual(expect.any(Number));

    await reconcile();
    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
  });

  it('does not schedule a fresh reservation', async () => {
    const { reconcile, state, scheduleSourceOnboarding, onboardingClient } = setup();
    state.revision = 'revision-2';
    state.onboardingScheduled = false;
    state.onboardingReservedAt = Date.now();

    await reconcile();

    expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    expect(onboardingClient.getLatestExecution).not.toHaveBeenCalled();
  });

  it('does not schedule a stale reservation with a later execution', async () => {
    const { reconcile, state, scheduleSourceOnboarding, onboardingClient } = setup();
    state.revision = 'revision-2';
    state.onboardingScheduled = false;
    state.onboardingReservedAt = Date.now() - 6 * 60_000;
    onboardingClient.getLatestExecution.mockResolvedValue({
      ...runningExecution('source-slug'),
      startedAt: new Date().toISOString(),
    });

    await reconcile();

    expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    expect(onboardingClient.getLatestExecution).toHaveBeenCalledTimes(1);
    expect(onboardingClient.getLatestExecution).toHaveBeenCalledWith({
      sourceId: 'source',
      sourceSlug: 'source-slug',
      request,
    });
  });

  it('reschedules a stale reservation without a later execution', async () => {
    const { reconcile, state, scheduleSourceOnboarding, onboardingClient } = setup();
    const staleReservation = Date.now() - 6 * 60_000;
    state.revision = 'revision-2';
    state.onboardingScheduled = false;
    state.onboardingReservedAt = staleReservation;

    await reconcile();

    expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
    expect(state.onboardingReservedAt).toBeGreaterThan(staleReservation);
    expect(onboardingClient.getLatestExecution).toHaveBeenCalledTimes(1);
  });

  describe('a new source that continuous onboarding already started', () => {
    const REVISION = '2026-11-17T12:32:29.000Z';
    const setupNewSource = () => {
      const harness = setup();
      harness.source.esql_updated_at = REVISION;
      harness.state.revision = REVISION;
      harness.state.onboardingScheduled = false;
      return harness;
    };

    it('neither waits nor schedules while that run is going, and records nothing yet', async () => {
      const { reconcile, state, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
      const run = { ...runningExecution('source-slug'), startedAt: '2026-11-17T12:32:30.000Z' };
      onboardingClient.getLatestExecution.mockResolvedValue(run);
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([run]);

      await expect(reconcile()).resolves.toBeUndefined();

      expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
      expect(state.onboardingReservedAt).toBeUndefined();
    });

    it('schedules on a later reconcile when the run it let go ended cancelled', async () => {
      const { reconcile, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
      const run = { ...runningExecution('source-slug'), startedAt: '2026-11-17T12:32:30.000Z' };
      onboardingClient.getLatestExecution.mockResolvedValue(run);
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([run]);
      await reconcile();

      onboardingClient.getLatestExecution.mockResolvedValue({
        ...run,
        status: ExecutionStatus.CANCELLED,
      });
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([]);
      await reconcile();

      expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
    });

    it('does not schedule a second run once that run completed, and records it as the reservation', async () => {
      const { reconcile, state, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
      onboardingClient.getLatestExecution.mockResolvedValue({
        status: ExecutionStatus.COMPLETED,
        startedAt: '2026-11-17T12:32:30.000Z',
      });

      await reconcile();

      expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
      expect(state.onboardingReservedAt).toBe(Date.parse('2026-11-17T12:32:30.000Z'));
    });

    it('waits for a going run that only does one step, then schedules the full onboarding', async () => {
      const { reconcile, state, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
      const partialRun = {
        ...runningExecution('source-slug'),
        startedAt: '2026-11-17T12:32:30.000Z',
      };
      onboardingClient.isFullOnboardingRun.mockResolvedValue(false);
      onboardingClient.getLatestExecution.mockResolvedValue(partialRun);
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([partialRun]);

      await expect(reconcile()).rejects.toThrow('previous onboarding');

      onboardingClient.getLatestExecution.mockResolvedValue({
        ...partialRun,
        status: ExecutionStatus.COMPLETED,
      });
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([]);
      await reconcile();

      expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
      expect(state.onboardingReservedAt).not.toBe(Date.parse(partialRun.startedAt));
    });

    it('waits for a run it just cancelled instead of taking it for a run of the new query', async () => {
      const { reconcile, state, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
      state.revision = '2026-11-17T12:00:00.000Z';
      const cancelledRun = {
        ...runningExecution('source-slug'),
        startedAt: '2026-11-17T12:32:30.000Z',
      };
      onboardingClient.getLatestExecution.mockResolvedValue(cancelledRun);
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([cancelledRun]);

      await expect(reconcile()).rejects.toThrow('previous onboarding');

      expect(onboardingClient.cancelBySource).toHaveBeenCalledTimes(1);
      expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    });

    it.each([ExecutionStatus.CANCELLED, ExecutionStatus.FAILED])(
      'schedules the source when the run of this revision ended %s',
      async (status) => {
        const { reconcile, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
        onboardingClient.getLatestExecution.mockResolvedValue({
          status,
          startedAt: '2026-11-17T12:32:30.000Z',
        });

        await reconcile();

        expect(scheduleSourceOnboarding).toHaveBeenCalledTimes(1);
      }
    );

    it('still waits for a run of an older query to stop', async () => {
      const { reconcile, onboardingClient, scheduleSourceOnboarding } = setupNewSource();
      const olderRun = {
        ...runningExecution('source-slug'),
        startedAt: '2026-11-17T12:00:00.000Z',
      };
      onboardingClient.getLatestExecution.mockResolvedValue(olderRun);
      onboardingClient.getNonTerminalExecutions.mockResolvedValue([olderRun]);

      await expect(reconcile()).rejects.toThrow('previous onboarding');

      expect(scheduleSourceOnboarding).not.toHaveBeenCalled();
    });
  });
});
