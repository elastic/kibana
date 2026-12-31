/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Container } from 'inversify';
import { of } from 'rxjs';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { Logger, OnSetup, OnStart, PluginSetup, PluginStart } from '@kbn/core-di';
import { CoreSetup, CoreStart, PluginInitializer, Request } from '@kbn/core-di-server';
import type { AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { DetectionSignal } from '../../common/detection_signal';
import {
  NIGHTSHIFT_DETECTION_TIERED_FEATURES,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID,
} from '../../common/constants';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../common/detection_case';
import { DETECTION_SAMPLE_LOGS_TOOL_ID } from '../tools/detection_sample_logs/tool';
import { DETECTION_SUMMARIZE_LOGS_TOOL_ID } from '../tools/detection_summarize_logs/tool';
import { LOOKUP_SERVICE_TOPOLOGY_TOOL_ID } from '../tools/lookup_service_topology/tool';
import { module } from '..';
import { DetectionCaseBuilder } from '../lib/triager_case/detection_case_builder';
import { DetectionCaseBuilderRef } from '../lib/triager_case/detection_case_builder_ref';
import { AvailabilityService } from '../lib/availability/availability_service';
import { DependencyMapCache } from '../lib/dependency_map/dependency_map_cache';
import { DependencyMap } from '../lib/dependency_map/tokens';
import { AccountScope } from '../lib/engine/account_scope';
import { DetectionEngineSystemClient } from '../lib/engine/tokens';
import { SpaceRunLock } from '../lib/engine/space_run_lock';
import { ScopedTickRunner } from '../lib/engine/scoped_tick_runner';
import { ScopedReconcileRunner } from '../lib/reconcile/scoped_reconcile_runner';
import { SpaceReconcileLock } from '../lib/reconcile/space_reconcile_lock';
import { getStrategyTag, MANAGED_RULE_TAG } from '../lib/rules/rule_identity';
import { MaxRunsPerMinute } from '../lib/rules/tokens';
import { EngineHealthService } from '../lib/health/engine_health_service';
import { DetectionAccountService } from '../lib/service_account/detection_account';
import { DetectionSetupService } from '../lib/service_account/setup_service';
import { SpaceSetupLock } from '../lib/service_account/space_setup_lock';
import { NightshiftSpaceGate } from '../lib/spaces/nightshift_space_gate';
import { WorkflowInstaller } from '../lib/workflows/workflow_installer';
import { DetectionSignalStore } from '../lib/signals/signal_store';
import { EventStore } from '../lib/events/event_store';
import { DetectionStateClient, detectionStateSavedObjectType } from '../lib/state';
import { DetectionStrategy } from '../lib/strategies/detection_strategy';
import { StrategyCatalog } from '../lib/strategies/strategy_catalog';
import { InMemorySavedObjectsRepository } from '../test_utils/in_memory_saved_objects_repository';
import { DETECTION_ENGINE_WORKLOAD_TYPE } from '../lib/service_account/workload';

function createContainer({ withAgentBuilder = true }: { withAgentBuilder?: boolean } = {}) {
  const agentBuilderSetup = {
    agents: { registerType: jest.fn() },
    attachments: { registerType: jest.fn() },
    tools: { register: jest.fn() },
  };
  const agentBuilderStart = { agents: { ensure: jest.fn().mockResolvedValue(undefined) } };
  const core = coreMock.createStart();
  core.featureFlags.getBooleanValue$.mockReturnValue(of(true));
  const coreSetup = coreMock.createSetup();

  // No cloud plugin is bound: the availability service must still resolve (classic deployment).
  const container = new Container({ defaultScope: 'Singleton' });
  container.bind(CoreSetup('pricing')).toConstantValue(coreSetup.pricing);
  container.bind(CoreSetup('savedObjects')).toConstantValue(coreSetup.savedObjects);
  container.bind(CoreStart('savedObjects')).toConstantValue(core.savedObjects);
  container.bind(CoreStart('uiSettings')).toConstantValue(core.uiSettings);
  container.bind(CoreStart('elasticsearch')).toConstantValue(core.elasticsearch);
  container.bind(CoreStart('dataStreams')).toConstantValue(core.dataStreams);
  container.bind(CoreSetup('dataStreams')).toConstantValue(coreSetup.dataStreams);
  container.bind(CoreStart('featureFlags')).toConstantValue(core.featureFlags);
  container.bind(Logger).toConstantValue(loggingSystemMock.createLogger());
  container.bind(CoreStart('pricing')).toConstantValue(core.pricing);
  container.bind(CoreStart('security')).toConstantValue(core.security);
  container.bind(CoreSetup('security')).toConstantValue(coreSetup.security);
  const initializerContext = coreMock.createPluginInitializerContext({
    enabled: true,
    rules: { maxRunsPerMinute: 123 },
  });
  container.bind(PluginInitializer('env')).toConstantValue(initializerContext.env);
  container.bind(PluginInitializer('config')).toConstantValue(initializerContext.config);
  container.bind(Request).toConstantValue(httpServerMock.createKibanaRequest());
  const createSignalEvent = jest.fn().mockResolvedValue({ group_hash: 'hash' });
  const alerting = {
    getAlertEventsClientWithRequest: jest.fn().mockResolvedValue({ createSignalEvent }),
    getRulesClientWithRequestInSpace: jest
      .fn()
      .mockResolvedValue({ findRules: async () => ({ items: [], total: 0 }) }),
  } as unknown as AlertingServerStart;
  const spaces = {
    spacesService: { getSpaceId: jest.fn().mockReturnValue('default') },
  } as unknown as SpacesPluginStart;
  container.bind(PluginStart('alertingVTwo')).toConstantValue(alerting);
  container.bind(PluginStart('spaces')).toConstantValue(spaces);
  container.bind(PluginStart('licensing')).toConstantValue(licensingMock.createStart());
  container.bind(PluginStart('inference')).toConstantValue({});
  // What the plugin reads from other plugins and from Core's DI.
  core.injection.fork.mockImplementation(() => new Container({ parent: container }));
  container.bind(CoreStart('injection')).toConstantValue(core.injection);
  container.bind(PluginStart('nightshiftSources')).toConstantValue({
    getSourcesClient: async () => ({ list: async () => ({ sources: [], total: 0 }) }),
  });
  container.bind(PluginStart('significantEvents')).toConstantValue({
    getKnowledgeIndicatorReader: () => ({
      listQueries: async () => [],
      listFeatures: async () => [],
    }),
    getTopologySnapshotReader: () => ({
      get: async () => ({
        built_at: '2026-01-01T00:00:00.000Z',
        source_ids: [],
        nodes: [],
        edges: [],
        node_count: 0,
        edge_count: 0,
        truncated: false,
      }),
    }),
  });
  container.bind(PluginStart('workflowsExtensions')).toConstantValue({});
  container.bind(PluginSetup('workflowsExtensions')).toConstantValue({
    registerManagedWorkflowOwner: jest.fn(),
  });
  container.bind(PluginSetup('nightshiftSources')).toConstantValue({ onSourceChange: jest.fn() });
  container.bind(PluginSetup('workflowsManagement')).toConstantValue({});
  if (withAgentBuilder) {
    container.bind(PluginSetup('agentBuilder')).toConstantValue(agentBuilderSetup);
    container.bind(PluginStart('agentBuilder')).toConstantValue(agentBuilderStart);
  }
  container.load(module);

  return { container, core, coreSetup, alerting, agentBuilderSetup, agentBuilderStart };
}

const SIGNAL = {
  space_id: 'default',
  group_hash: 'hash',
  source: 'elastic.nightshift_detection_engine',
  status: 'breached',
  scheduled_timestamp: '2026-11-13T10:00:00.000Z',
  data: { strategy: 'error_rate', fingerprint: 'checkout' },
} as unknown as DetectionSignal;

describe('module', () => {
  // A new binding in the module goes in this test, so a missing dependency fails here and not
  // at Kibana start.
  it('resolves every token the module binds and registers the pricing feature', () => {
    const { container, core, coreSetup } = createContainer();

    // The rule budget comes from the plugin config, not from a constant in the binding.
    expect(container.get(MaxRunsPerMinute)).toBe(123);
    container.get(AvailabilityService);
    expect(container.get(DependencyMapCache)).toBe(container.get(DependencyMapCache));
    container.get(StrategyCatalog);
    container.get(DetectionSignalStore);
    container.get(EventStore);
    container.get(DetectionStateClient);
    container.get(DetectionAccountService);
    container.get(DetectionSetupService);
    container.get(WorkflowInstaller);
    container.get(ScopedTickRunner);
    container.get(SpaceRunLock);
    container.get(SpaceSetupLock);
    container.get(ScopedReconcileRunner);
    container.get(SpaceReconcileLock);
    container.get(EngineHealthService);
    container.get(NightshiftSpaceGate);
    container.get(DetectionCaseBuilder);
    container.get(DetectionCaseBuilderRef);
    container.getAll(OnStart);
    container.getAll(OnSetup).forEach((onSetup) => onSetup(container));

    expect(coreSetup.pricing.registerProductFeatures).toHaveBeenCalledWith(
      NIGHTSHIFT_DETECTION_TIERED_FEATURES
    );
    expect(coreSetup.savedObjects.registerType).toHaveBeenCalledWith(detectionStateSavedObjectType);
    // Without the registration, every `bindWorkload` of the engine is refused at runtime.
    expect(coreSetup.security.serviceAccounts.registerWorkloadType).toHaveBeenCalledWith(
      expect.objectContaining({ type: DETECTION_ENGINE_WORKLOAD_TYPE })
    );
    // Engine indices are written as kibana_system, never as the requesting user.
    expect(container.get(DetectionEngineSystemClient)).toBe(
      core.elasticsearch.client.asInternalUser
    );
  });

  it('registers the triager type, its case attachment and its tools at setup and installs the agent at start', async () => {
    const { container, agentBuilderSetup, agentBuilderStart } = createContainer();

    container.getAll(OnSetup).forEach((onSetup) => onSetup(container));
    // Before start the ref holds no builder, so a case asked for then is refused (503).
    expect(() => container.get(DetectionCaseBuilderRef).get()).toThrow();
    container.getAll(OnStart).forEach((onStart) => onStart(container));
    // `OnStart` does not await the install, which first asks the space gate.
    await new Promise((resolve) => setImmediate(resolve));

    expect(agentBuilderSetup.agents.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ id: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_TYPE_ID })
    );
    expect(agentBuilderSetup.attachments.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ id: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE })
    );
    expect(agentBuilderSetup.tools.register).toHaveBeenCalledTimes(3);
    expect(agentBuilderSetup.tools.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: DETECTION_SUMMARIZE_LOGS_TOOL_ID })
    );
    expect(agentBuilderSetup.tools.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: DETECTION_SAMPLE_LOGS_TOOL_ID })
    );
    expect(agentBuilderSetup.tools.register).toHaveBeenCalledWith(
      expect.objectContaining({ id: LOOKUP_SERVICE_TOPOLOGY_TOOL_ID })
    );
    expect(container.get(DetectionCaseBuilderRef).get()).toBe(container.get(DetectionCaseBuilder));
    expect(agentBuilderStart.agents.ensure).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'default',
        agent: expect.objectContaining({ id: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID }),
      })
    );
  });

  it('runs setup and start without Agent Builder, registering and installing nothing', () => {
    const { container, agentBuilderSetup, agentBuilderStart } = createContainer({
      withAgentBuilder: false,
    });

    container.getAll(OnSetup).forEach((onSetup) => onSetup(container));
    container.getAll(OnStart).forEach((onStart) => onStart(container));

    expect(agentBuilderSetup.agents.registerType).not.toHaveBeenCalled();
    expect(agentBuilderSetup.tools.register).not.toHaveBeenCalled();
    expect(agentBuilderStart.agents.ensure).not.toHaveBeenCalled();
    expect(() => container.get(DetectionCaseBuilderRef).get()).toThrow();
  });

  it('gates the triager tools on the engine requirements, resolved from the module container', async () => {
    const { container, agentBuilderSetup } = createContainer();
    container.getAll(OnSetup).forEach((onSetup) => onSetup(container));
    const getUnavailableReason = jest
      .spyOn(container.get(AvailabilityService), 'getUnavailableReason')
      .mockResolvedValue('license');
    const [{ availability }] = agentBuilderSetup.tools.register.mock.calls[0];

    expect(await availability?.handler({ spaceId: 'default' } as never)).toEqual({
      status: 'unavailable',
      reason: expect.stringContaining('license'),
    });
    expect(getUnavailableReason).toHaveBeenCalledTimes(1);
  });

  it('resolves the dependency map in a forked scope, over the cache the module shares', async () => {
    const { container, core } = createContainer();
    core.dataStreams.initializeClient.mockResolvedValue({ create: jest.fn() } as never);

    const edges = await container.get(AccountScope).run({
      accountRequest: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      runId: 'map-run',
      // No source is listed, so the map is unavailable, which reaches the cache and the lister.
      fn: (scope) => scope.get(DependencyMap).edgesOf({ service: 'web', sourceId: 'src-1' }),
    });

    expect(edges).toEqual({ edges: [], coverage: 'unavailable' });
    expect(container.get(DependencyMapCache).get('default', 'src-1')).toEqual(
      expect.objectContaining({ unlisted: true })
    );
  });

  // The runner is bound in a scope forked per tick, which no route test reaches, so this is where a
  // missing token between the runner and the module shows up.
  /** A container that runs ticks through the real scope, with the given lock and a stored-entries spy. */
  const createTickContainer = async (lock: Pick<SpaceRunLock, 'run'>) => {
    const { container, core } = createContainer();
    const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
    const search = jest.fn().mockResolvedValue({ hits: { hits: [] } });
    core.dataStreams.initializeClient.mockResolvedValue({ create, search } as never);
    jest.mocked(core.elasticsearch.client.asInternalUser.indices.refresh).mockResolvedValue({
      _shards: { total: 0, successful: 0, failed: 0 },
    });
    jest
      .spyOn(container.get(AvailabilityService), 'getUnavailableReason')
      .mockResolvedValue(undefined);
    await container.unbind(DetectionStateClient);
    container
      .bind(DetectionStateClient)
      .toConstantValue(
        new DetectionStateClient(new InMemorySavedObjectsRepository().asRepository())
      );
    // The real lock writes to Elasticsearch; these tests are about the scope, not the lock.
    await container.unbind(SpaceRunLock);
    container.bind(SpaceRunLock).toConstantValue(lock as unknown as SpaceRunLock);

    const onRunnerStart = jest.fn();
    const runTick = () =>
      container.get(ScopedTickRunner).run({
        accountRequest: httpServerMock.createKibanaRequest(),
        accountId: 'detection-account',
        spaceId: 'default',
        runId: 'tick-run',
        skipBacklog: false,
        abortSignal: new AbortController().signal,
        onRunnerStart,
      });

    return { runTick, create, onRunnerStart };
  };

  it('runs a tick through a forked scope', async () => {
    const { runTick, create, onRunnerStart } = await createTickContainer({
      run: async ({ callback }) => ({ ran: true, result: await callback() }),
    });

    const result = await runTick();

    // The route stores no summary of a failure after this call, since the runner stores its own. It
    // has to come before the runner's first write, or a runner failure would also count as refused.
    expect(onRunnerStart).toHaveBeenCalledTimes(1);
    expect(onRunnerStart.mock.invocationCallOrder[0]).toBeLessThan(
      create.mock.invocationCallOrder[0]
    );

    // Known failures is due on a first tick and finds nothing: no managed rule, no knowledge.
    expect(result).toMatchObject({
      status: 'completed',
      strategies: [expect.objectContaining({ id: 'known_failures', signals: 0, notes: [] })],
    });
    // A failed strategy also stores nothing and leaves no note; only `error` tells them apart.
    expect(result).not.toHaveProperty('strategies.0.error');
    // The tick's entries carry the run id it answers with, the one the activity log is queried by.
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        documents: [
          expect.objectContaining({ step: 'generate', run_id: result.run_id }),
          expect.objectContaining({ step: 'write', run_id: result.run_id }),
        ],
      })
    );
  });

  it('stores what a tick recorded when the tick throws', async () => {
    const { runTick, create } = await createTickContainer({
      run: async ({ callback }) => {
        await callback();
        throw new Error('the lock was lost');
      },
    });

    await expect(runTick()).rejects.toThrow('the lock was lost');

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        documents: [
          expect.objectContaining({ step: 'generate' }),
          expect.objectContaining({ step: 'write' }),
        ],
      })
    );
  });

  // Same reason as the tick: the reconciler and its rule reader are bound in the fork.
  it('reconciles rules through a forked scope and reports a strategy whose resources fail', async () => {
    const { container, core, alerting } = createContainer();
    const create = jest.fn().mockResolvedValue({ errors: false, items: [] });
    core.dataStreams.initializeClient.mockResolvedValue({ create } as never);
    // A rule of a strategy that is gone: nobody wants it, so it is deleted.
    jest.mocked(alerting.getRulesClientWithRequestInSpace).mockResolvedValue({
      findRules: async () => ({
        items: [
          {
            id: 'orphan',
            enabled: true,
            schedule: { every: '5m' },
            created_at: '2026-11-13T10:00:00.000Z',
            metadata: { name: 'Gone: orphan', tags: [MANAGED_RULE_TAG, getStrategyTag('gone')] },
          },
        ],
        total: 1,
      }),
      bulkDeleteRules: async () => ({ affected_count: 1, errors: [] }),
    } as never);
    // Reported, the reconciler keeps the strategy's rules; dropped, it would delete them all.
    container.bind(DetectionStrategy).toConstantValue({
      descriptor: {
        id: 'flaky',
        version: 1,
        name: 'Flaky',
        description: 'Cannot read its knowledge',
        cadence_minutes: 1,
        settle_minutes: 0,
        daily_new_event_cap: 1,
      },
      generator: {} as DetectionStrategy['generator'],
      resources: async () => {
        throw new Error('knowledge unreadable');
      },
    });
    await container.unbind(SpaceReconcileLock);
    const lock: Pick<SpaceReconcileLock, 'run'> = {
      run: async ({ callback }) => ({ ran: true, result: await callback() }),
    };
    container.bind(SpaceReconcileLock).toConstantValue(lock as unknown as SpaceReconcileLock);

    const result = await container.get(ScopedReconcileRunner).run({
      accountRequest: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      abortSignal: new AbortController().signal,
    });

    expect(result).toMatchObject({
      status: 'completed',
      created: 0,
      deleted: 1,
      failures: [],
      strategy_errors: [{ strategy: 'flaky', message: 'knowledge unreadable' }],
    });
    // The reconciliation's entries are flushed once it is done, under the run id it answers with.
    const runId = result.status === 'completed' ? result.run_id : undefined;
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        documents: [
          expect.objectContaining({ action: 'strategy_error', strategy: 'flaky', run_id: runId }),
          expect.objectContaining({ action: 'deleted', rule_id: 'orphan', run_id: runId }),
        ],
      })
    );
  });

  it('gives every tick scope the signal store of its own request', async () => {
    const { container, alerting, core } = createContainer();
    jest.mocked(core.elasticsearch.client.asInternalUser.search).mockResolvedValue({
      hits: { hits: [] },
    } as never);
    const requests = [httpServerMock.createKibanaRequest(), httpServerMock.createKibanaRequest()];

    // A tick forks the container and binds its request, as the scoped tick runner does.
    for (const request of requests) {
      const tick = new Container({ parent: container, defaultScope: 'Singleton' });
      tick.bind(Request).toConstantValue(request);
      await tick
        .get(DetectionSignalStore)
        .publish({ detectionSignal: SIGNAL, readingId: 'reading' });
    }

    const { calls } = jest.mocked(alerting.getAlertEventsClientWithRequest).mock;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(requests[0]);
    expect(calls[1][0]).toBe(requests[1]);
  });
});
