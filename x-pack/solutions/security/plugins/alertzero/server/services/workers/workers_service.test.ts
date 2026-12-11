/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import type { IUiSettingsClient, KibanaRequest, Logger } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createBadRequestError } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import {
  RULE_TUNING_DEFAULT_EXTRAS,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  SYSTEM_SECURITY_WORKER_IDS,
} from '@kbn/alertzero-common';
import {
  getManagedWorkflowDefinition,
  SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type {
  ManagedWorkflowStatus,
  PluginScopedManagedWorkflowsApi,
} from '@kbn/workflows/server/types';
import { ThreatIntelSupplyService } from '../threat_intel_supply';
import type { SupplyDocumentStates } from '../threat_intel_supply/keyed_supply_store.mock';
import {
  createHardGateEsClient,
  createKeyedSupplyStore,
} from '../threat_intel_supply/keyed_supply_store.mock';
import {
  ThreatIntelSupplyHardGateError,
  ThreatIntelSupplyNotInstalledError,
} from '../threat_intel_supply';
import type { WatchWorkflowsManagementClient } from '../watches/watch_workflows_management_client';
import { WorkersService } from './workers_service';
import type { GetWorkerBlockingReasons } from './worker_blocking_reasons';

const TRIAGE = SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID;
const ATTACK_DISCOVERY = SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID;
const RULE_TUNING = SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID;
const FORENSICS = SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID;
const HUNT = SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID;
const SPACE = 'default';
const request = {} as KibanaRequest;
const WORKERS_WITHOUT_FORENSIC_SKILL = SYSTEM_SECURITY_WORKER_IDS.filter((id) => id !== FORENSICS);

const agentBuilderWithSkill = (present: boolean): AgentBuilderPluginStart =>
  ({
    skills: {
      getRegistry: jest.fn(async () => ({
        has: jest.fn(
          async (skillId: string) => present && skillId === 'endpoint-forensic-analysis'
        ),
      })),
    },
  }) as unknown as AgentBuilderPluginStart;

interface PersistentWorkerDocument {
  id: string;
  enabled: boolean;
  values: Record<string, unknown> | null;
  yaml: string;
  version: number;
}

const renderManagedWorkflowYaml = (id: string, values: Record<string, unknown> | null): string => {
  const definition = getManagedWorkflowDefinition(id);
  if (!definition) throw new Error(`Missing managed workflow definition for "${id}"`);
  if ('yaml' in definition && typeof definition.yaml === 'string') return definition.yaml;
  if ('yamlTemplate' in definition && typeof definition.yamlTemplate === 'function' && values) {
    return (definition.yamlTemplate as (templateValues: Record<string, unknown>) => string)(values);
  }
  throw new Error(`Managed workflow "${id}" cannot be rendered`);
};

/** Not `<workerId>-<spaceId>`, so a projection that rebuilds that convention fails. */
const reportedWorkflowId = (workerId: string, spaceId: string) => `opaque:${workerId}:${spaceId}`;
const storedIdFromReport = (workflowId: string) =>
  workflowId.startsWith('opaque:')
    ? workflowId.slice('opaque:'.length).replace(':', '-')
    : workflowId;

const createPersistentHarness = () => {
  const documents = new Map<string, PersistentWorkerDocument>();
  const documentId = (id: string, spaceId: string) => `${id}-${spaceId}`;
  const findDocument = (workflowId: string) => documents.get(storedIdFromReport(workflowId));
  const install = jest.fn(
    async (
      id: string,
      options: {
        spaceId: string;
        workflowIdSuffix?: string;
        values?: Record<string, unknown>;
      }
    ) => {
      const idWithSuffix = documentId(id, options.workflowIdSuffix ?? options.spaceId);
      const existing = documents.get(idWithSuffix);
      const values = options.values ?? existing?.values ?? null;
      const yaml = renderManagedWorkflowYaml(id, values);
      documents.set(idWithSuffix, {
        id: idWithSuffix,
        enabled: existing?.enabled ?? false,
        values,
        yaml,
        version: existing?.yaml === yaml ? existing.version : (existing?.version ?? 0) + 1,
      });
    }
  );
  const getWorkflowStatus = jest.fn(async (id: string, options: { spaceId: string }) => {
    const idWithSuffix = documentId(id, options.spaceId);
    const document = documents.get(idWithSuffix);
    return {
      status: document ? (document.enabled ? 'intact' : 'disabled') : 'missing',
      workflowId: reportedWorkflowId(id, options.spaceId),
      definitionId: id,
      spaceId: options.spaceId,
      installed: Boolean(document),
      enabled: document?.enabled ?? null,
      valid: document ? true : null,
      managedBy: document ? 'alertzero' : null,
      storedVersion: document ? 1 : null,
      registryVersion: 1,
      storedHash: document ? 'registry' : null,
      registryHash: 'registry',
    };
  });
  const managedWorkflows = {
    install,
    uninstall: jest.fn(),
    execute: jest.fn(),
    ready: jest.fn(),
    getWorkflowStatus,
    getInstalledWorkflowState: jest.fn(async (id: string, spaceId: string) => {
      const document = findDocument(id);
      if (!document) return null;
      return {
        workflowId: id,
        spaceId,
        definitionId: storedIdFromReport(id).replace(`-${spaceId}`, ''),
        templateValues: document.values,
        documentVersion: document.version,
      };
    }),
    listInstalledWorkflowStates: jest.fn(async () => []),
  } as unknown as PluginScopedManagedWorkflowsApi;

  const scheduledTasks = new Map<string, { apiKeyId: string; interval: string | null }>();
  const updateWorkflow = jest.fn(
    async (id: string, { enabled }: { enabled: boolean }, _spaceId: string) => {
      const document = findDocument(id);
      if (!document) throw new Error('not found');
      document.enabled = enabled;
      document.version += 1;
      // Stands in for syncSchedulerAfterSave: the real scheduler re-reads the persisted document
      // and re-registers the task from its scheduled trigger, so read the interval off the YAML
      // rather than off the request.
      scheduledTasks.set(id, {
        apiKeyId: `key-${scheduledTasks.size + 1}`,
        interval: /every:\s*"([^"]+)"/.exec(document.yaml)?.[1] ?? null,
      });
      return {} as never;
    }
  );
  const management = {
    // Present-and-enabled by default, representing a healthy deployment; tests that exercise
    // the Alert Analysis preflight check override this per-call to cover the blocked cases.
    getWorkflow: jest.fn(async () => ({ enabled: true })),
    getWorkflows: jest.fn(),
    getWorkflowExecutions: jest.fn(async () => ({ results: [], page: 1, size: 10, total: 0 })),
    getWorkflowExecution: jest.fn(async () => null),
    getStepExecution: jest.fn(async () => undefined),
    getLatestFinishedWorkflowExecution: jest.fn(async () => undefined),
    cancelAllActiveWorkflowExecutions: jest.fn(async () => undefined),
    updateWorkflow,
  } as unknown as WatchWorkflowsManagementClient;

  return {
    documents,
    install,
    management,
    managedWorkflows,
    scheduledTasks,
    updateWorkflow,
    createService: (
      agentBuilder?: AgentBuilderPluginStart,
      getBlockingReasons: GetWorkerBlockingReasons = async () => [],
      agentFns: {
        ensureAgentForSpace?: (spaceId: string) => Promise<void>;
        requireAgentForSpace?: (spaceId: string) => Promise<void>;
      } = {}
    ) => {
      return new WorkersService(
        management,
        Promise.resolve(managedWorkflows),
        loggingSystemMock.createLogger() as Logger,
        { agentBuilder, ...agentFns },
        async (_request, registration, options) => {
          await install(registration.id, options);
        },
        getBlockingReasons
      );
    },
  };
};

describe('WorkersService', () => {
  it('lists every registered Worker with default settings before install', async () => {
    const response = await createPersistentHarness().createService().list(request, SPACE);

    // Endpoint analysis stays hidden until its skill is registered.
    expect(response.workers.map(({ id }) => id)).toEqual([...WORKERS_WITHOUT_FORENSIC_SKILL]);
    expect(
      response.workers.every(
        ({ enabled, settingsRevision, workflowId }) =>
          !enabled && settingsRevision === null && workflowId === null
      )
    ).toBe(true);
  });

  it('does not check Alert Analysis dependencies while listing Workers', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();

    const response = await service.list(request, SPACE);
    expect(response.workers.find(({ id }) => id === TRIAGE)?.enabled).toBe(false);
    expect(harness.management.getWorkflow).not.toHaveBeenCalled();
  });

  it('rejects enabling a worker that has no service account', async () => {
    const harness = createPersistentHarness();
    const result = await harness.createService().update(TRIAGE, { enabled: true }, SPACE, request);

    expect(result).toEqual({
      outcome: 'rejected',
      what: 'a worker that is enabled without a service account',
    });
    expect(harness.install).not.toHaveBeenCalled();
  });

  describe('ensuring the shared agent', () => {
    it('requires it in the space before enabling a worker', async () => {
      const harness = createPersistentHarness();
      const ensureAgentForSpace = jest.fn(async () => undefined);
      const requireAgentForSpace = jest.fn(async (_spaceId: string) => {
        // The worker must not be able to run before the agent exists.
        expect(harness.updateWorkflow).not.toHaveBeenCalled();
      });

      const result = await harness
        .createService(undefined, undefined, { ensureAgentForSpace, requireAgentForSpace })
        .update(
          RULE_TUNING,
          { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
          'space-a',
          request
        );

      expect(result.outcome).toBe('updated');
      expect(requireAgentForSpace).toHaveBeenCalledWith('space-a');
      expect(harness.updateWorkflow).toHaveBeenCalledWith(
        reportedWorkflowId(RULE_TUNING, 'space-a'),
        { enabled: true },
        'space-a',
        request
      );
    });

    it('reports the update as unavailable, not a thrown 500, when the agent cannot be stored', async () => {
      const harness = createPersistentHarness();
      const requireAgentForSpace = jest.fn(async () => {
        throw new Error('agent store unavailable');
      });

      await expect(
        harness
          .createService(undefined, undefined, { requireAgentForSpace })
          .update(
            RULE_TUNING,
            { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
            'space-a',
            request
          )
      ).resolves.toEqual({ outcome: 'unavailable' });
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
    });

    it('reports a settings-only save on an already-enabled worker as unavailable when the agent cannot be stored', async () => {
      const harness = createPersistentHarness();
      const installEnabled = await harness
        .createService()
        .update(
          RULE_TUNING,
          { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
          'space-a',
          request
        );
      if (installEnabled.outcome !== 'updated') {
        throw new Error('Expected the worker to install enabled');
      }
      const revision = installEnabled.response.worker.settingsRevision;

      const requireAgentForSpace = jest.fn(async () => {
        throw new Error('agent store unavailable');
      });
      harness.updateWorkflow.mockClear();

      await expect(
        harness
          .createService(undefined, undefined, { requireAgentForSpace })
          .update(
            RULE_TUNING,
            { settings: { serviceAccountId: 'sa-2' }, settingsRevision: revision },
            'space-a',
            request
          )
      ).resolves.toEqual({ outcome: 'unavailable' });
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
      // persistWorker writes through install before the unavailable return, so the stored
      // settings and revision themselves must be untouched by the refused save.
      const document = harness.documents.get(`${RULE_TUNING}-space-a`);
      expect(document?.values).toMatchObject({
        extras: RULE_TUNING_DEFAULT_EXTRAS,
        serviceAccountId: 'sa-1',
      });
      const stateAfter = await harness.managedWorkflows.getInstalledWorkflowState(
        reportedWorkflowId(RULE_TUNING, 'space-a'),
        'space-a'
      );
      expect(stateAfter?.documentVersion).toBe(revision);
    });

    it('refuses the enable as blocked, not a retryable outage, when another agent holds the id', async () => {
      const harness = createPersistentHarness();
      const requireAgentForSpace = jest.fn(async () => {
        throw createBadRequestError(
          'Cannot ensure agent "alertzero-thin-agent": the id is already used by an agent of type "other"'
        );
      });

      await expect(
        harness
          .createService(undefined, undefined, { requireAgentForSpace })
          .update(
            RULE_TUNING,
            { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
            'space-a',
            request
          )
      ).resolves.toEqual({ outcome: 'blocked', reason: 'sharedAgentIdTaken' });
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
    });

    it('uses the best-effort ensure, not the required one, when listing workers', async () => {
      const harness = createPersistentHarness();
      const ensureAgentForSpace = jest.fn(async () => undefined);
      const requireAgentForSpace = jest.fn(async () => undefined);

      await harness
        .createService(undefined, undefined, { ensureAgentForSpace, requireAgentForSpace })
        .list(request, 'space-a');

      expect(ensureAgentForSpace).toHaveBeenCalledWith('space-a');
      expect(requireAgentForSpace).not.toHaveBeenCalled();
    });

    it('does not require it when turning a worker off', async () => {
      const harness = createPersistentHarness();
      const requireAgentForSpace = jest.fn(async () => undefined);

      await harness
        .createService(undefined, undefined, { requireAgentForSpace })
        .update(RULE_TUNING, { enabled: false }, 'space-a', request);

      expect(requireAgentForSpace).not.toHaveBeenCalled();
    });
  });

  describe('an already-enabled worker with no stored account', () => {
    const installEnabledWithoutAccount = async () => {
      const harness = createPersistentHarness();
      const service = harness.createService();
      const saved = await service.update(
        ATTACK_DISCOVERY,
        { settings: { scheduleInterval: '24h' }, settingsRevision: null },
        SPACE,
        request
      );
      if (saved.outcome !== 'updated') throw new Error('Expected the worker to install');
      const document = harness.documents.get(`${ATTACK_DISCOVERY}-${SPACE}`);
      if (!document) throw new Error('Expected an installed worker');
      document.enabled = true;
      harness.install.mockClear();
      harness.updateWorkflow.mockClear();
      return { harness, service, revision: saved.response.worker.settingsRevision };
    };

    it('rejects a settings save that would leave it on', async () => {
      const { harness, service, revision } = await installEnabledWithoutAccount();

      const result = await service.update(
        ATTACK_DISCOVERY,
        { settings: { scheduleInterval: '15m' }, settingsRevision: revision },
        SPACE,
        request
      );

      expect(result).toEqual({
        outcome: 'rejected',
        what: 'a worker that is enabled without a service account',
      });
      expect(harness.install).not.toHaveBeenCalled();
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
    });

    it('rejects a save that keeps it enabled', async () => {
      const { harness, service } = await installEnabledWithoutAccount();

      const result = await service.update(ATTACK_DISCOVERY, { enabled: true }, SPACE, request);

      expect(result).toEqual({
        outcome: 'rejected',
        what: 'a worker that is enabled without a service account',
      });
      expect(harness.install).not.toHaveBeenCalled();
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
    });

    it('allows turning it off without an account', async () => {
      const { harness, service } = await installEnabledWithoutAccount();

      const result = await service.update(ATTACK_DISCOVERY, { enabled: false }, SPACE, request);

      expect(result.outcome).toBe('updated');
      if (result.outcome !== 'updated') throw new Error('Expected disable to succeed');
      expect(result.response.worker.enabled).toBe(false);
      expect(harness.install).not.toHaveBeenCalled();
      expect(harness.documents.get(`${ATTACK_DISCOVERY}-${SPACE}`)?.enabled).toBe(false);
    });

    it('accepts an account at the current revision and resynchronizes the worker', async () => {
      const { harness, service, revision } = await installEnabledWithoutAccount();
      const workflowId = reportedWorkflowId(ATTACK_DISCOVERY, SPACE);

      const result = await service.update(
        ATTACK_DISCOVERY,
        { settings: { serviceAccountId: 'sa-1' }, settingsRevision: revision },
        SPACE,
        request
      );

      expect(result.outcome).toBe('updated');
      expect(harness.install).toHaveBeenCalledWith(
        ATTACK_DISCOVERY,
        expect.objectContaining({
          values: expect.objectContaining({ serviceAccountId: 'sa-1' }),
        })
      );
      expect(harness.updateWorkflow).toHaveBeenCalledWith(
        workflowId,
        { enabled: true },
        SPACE,
        request
      );
      expect(harness.scheduledTasks.get(workflowId)?.apiKeyId).toEqual(expect.any(String));
    });
  });

  it('installs a user save through the request-scoped client', async () => {
    const harness = createPersistentHarness();
    const installWorkerForRequest = jest.fn(async (_request, registration, options) => {
      await harness.managedWorkflows.install(registration.id, options);
    });
    const service = new WorkersService(
      harness.management,
      Promise.resolve(harness.managedWorkflows),
      loggingSystemMock.createLogger() as Logger,
      {},
      installWorkerForRequest,
      async () => []
    );

    const result = await service.update(
      TRIAGE,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );

    expect(result.outcome).toBe('updated');
    expect(installWorkerForRequest).toHaveBeenCalledWith(
      request,
      expect.objectContaining({ id: TRIAGE }),
      expect.objectContaining({
        spaceId: SPACE,
        values: expect.objectContaining({ serviceAccountId: 'sa-1' }),
      })
    );
  });

  it('installs disabled defaults when settings are saved before enablement', async () => {
    const harness = createPersistentHarness();
    const result = await harness
      .createService()
      .update(
        TRIAGE,
        { settings: { autonomy: 'supervised' }, settingsRevision: null },
        SPACE,
        request
      );

    expect(result.outcome).toBe('updated');
    if (result.outcome !== 'updated')
      throw new Error('Expected configure-before-enable to succeed');
    expect(result.response.worker.enabled).toBe(false);
    expect(result.response.worker.settings.autonomy).toBe('supervised');
    expect(result.response.worker.workflowId).toBe(reportedWorkflowId(TRIAGE, SPACE));
    expect(harness.documents.get(`${TRIAGE}-${SPACE}`)?.enabled).toBe(false);
  });

  it('keeps spaces isolated', async () => {
    const harness = createPersistentHarness();

    await harness
      .createService()
      .update(
        TRIAGE,
        { settings: { autonomy: 'supervised' }, settingsRevision: null },
        'space-a',
        request
      );
    await harness
      .createService()
      .update(
        TRIAGE,
        { settings: { autonomy: 'manual' }, settingsRevision: null },
        'space-b',
        request
      );

    expect((await harness.createService().get(TRIAGE, request, 'space-a'))?.settings.autonomy).toBe(
      'supervised'
    );
    expect((await harness.createService().get(TRIAGE, request, 'space-b'))?.settings.autonomy).toBe(
      'manual'
    );
  });

  it('rejects a stale settings revision', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    await service.update(
      TRIAGE,
      { settings: { autonomy: 'supervised' }, settingsRevision: null },
      SPACE,
      request
    );

    await expect(
      service.update(
        TRIAGE,
        { settings: { autonomy: 'manual' }, settingsRevision: null },
        SPACE,
        request
      )
    ).resolves.toEqual({ outcome: 'conflict' });
  });

  it('reports failed when a best-effort install skips an existing document update', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    const first = await service.update(
      TRIAGE,
      { settings: { autonomy: 'supervised' }, settingsRevision: null },
      SPACE,
      request
    );
    if (first.outcome !== 'updated') throw new Error('Expected first update to succeed');
    harness.install.mockResolvedValueOnce(undefined);

    await expect(
      service.update(
        TRIAGE,
        {
          settings: { autonomy: 'manual' },
          settingsRevision: first.response.worker.settingsRevision,
        },
        SPACE,
        request
      )
    ).resolves.toEqual({ outcome: 'failed' });
  });

  it('resyncs Task Manager after a settings-only save', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    const enabled = await service.update(
      TRIAGE,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    if (enabled.outcome !== 'updated') throw new Error('Expected enable to succeed');
    harness.updateWorkflow.mockClear();
    harness.scheduledTasks.clear();

    const result = await service.update(
      TRIAGE,
      {
        settings: { autonomy: 'supervised' },
        settingsRevision: enabled.response.worker.settingsRevision,
      },
      SPACE,
      request
    );

    expect(result.outcome).toBe('updated');
    expect(harness.updateWorkflow).toHaveBeenCalledWith(
      reportedWorkflowId(TRIAGE, SPACE),
      { enabled: true },
      SPACE,
      request
    );
    expect(harness.scheduledTasks.get(reportedWorkflowId(TRIAGE, SPACE))?.apiKeyId).toEqual(
      expect.any(String)
    );
  });

  it('re-registers the schedule at the new interval after a schedule-only save', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    const enabled = await service.update(
      ATTACK_DISCOVERY,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    if (enabled.outcome !== 'updated') throw new Error('Expected enable to succeed');
    const storedId = `${ATTACK_DISCOVERY}-${SPACE}`;
    const workflowId = reportedWorkflowId(ATTACK_DISCOVERY, SPACE);

    expect(enabled.response.worker.settings.scheduleInterval).toBe('24h');
    expect(harness.scheduledTasks.get(workflowId)?.interval).toBe('24h');
    harness.updateWorkflow.mockClear();

    const result = await service.update(
      ATTACK_DISCOVERY,
      {
        settings: { scheduleInterval: '15m' },
        settingsRevision: enabled.response.worker.settingsRevision,
      },
      SPACE,
      request
    );

    expect(result.outcome).toBe('updated');
    if (result.outcome !== 'updated') throw new Error('Expected schedule save to succeed');
    expect(result.response.worker.settings.scheduleInterval).toBe('15m');
    // The install rewrites the YAML but never touches Task Manager; this resync is the only thing
    // that re-registers the task, so without it the Worker would keep firing every 24h.
    expect(harness.updateWorkflow).toHaveBeenCalledWith(
      workflowId,
      { enabled: true },
      SPACE,
      request
    );
    expect(harness.documents.get(storedId)?.yaml).toContain('every: "15m"');
    expect(harness.scheduledTasks.get(workflowId)?.interval).toBe('15m');
  });

  it('treats a schedule-only patch as a settings write that needs its revision', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    const enabled = await service.update(
      ATTACK_DISCOVERY,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    if (enabled.outcome !== 'updated') throw new Error('Expected enable to succeed');

    await expect(
      service.update(ATTACK_DISCOVERY, { settings: { scheduleInterval: '15m' } }, SPACE, request)
    ).resolves.toEqual({
      outcome: 'rejected',
      what: 'a settings update without its revision',
    });
    await expect(
      service.update(
        ATTACK_DISCOVERY,
        { settings: { scheduleInterval: '15m' }, settingsRevision: 999 },
        SPACE,
        request
      )
    ).resolves.toEqual({ outcome: 'conflict' });
  });

  it('installs defaults when disabling a Worker that has no document yet', async () => {
    const harness = createPersistentHarness();
    const result = await harness.createService().update(TRIAGE, { enabled: false }, SPACE, request);

    expect(result.outcome).toBe('updated');
    if (result.outcome !== 'updated') throw new Error('Expected disable-on-missing to succeed');
    expect(harness.install).toHaveBeenCalledWith(
      TRIAGE,
      expect.objectContaining({ workflowIdSuffix: SPACE })
    );
    expect(result.response.worker.enabled).toBe(false);
    expect(harness.documents.has(`${TRIAGE}-${SPACE}`)).toBe(true);
    expect(harness.documents.get(`${TRIAGE}-${SPACE}`)?.enabled).toBe(false);
  });

  it('projects unavailable when installed settings cannot be read', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    await service.update(
      TRIAGE,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    (harness.managedWorkflows.getInstalledWorkflowState as jest.Mock).mockRejectedValueOnce(
      new Error('storage down')
    );

    const worker = await service.get(TRIAGE, request, SPACE);

    expect(worker?.state).toBe('unavailable');
    expect(worker?.stateReason).toBe('Worker settings could not be read from durable storage');
    expect(worker?.settingsRevision).toBeNull();
    expect(worker?.enabled).toBe(true);
  });

  it('projects unavailable when the installed document has no template values', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    await service.update(
      TRIAGE,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    (harness.managedWorkflows.getInstalledWorkflowState as jest.Mock).mockResolvedValueOnce({
      workflowId: `${TRIAGE}-${SPACE}`,
      spaceId: SPACE,
      definitionId: TRIAGE,
      templateValues: null,
      documentVersion: 2,
    });

    const worker = await service.get(TRIAGE, request, SPACE);

    expect(worker?.state).toBe('unavailable');
    expect(worker?.stateReason).toBe('Worker settings could not be read from durable storage');
    expect(worker?.settingsRevision).toBeNull();
  });

  it('lists a Worker whose stored settings no longer match the current shape as unavailable', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    await service.update(
      RULE_TUNING,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    // A present value outside its bounds is not repaired, so the Worker stays unavailable.
    const document = harness.documents.get(`${RULE_TUNING}-${SPACE}`);
    if (!document) throw new Error('Expected the Rule Tuning document to be installed');
    document.values = {
      settingsVersion: 1,
      autonomyLevel: 'manual',
      scheduleInterval: '2h',
      extras: { ...RULE_TUNING_DEFAULT_EXTRAS, analysisWindowDays: 0 },
    };

    const { workers } = await service.list(request, SPACE);
    const ruleTuning = workers.find(({ id }) => id === RULE_TUNING);

    expect(workers.map(({ id }) => id)).toEqual([...WORKERS_WITHOUT_FORENSIC_SKILL]);
    expect(ruleTuning).toMatchObject({
      state: 'unavailable',
      stateReason: 'Worker settings could not be read from durable storage',
      settingsRevision: null,
      enabled: true,
      settings: {
        workerId: RULE_TUNING,
        autonomy: 'manual',
        scheduleInterval: '2h',
        extras: { analysisWindowDays: 7, fpCountThreshold: 10, fpRateThresholdPct: 50 },
      },
    });
    expect(
      workers.filter(({ id }) => id !== RULE_TUNING).every(({ state }) => state !== 'unavailable')
    ).toBe(true);
  });

  it('lists a Worker whose stored settings contain an unknown key as unavailable', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    await service.update(
      RULE_TUNING,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );
    const document = harness.documents.get(`${RULE_TUNING}-${SPACE}`);
    if (!document) throw new Error('Expected the Rule Tuning document to be installed');
    document.values = {
      settingsVersion: 1,
      autonomyLevel: 'manual',
      scheduleInterval: '2h',
      extras: { ...RULE_TUNING_DEFAULT_EXTRAS, retiredField: 1 },
    };

    const { workers } = await service.list(request, SPACE);
    const ruleTuning = workers.find(({ id }) => id === RULE_TUNING);

    expect(ruleTuning).toMatchObject({
      state: 'unavailable',
      stateReason: 'Worker settings could not be read from durable storage',
      settingsRevision: null,
    });
  });

  it('installs on enable and leaves the per-space document in place on disable', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();

    await service.update(
      TRIAGE,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      'space-a',
      request
    );
    const disabled = await service.update(TRIAGE, { enabled: false }, 'space-a', request);

    expect(harness.install).toHaveBeenCalledWith(
      TRIAGE,
      expect.objectContaining({ workflowIdSuffix: 'space-a' })
    );
    expect(disabled.outcome).toBe('updated');
    if (disabled.outcome !== 'updated') throw new Error('Expected disable to succeed');
    expect(disabled.response.worker.enabled).toBe(false);
    expect(disabled.response.worker.workflowId).toBe(reportedWorkflowId(TRIAGE, 'space-a'));
    expect(harness.documents.has(`${TRIAGE}-space-a`)).toBe(true);
  });

  it('does not project a workflow id when a non-managed document occupies that id', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    (harness.managedWorkflows.getWorkflowStatus as jest.Mock).mockResolvedValue({
      status: 'not_managed',
      workflowId: 'opaque:foreign-workflow',
      definitionId: TRIAGE,
      spaceId: SPACE,
      installed: true,
      enabled: true,
      valid: true,
      managedBy: null,
      storedVersion: null,
      registryVersion: 1,
      storedHash: null,
      registryHash: 'registry',
    });

    const worker = await service.get(TRIAGE, request, SPACE);

    expect(worker?.workflowId).toBeNull();
  });

  describe('workflowOutdated', () => {
    const statusReport = (id: string, status: ManagedWorkflowStatus) => ({
      status,
      workflowId: reportedWorkflowId(id, SPACE),
      definitionId: id,
      spaceId: SPACE,
      installed: status !== 'missing',
      enabled: status === 'missing' ? null : status !== 'disabled',
      valid: status === 'missing' ? null : status !== 'invalid',
      managedBy: status === 'missing' || status === 'not_managed' ? null : 'alertzero',
      storedVersion: status === 'missing' ? null : 1,
      registryVersion: 1,
      storedHash: status === 'missing' ? null : status === 'drifted' ? 'stored' : 'registry',
      registryHash: 'registry',
    });

    it.each([
      ['drifted', true],
      ['intact', false],
      ['disabled', false],
      ['invalid', false],
      ['missing', false],
      ['not_managed', false],
    ] as const)('reads a %s copy as %s', async (status, expected) => {
      const harness = createPersistentHarness();
      (harness.managedWorkflows.getWorkflowStatus as jest.Mock).mockResolvedValue(
        statusReport(TRIAGE, status)
      );

      const worker = await harness.createService().get(TRIAGE, request, SPACE);

      expect(worker?.workflowOutdated).toBe(expected);
    });

    it('lists only the drifted Worker as outdated', async () => {
      const harness = createPersistentHarness();
      (harness.managedWorkflows.getWorkflowStatus as jest.Mock).mockImplementation(
        async (id: string) => statusReport(id, id === TRIAGE ? 'drifted' : 'intact')
      );

      const { workers } = await harness.createService().list(request, SPACE);

      expect(workers.map(({ id, workflowOutdated }) => [id, workflowOutdated])).toEqual(
        WORKERS_WITHOUT_FORENSIC_SKILL.map((id) => [id, id === TRIAGE])
      );
    });
  });

  it('projects skills from the installed workflow definition when the worker is installed', async () => {
    const harness = createPersistentHarness();
    const service = harness.createService();
    await service.update(
      TRIAGE,
      {
        enabled: true,
        settings: { serviceAccountId: 'sa-1' },
        settingsRevision: null,
      },
      SPACE,
      request
    );

    const mockDefinition = {
      steps: [
        {
          name: 'invoke-agent',
          type: 'ai.agent',
          with: { configuration_overrides: { skill_ids: ['test.installed.skill'] } },
        },
      ],
    };
    (harness.management.getWorkflow as jest.Mock).mockResolvedValueOnce({
      id: `${TRIAGE}-${SPACE}`,
      definition: mockDefinition,
    });

    const { workers } = await service.list(request, SPACE);
    const triage = workers.find((w) => w.id === TRIAGE);

    expect(harness.management.getWorkflow).toHaveBeenCalledWith(
      reportedWorkflowId(TRIAGE, SPACE),
      SPACE,
      request
    );
    expect(triage?.skills?.some((s) => s.id === 'test.installed.skill')).toBe(true);
  });

  it('projects skills from the template definition when the worker is not installed', async () => {
    const harness = createPersistentHarness();

    const { workers } = await harness.createService().list(request, SPACE);
    const triage = workers.find((w) => w.id === TRIAGE);

    expect(harness.management.getWorkflow).not.toHaveBeenCalled();
    expect(Array.isArray(triage?.skills)).toBe(true);
  });

  describe('Worker-specific settings under extras', () => {
    /** A complete extras replacement, every field away from its default. */
    const SAVED_EXTRAS = {
      analysisWindowDays: 21,
      fpCountThreshold: 4,
      fpRateThresholdPct: 80,
    };

    const version4Values = {
      settingsVersion: 1,
      autonomyLevel: 'manual',
      scheduleInterval: '2h',
    };

    it('reads a document stored before extras existed and keeps its revision', async () => {
      const harness = createPersistentHarness();
      const service = harness.createService();
      await service.update(
        RULE_TUNING,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );
      const document = harness.documents.get(`${RULE_TUNING}-${SPACE}`);
      if (!document) throw new Error('Expected the Rule Tuning document to be installed');
      document.values = version4Values;

      const worker = await service.get(RULE_TUNING, request, SPACE);

      expect(worker).toMatchObject({
        state: 'ok',
        settingsRevision: document.version,
        settings: {
          workerId: RULE_TUNING,
          autonomy: 'manual',
          scheduleInterval: '2h',
          extras: RULE_TUNING_DEFAULT_EXTRAS,
        },
      });
    });

    it('persists default extras when a document stored without them is updated', async () => {
      const harness = createPersistentHarness();
      const service = harness.createService();
      await service.update(
        RULE_TUNING,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );
      const document = harness.documents.get(`${RULE_TUNING}-${SPACE}`);
      if (!document) throw new Error('Expected the Rule Tuning document to be installed');
      document.values = version4Values;

      const updated = await service.update(
        RULE_TUNING,
        {
          settings: { scheduleInterval: '6h', serviceAccountId: 'sa-1' },
          settingsRevision: document.version,
        },
        SPACE,
        request
      );

      expect(updated.outcome).toBe('updated');
      expect(harness.documents.get(`${RULE_TUNING}-${SPACE}`)?.values).toEqual({
        ...version4Values,
        scheduleInterval: '6h',
        extras: RULE_TUNING_DEFAULT_EXTRAS,
        serviceAccountId: 'sa-1',
      });
    });

    const enableRuleTuning = async () => {
      const harness = createPersistentHarness();
      const service = harness.createService();
      const enabled = await service.update(
        RULE_TUNING,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );
      if (enabled.outcome !== 'updated') throw new Error('Expected enable to succeed');
      return { harness, service, revision: enabled.response.worker.settingsRevision };
    };

    it('persists an extras-only save and forwards all three inputs into the rendered YAML', async () => {
      const { harness, service, revision } = await enableRuleTuning();

      const result = await service.update(
        RULE_TUNING,
        { settings: { extras: SAVED_EXTRAS }, settingsRevision: revision },
        SPACE,
        request
      );

      expect(result.outcome).toBe('updated');
      if (result.outcome !== 'updated') throw new Error('Expected extras save to succeed');
      expect(result.response.worker.settings).toEqual({
        workerId: RULE_TUNING,
        autonomy: 'manual',
        scheduleInterval: '2h',
        serviceAccountId: 'sa-1',
        extras: SAVED_EXTRAS,
      });
      // The saved values are rendered into consts.worker_settings.extras; the sweep inputs
      // read them from there, so both halves are asserted.
      const yaml = harness.documents.get(`${RULE_TUNING}-${SPACE}`)?.yaml ?? '';
      const { consts } = parse(yaml) as { consts: { worker_settings: { extras: unknown } } };
      expect(consts.worker_settings.extras).toEqual(SAVED_EXTRAS);
      expect(yaml).toContain(
        'analysis_window_days: "${{ consts.worker_settings.extras.analysisWindowDays }}"'
      );
      expect(yaml).toContain(
        'min_fp_count: "${{ consts.worker_settings.extras.fpCountThreshold }}"'
      );
      expect(yaml).toContain(
        'min_fp_rate_pct: "${{ consts.worker_settings.extras.fpRateThresholdPct }}"'
      );
      expect(yaml).not.toContain('__WORKER_ANALYSIS_WINDOW_DAYS__');
      expect(yaml).not.toContain('__WORKER_FP_COUNT_THRESHOLD__');
      expect(yaml).not.toContain('__WORKER_FP_RATE_THRESHOLD_PCT__');
    });

    it('keeps the saved extras when a shared-field patch omits them', async () => {
      const { service, revision } = await enableRuleTuning();
      const withWindow = await service.update(
        RULE_TUNING,
        { settings: { extras: SAVED_EXTRAS }, settingsRevision: revision },
        SPACE,
        request
      );
      if (withWindow.outcome !== 'updated') throw new Error('Expected extras save to succeed');

      const result = await service.update(
        RULE_TUNING,
        {
          settings: { autonomy: 'assisted' },
          settingsRevision: withWindow.response.worker.settingsRevision,
        },
        SPACE,
        request
      );

      expect(result.outcome).toBe('updated');
      if (result.outcome !== 'updated') throw new Error('Expected autonomy save to succeed');
      expect(result.response.worker.settings).toEqual(
        expect.objectContaining({ autonomy: 'assisted', extras: SAVED_EXTRAS })
      );
    });

    it('refuses a stale extras-only save and leaves the stored settings alone', async () => {
      const { service, revision } = await enableRuleTuning();
      const first = await service.update(
        RULE_TUNING,
        { settings: { extras: SAVED_EXTRAS }, settingsRevision: revision },
        SPACE,
        request
      );
      if (first.outcome !== 'updated') throw new Error('Expected first save to succeed');

      // Same pre-save revision again: someone else's write landed in between.
      await expect(
        service.update(
          RULE_TUNING,
          {
            settings: { extras: { ...SAVED_EXTRAS, analysisWindowDays: 30 } },
            settingsRevision: revision,
          },
          SPACE,
          request
        )
      ).resolves.toEqual({ outcome: 'conflict' });
      expect((await service.get(RULE_TUNING, request, SPACE))?.settings.extras).toEqual(
        SAVED_EXTRAS
      );
    });

    it('rejects an extras replacement missing a required field, naming it', async () => {
      const { service, revision } = await enableRuleTuning();

      const result = await service.update(
        RULE_TUNING,
        { settings: { extras: {} }, settingsRevision: revision },
        SPACE,
        request
      );

      expect(result.outcome).toBe('invalid');
      if (result.outcome !== 'invalid') throw new Error('Expected an invalid outcome');
      expect(result.message).toContain('extras.analysisWindowDays');
    });

    it("rejects another Worker's extras field, naming it", async () => {
      const result = await createPersistentHarness()
        .createService()
        .update(
          TRIAGE,
          { settings: { extras: { analysisWindowDays: 7 } }, settingsRevision: null },
          SPACE,
          request
        );

      expect(result.outcome).toBe('invalid');
      if (result.outcome !== 'invalid') throw new Error('Expected an invalid outcome');
      expect(result.message).toMatch(/extras/);
    });

    it('rejects a schedule interval on a Worker that owns no schedule, naming it', async () => {
      const result = await createPersistentHarness()
        .createService(agentBuilderWithSkill(true))
        .update(
          FORENSICS,
          { settings: { scheduleInterval: '15m' }, settingsRevision: null },
          SPACE,
          request
        );

      expect(result.outcome).toBe('invalid');
      if (result.outcome !== 'invalid') throw new Error('Expected an invalid outcome');
      expect(result.message).toContain('scheduleInterval');
    });

    it('accepts a schedule interval on the alert triage Worker, which sweeps on a schedule', async () => {
      const result = await createPersistentHarness()
        .createService()
        .update(
          TRIAGE,
          { settings: { scheduleInterval: '15m' }, settingsRevision: null },
          SPACE,
          request
        );

      expect(result.outcome).not.toBe('invalid');
    });
  });

  describe('alert triage worker', () => {
    const makeService = (harness: ReturnType<typeof createPersistentHarness>) => {
      const service = new WorkersService(
        harness.management,
        Promise.resolve(harness.managedWorkflows),
        loggingSystemMock.createLogger() as Logger,
        {},
        async (_request, registration, options) => {
          await harness.install(registration.id, options);
        },
        async () => []
      );
      return { service };
    };

    // Triage classifies with its own classification workflow, so the standalone
    // Alert Analysis workflow is not a prerequisite: enabling the Worker does not look at it.
    it.each([
      ['disabled', { enabled: false }],
      ['missing', null],
    ])(
      'enables when the standalone Alert Analysis workflow is %s',
      async (_state, alertAnalysisWorkflow) => {
        const harness = createPersistentHarness();
        const getWorkflow = harness.management.getWorkflow as jest.Mock;
        const defaultGetWorkflow = getWorkflow.getMockImplementation();
        getWorkflow.mockImplementation(async (workflowId: string, ...rest: unknown[]) =>
          workflowId === SECURITY_ALERT_ANALYSIS_WORKFLOW_ID
            ? alertAnalysisWorkflow
            : defaultGetWorkflow?.(workflowId, ...rest)
        );
        const { service } = makeService(harness);

        const result = await service.update(
          TRIAGE,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        );

        expect(result.outcome).toBe('updated');
        expect(harness.updateWorkflow).toHaveBeenCalledWith(
          reportedWorkflowId(TRIAGE, SPACE),
          { enabled: true },
          SPACE,
          request
        );
      }
    );

    // The Worker is a scheduled sweep, so enabling it no longer attaches an action to every rule.
    // There is nothing to attach and nothing to roll back: enable is the workflow update and
    // nothing else, and no rule-attachment service is consulted at all.
    it('enable: switches the Worker on and reports nothing about rules', async () => {
      const harness = createPersistentHarness();
      const { service } = makeService(harness);

      const result = await service.update(
        TRIAGE,
        { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
        SPACE,
        request
      );

      expect(result.outcome).toBe('updated');
      expect(result.outcome === 'updated' && 'skippedRuleCount' in result.response).toBe(false);
      expect(harness.updateWorkflow).toHaveBeenCalledWith(
        reportedWorkflowId(TRIAGE, SPACE),
        { enabled: true },
        SPACE,
        request
      );
    });

    it('disable: switches the Worker off and reports nothing about rules', async () => {
      const harness = createPersistentHarness();
      const { service } = makeService(harness);
      await service.update(
        TRIAGE,
        { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
        SPACE,
        request
      );
      harness.updateWorkflow.mockClear();

      const result = await service.update(TRIAGE, { enabled: false }, SPACE, request);

      expect(result.outcome).toBe('updated');
      expect(result.outcome === 'updated' && 'skippedRuleCount' in result.response).toBe(false);
      expect(harness.updateWorkflow).toHaveBeenCalledTimes(1);
      expect(harness.updateWorkflow).toHaveBeenCalledWith(
        reportedWorkflowId(TRIAGE, SPACE),
        { enabled: false },
        SPACE,
        request
      );
    });
  });

  describe('no-model block', () => {
    const createToggleableSpaceModel = (available: boolean) => {
      const model = { available };
      const getBlockingReasons: GetWorkerBlockingReasons = jest.fn(async () =>
        model.available ? [] : ['no_model' as const]
      );
      return { model, getBlockingReasons };
    };

    it('reports no_model on every Worker when the user has no model', async () => {
      const { getBlockingReasons } = createToggleableSpaceModel(false);
      const service = createPersistentHarness().createService(undefined, getBlockingReasons);

      const { workers } = await service.list(request, SPACE);

      expect(workers.map(({ blockingReasons }) => blockingReasons)).toEqual(
        WORKERS_WITHOUT_FORENSIC_SKILL.map(() => ['no_model'])
      );
      expect((await service.get(TRIAGE, request, SPACE))?.blockingReasons).toEqual(['no_model']);
    });

    it('reports no reasons when the user has a model', async () => {
      const { getBlockingReasons } = createToggleableSpaceModel(true);
      const service = createPersistentHarness().createService(undefined, getBlockingReasons);

      const { workers } = await service.list(request, SPACE);

      expect(workers.every(({ blockingReasons }) => blockingReasons.length === 0)).toBe(true);
      expect((await service.get(TRIAGE, request, SPACE))?.blockingReasons).toEqual([]);
    });

    it('refuses enabling without installing or writing anything', async () => {
      const { getBlockingReasons } = createToggleableSpaceModel(false);
      const harness = createPersistentHarness();

      const result = await harness
        .createService(undefined, getBlockingReasons)
        .update(
          ATTACK_DISCOVERY,
          { enabled: true, settings: { scheduleInterval: '12h' }, settingsRevision: null },
          SPACE,
          request
        );

      expect(result).toEqual({ outcome: 'blocked', reason: 'noModel' });
      expect(harness.install).not.toHaveBeenCalled();
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
      expect(harness.documents.has(`${ATTACK_DISCOVERY}-${SPACE}`)).toBe(false);
    });

    it('refuses enabling before checking the settings revision', async () => {
      const { getBlockingReasons } = createToggleableSpaceModel(false);

      const result = await createPersistentHarness()
        .createService(undefined, getBlockingReasons)
        .update(
          ATTACK_DISCOVERY,
          { enabled: true, settings: { scheduleInterval: '12h' }, settingsRevision: 999 },
          SPACE,
          request
        );

      expect(result).toEqual({ outcome: 'blocked', reason: 'noModel' });
    });

    it('reports a hidden Worker as not found rather than blocked', async () => {
      const { getBlockingReasons } = createToggleableSpaceModel(false);

      const result = await createPersistentHarness()
        .createService(agentBuilderWithSkill(false), getBlockingReasons)
        .update(FORENSICS, { enabled: true }, SPACE, request);

      expect(result).toEqual({ outcome: 'not-found' });
    });

    it('still accepts switching a running Worker off and saving its settings while blocked', async () => {
      const { model, getBlockingReasons } = createToggleableSpaceModel(true);
      const harness = createPersistentHarness();
      const service = harness.createService(undefined, getBlockingReasons);
      const enabled = await service.update(
        ATTACK_DISCOVERY,
        { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
        SPACE,
        request
      );
      if (enabled.outcome !== 'updated') throw new Error('Expected enable to succeed');
      model.available = false;

      const saved = await service.update(
        ATTACK_DISCOVERY,
        {
          settings: { scheduleInterval: '12h' },
          settingsRevision: enabled.response.worker.settingsRevision,
        },
        SPACE,
        request
      );
      expect(saved.outcome).toBe('updated');
      if (saved.outcome !== 'updated') throw new Error('Expected settings save to succeed');
      expect(saved.response.worker.blockingReasons).toEqual(['no_model']);
      expect(harness.documents.get(`${ATTACK_DISCOVERY}-${SPACE}`)?.yaml).toContain('every: "12h"');

      const disabled = await service.update(ATTACK_DISCOVERY, { enabled: false }, SPACE, request);
      expect(disabled.outcome).toBe('updated');
      expect(harness.documents.get(`${ATTACK_DISCOVERY}-${SPACE}`)?.enabled).toBe(false);
    });

    it('keeps the stored enabled value across the block and accepts enabling once a model exists', async () => {
      const { model, getBlockingReasons } = createToggleableSpaceModel(true);
      const harness = createPersistentHarness();
      const service = harness.createService(undefined, getBlockingReasons);
      await service.update(
        TRIAGE,
        { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
        SPACE,
        request
      );
      await service.update(ATTACK_DISCOVERY, { enabled: false }, SPACE, request);

      model.available = false;
      const blocked = await service.list(request, SPACE);
      expect(blocked.workers.find(({ id }) => id === TRIAGE)).toMatchObject({
        enabled: true,
        blockingReasons: ['no_model'],
      });
      expect(await service.update(ATTACK_DISCOVERY, { enabled: true }, SPACE, request)).toEqual({
        outcome: 'blocked',
        reason: 'noModel',
      });
      expect(harness.documents.get(`${TRIAGE}-${SPACE}`)?.enabled).toBe(true);
      expect(harness.documents.get(`${ATTACK_DISCOVERY}-${SPACE}`)?.enabled).toBe(false);

      model.available = true;
      const reopened = await service.list(request, SPACE);
      const attackDiscovery = reopened.workers.find(({ id }) => id === ATTACK_DISCOVERY);
      expect(attackDiscovery).toMatchObject({ enabled: false, blockingReasons: [] });
      const enabled = await service.update(
        ATTACK_DISCOVERY,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: attackDiscovery?.settingsRevision ?? null,
        },
        SPACE,
        request
      );
      expect(enabled.outcome).toBe('updated');
      expect(harness.documents.get(`${ATTACK_DISCOVERY}-${SPACE}`)?.enabled).toBe(true);
    });
  });

  describe('endpoint analysis skill gate', () => {
    it('lists endpoint analysis when the skill is registered', async () => {
      const { workers } = await createPersistentHarness()
        .createService(agentBuilderWithSkill(true))
        .list(request, SPACE);

      expect(workers.map(({ id }) => id)).toEqual([...SYSTEM_SECURITY_WORKER_IDS]);
    });

    it('hides endpoint analysis when the registry does not have the skill', async () => {
      const harness = createPersistentHarness();
      const service = harness.createService(agentBuilderWithSkill(false));

      const { workers } = await service.list(request, SPACE);

      expect(workers.map(({ id }) => id)).toEqual([...WORKERS_WITHOUT_FORENSIC_SKILL]);
      expect(await service.get(FORENSICS, request, SPACE)).toBeUndefined();
      expect(
        await service.update(
          FORENSICS,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        )
      ).toEqual({
        outcome: 'not-found',
      });
      expect(harness.documents.has(`${FORENSICS}-${SPACE}`)).toBe(false);
    });
  });

  describe('Hunt Watch threat intel supply', () => {
    const makeThreatIntelSupply = () =>
      ({
        assertHardGate: jest.fn(async () => undefined),
        ensureSupplyForSpace: jest.fn(async () => undefined),
        teardownSupplyForSpace: jest.fn(async () => undefined),
      }) as unknown as ThreatIntelSupplyService & {
        assertHardGate: jest.Mock;
        ensureSupplyForSpace: jest.Mock;
        teardownSupplyForSpace: jest.Mock;
      };

    const makeHuntService = (
      harness: ReturnType<typeof createPersistentHarness>,
      threatIntelSupply: ThreatIntelSupplyService,
      agentFns: {
        ensureAgentForSpace?: (spaceId: string) => Promise<void>;
        requireAgentForSpace?: (spaceId: string) => Promise<void>;
      } = {}
    ) =>
      new WorkersService(
        harness.management,
        Promise.resolve(harness.managedWorkflows),
        loggingSystemMock.createLogger() as Logger,
        agentFns,
        async (_request, registration, options) => {
          await harness.install(registration.id, options);
        },
        async () => [],
        threatIntelSupply
      );

    it('returns huntSupplyPrerequisitesUnmet when the hard-gate fails', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      threatIntelSupply.assertHardGate.mockRejectedValue(
        new ThreatIntelSupplyHardGateError(['embedding_endpoint_unavailable'])
      );
      const service = makeHuntService(harness, threatIntelSupply);

      expect(
        await service.update(
          HUNT,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        )
      ).toEqual({ outcome: 'blocked', reason: 'huntSupplyPrerequisitesUnmet' });
    });

    it('returns huntSupplyReportsIndexUnmanaged when the hard-gate names a template-free reports index', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      threatIntelSupply.assertHardGate.mockRejectedValue(
        new ThreatIntelSupplyHardGateError(['reports_index_unmanaged'])
      );
      const service = makeHuntService(harness, threatIntelSupply);

      expect(
        await service.update(
          HUNT,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        )
      ).toEqual({ outcome: 'blocked', reason: 'huntSupplyReportsIndexUnmanaged' });
    });

    // A combined settings-and-enable PATCH (one Watch Save) must not persist the settings half
    // when the enable half is refused, or the operator is left with a bumped revision and a
    // Worker that still is not enabled — a state its own optimistic UI overlay cannot recover
    // from without a second, separate save.
    it('combined settings+enable PATCH: does not persist settings when the enable is blocked', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      threatIntelSupply.assertHardGate.mockRejectedValue(
        new ThreatIntelSupplyHardGateError(['embedding_endpoint_unavailable'])
      );
      const service = makeHuntService(harness, threatIntelSupply);

      const result = await service.update(
        HUNT,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );

      expect(result).toEqual({ outcome: 'blocked', reason: 'huntSupplyPrerequisitesUnmet' });
      expect(harness.documents.has(`${HUNT}-${SPACE}`)).toBe(false);
      expect(harness.install).not.toHaveBeenCalled();
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
    });

    it('does not ensure supply when the hard-gate fails', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      threatIntelSupply.assertHardGate.mockRejectedValue(
        new ThreatIntelSupplyHardGateError(['embedding_endpoint_unavailable'])
      );
      const service = makeHuntService(harness, threatIntelSupply);

      await service.update(
        HUNT,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );

      expect(threatIntelSupply.ensureSupplyForSpace).not.toHaveBeenCalled();
    });

    it('does not store the shared agent when the hard-gate fails', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      threatIntelSupply.assertHardGate.mockRejectedValue(
        new ThreatIntelSupplyHardGateError(['embedding_endpoint_unavailable'])
      );
      const requireAgentForSpace = jest.fn(async () => undefined);
      const service = makeHuntService(harness, threatIntelSupply, { requireAgentForSpace });

      const result = await service.update(
        HUNT,
        { enabled: true, settings: { serviceAccountId: 'sa-1' }, settingsRevision: null },
        SPACE,
        request
      );

      expect(result).toEqual({ outcome: 'blocked', reason: 'huntSupplyPrerequisitesUnmet' });
      expect(requireAgentForSpace).not.toHaveBeenCalled();
    });

    it('returns huntSupplyNotInstalled when TI docs are missing', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      threatIntelSupply.ensureSupplyForSpace.mockRejectedValue(
        new ThreatIntelSupplyNotInstalledError('system-security-threat-intel-ingest-feeds')
      );
      const service = makeHuntService(harness, threatIntelSupply);

      expect(
        await service.update(
          HUNT,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        )
      ).toEqual({ outcome: 'blocked', reason: 'huntSupplyNotInstalled' });
    });

    it('ensures TI supply before enabling Hunt', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply);

      await service.update(
        HUNT,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );

      expect(threatIntelSupply.ensureSupplyForSpace).toHaveBeenCalledWith(SPACE, request);
    });

    it('re-ensures TI supply after Hunt enable so a concurrent teardown can be repaired', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply);

      await service.update(
        HUNT,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );

      expect(threatIntelSupply.ensureSupplyForSpace).toHaveBeenCalledTimes(2);
      expect(threatIntelSupply.ensureSupplyForSpace).toHaveBeenNthCalledWith(1, SPACE, request);
      expect(threatIntelSupply.ensureSupplyForSpace).toHaveBeenNthCalledWith(2, SPACE, request);
    });

    it('tears down TI supply when Hunt enable fails after ensure', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply);
      harness.updateWorkflow.mockRejectedValueOnce(new Error('enable write failed'));

      await expect(
        service.update(
          HUNT,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        )
      ).rejects.toThrow('enable write failed');

      expect(threatIntelSupply.ensureSupplyForSpace).toHaveBeenCalled();
      expect(threatIntelSupply.teardownSupplyForSpace).toHaveBeenCalledWith(SPACE, request);
    });

    it('does not change TI supply when the shared agent ensure fails', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply, {
        requireAgentForSpace: async () => {
          throw new Error('agent store unavailable');
        },
      });

      await expect(
        service.update(
          HUNT,
          {
            enabled: true,
            settings: { serviceAccountId: 'sa-1' },
            settingsRevision: null,
          },
          SPACE,
          request
        )
      ).resolves.toEqual({ outcome: 'unavailable' });

      // The read-only hard gate runs first; nothing that writes supply does.
      expect(threatIntelSupply.assertHardGate).toHaveBeenCalledTimes(1);
      expect(threatIntelSupply.ensureSupplyForSpace).not.toHaveBeenCalled();
      expect(threatIntelSupply.teardownSupplyForSpace).not.toHaveBeenCalled();
      expect(harness.updateWorkflow).not.toHaveBeenCalled();
    });

    // A PATCH with enabled:true can target an ALREADY-enabled Hunt worker. If the agent
    // ensure runs after the supply ensure, its failure rolls back
    // (tears down) a supply the still-enabled Hunt worker depends on. The agent ensure must
    // run before any supply change so this failure leaves existing workflows untouched.
    it('does not tear down TI supply of an already-enabled Hunt worker when the agent ensure fails', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      let requireAgent = false;
      const service = makeHuntService(harness, threatIntelSupply, {
        requireAgentForSpace: async () => {
          if (requireAgent) throw new Error('agent store unavailable');
        },
      });

      // Enable Hunt once while the agent store is healthy, so the supply is live and
      // Hunt stays enabled.
      await service.update(
        HUNT,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );
      expect(threatIntelSupply.ensureSupplyForSpace).toHaveBeenCalled();
      threatIntelSupply.assertHardGate.mockClear();
      threatIntelSupply.ensureSupplyForSpace.mockClear();
      threatIntelSupply.teardownSupplyForSpace.mockClear();

      // PATCH enabled:true again (no settings change, so no revision needed); now the
      // agent store fails. The supply must not be re-ensured nor torn down, and Hunt
      // must stay enabled.
      requireAgent = true;
      await expect(service.update(HUNT, { enabled: true }, SPACE, request)).resolves.toEqual({
        outcome: 'unavailable',
      });

      // The read-only hard gate runs first; nothing that writes supply does.
      expect(threatIntelSupply.assertHardGate).toHaveBeenCalledTimes(1);
      expect(threatIntelSupply.ensureSupplyForSpace).not.toHaveBeenCalled();
      expect(threatIntelSupply.teardownSupplyForSpace).not.toHaveBeenCalled();
      expect(harness.documents.get(`${HUNT}-${SPACE}`)?.enabled).toBe(true);
    });

    it('does not ensure TI supply when enable is rejected for a missing service account', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply);

      expect(await service.update(HUNT, { enabled: true }, SPACE, request)).toEqual({
        outcome: 'rejected',
        what: 'a worker that is enabled without a service account',
      });
      expect(threatIntelSupply.ensureSupplyForSpace).not.toHaveBeenCalled();
    });

    it('tears down TI supply when disabling Hunt', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply);

      await service.update(
        HUNT,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );
      threatIntelSupply.teardownSupplyForSpace.mockClear();

      await service.update(HUNT, { enabled: false }, SPACE, request);

      expect(threatIntelSupply.teardownSupplyForSpace).toHaveBeenCalledWith(SPACE, request);
    });

    it('does not call TI supply when enabling a non-Hunt worker', async () => {
      const harness = createPersistentHarness();
      const threatIntelSupply = makeThreatIntelSupply();
      const service = makeHuntService(harness, threatIntelSupply);

      await service.update(
        ATTACK_DISCOVERY,
        {
          enabled: true,
          settings: { serviceAccountId: 'sa-1' },
          settingsRevision: null,
        },
        SPACE,
        request
      );

      expect(threatIntelSupply.assertHardGate).not.toHaveBeenCalled();
    });
  });

  describe('Hunt Watch threat intel supply end state with a real supply service', () => {
    const SPACE_A = 'space-a';
    const SPACE_B = 'space-b';
    const ENABLE = {
      enabled: true,
      settings: { serviceAccountId: 'sa-1' },
      settingsRevision: null,
    } as const;
    const tiOff: SupplyDocumentStates = {
      ingest: false,
      enrich: false,
      attrA: false,
      attrB: false,
    };

    interface Row {
      name: string;
      seed: SupplyDocumentStates;
      /** Space B already hunts. */
      bHunts?: boolean;
      hardGateOk?: boolean;
      /** Hunt is turned on in A first, then `operation` runs. */
      operation: 'enable' | 'disable' | 'disableWithForbiddenGlobal';
      enableWritesFail?: boolean;
      expectedResult: string;
      expectedDocs: Record<string, boolean | undefined>;
    }

    const rows: Row[] = [
      {
        name: 'enable A with B off: all supply turns on and Hunt is on',
        seed: tiOff,
        operation: 'enable',
        expectedResult: 'updated',
        expectedDocs: {
          ingest: true,
          enrich: true,
          attrA: true,
          attrB: false,
          cthA: true,
          cthB: false,
        },
      },
      {
        name: 'enable A while B hunts: globals stay on and Hunt is on in both',
        seed: { ...tiOff, ingest: true, enrich: true, attrB: true },
        bHunts: true,
        operation: 'enable',
        expectedResult: 'updated',
        expectedDocs: {
          ingest: true,
          enrich: true,
          attrA: true,
          attrB: true,
          cthA: true,
          cthB: true,
        },
      },
      {
        name: 'enable A with the hard gate blocked: nothing is written and Hunt stays off',
        seed: tiOff,
        hardGateOk: false,
        operation: 'enable',
        expectedResult: 'blocked: huntSupplyPrerequisitesUnmet',
        expectedDocs: {
          ingest: false,
          enrich: false,
          attrA: false,
          attrB: false,
          cthA: false,
          cthB: false,
        },
      },
      {
        name: 'enable A with enrich missing: nothing is left changed and Hunt stays off',
        seed: { ingest: false, attrA: false, attrB: false },
        operation: 'enable',
        expectedResult: 'blocked: huntSupplyNotInstalled',
        expectedDocs: { ingest: false, attrA: false, attrB: false, cthA: false, cthB: false },
      },
      {
        name: 'enable A when the Hunt write fails: supply is torn down again',
        seed: tiOff,
        operation: 'enable',
        enableWritesFail: true,
        expectedResult: 'throws: enable write failed',
        expectedDocs: {
          ingest: false,
          enrich: false,
          attrA: false,
          attrB: false,
          cthA: false,
          cthB: false,
        },
      },
      {
        name: 'disable A with B off: all supply and Hunt turn off',
        seed: tiOff,
        operation: 'disable',
        expectedResult: 'updated',
        expectedDocs: {
          ingest: false,
          enrich: false,
          attrA: false,
          attrB: false,
          cthA: false,
          cthB: false,
        },
      },
      {
        name: 'disable A while B hunts: only attribute-A and Hunt-A turn off',
        seed: { ...tiOff, ingest: true, enrich: true, attrB: true },
        bHunts: true,
        operation: 'disable',
        expectedResult: 'updated',
        expectedDocs: {
          ingest: true,
          enrich: true,
          attrA: false,
          attrB: true,
          cthA: false,
          cthB: true,
        },
      },
      {
        name: 'disable A when the global update is forbidden: Hunt-A is off and the disable still succeeds',
        seed: tiOff,
        operation: 'disableWithForbiddenGlobal',
        expectedResult: 'updated',
        expectedDocs: {
          ingest: true,
          enrich: true,
          attrA: false,
          attrB: false,
          cthA: false,
          cthB: false,
        },
      },
    ];

    const run = async (row: Row) => {
      const harness = createPersistentHarness();
      const huntDocument = (spaceId: string) => harness.documents.get(`${HUNT}-${spaceId}`);
      if (row.bHunts) {
        harness.documents.set(`${HUNT}-${SPACE_B}`, {
          id: `${HUNT}-${SPACE_B}`,
          enabled: true,
          values: null,
          yaml: '',
          version: 1,
        });
      }
      const fake = createKeyedSupplyStore({
        seed: row.seed,
        getHuntEnabled: (spaceId) => huntDocument(spaceId)?.enabled === true,
      });
      const supply = new ThreatIntelSupplyService({
        management: fake.management,
        managedWorkflows: Promise.resolve(fake.managedWorkflows),
        logger: loggingSystemMock.createLogger() as Logger,
        getEsClient: async () => createHardGateEsClient(row.hardGateOk !== false),
        enumerateSpaceIds: async () => ['default', SPACE_A, SPACE_B],
        getInference: () => ({ getDefaultConnector: jest.fn() }) as unknown as InferenceServerStart,
        getUiSettingsClient: () => ({ get: jest.fn() }) as unknown as IUiSettingsClient,
      });
      const service = new WorkersService(
        harness.management,
        Promise.resolve(harness.managedWorkflows),
        loggingSystemMock.createLogger() as Logger,
        {},
        async (_request, registration, options) => {
          await harness.install(registration.id, options);
        },
        async () => [],
        supply
      );

      if (row.operation !== 'enable') {
        await service.update(HUNT, ENABLE, SPACE_A, request);
      }
      if (row.operation === 'disableWithForbiddenGlobal') {
        fake.forbid('ingest');
      }
      if (row.enableWritesFail) {
        harness.updateWorkflow.mockRejectedValueOnce(new Error('enable write failed'));
      }

      const result = await (
        row.operation === 'enable'
          ? service.update(HUNT, ENABLE, SPACE_A, request)
          : service.update(HUNT, { enabled: false }, SPACE_A, request)
      ).then(
        (outcome) =>
          outcome.outcome === 'blocked' ? `blocked: ${outcome.reason}` : outcome.outcome,
        (error: Error) => `throws: ${error.message}`
      );

      return {
        result,
        docs: {
          ...fake.snapshot(),
          cthA: huntDocument(SPACE_A)?.enabled ?? false,
          cthB: huntDocument(SPACE_B)?.enabled ?? false,
        },
      };
    };

    describe.each(rows)('$name', (row) => {
      it('leaves the documents in the expected end state', async () => {
        expect((await run(row)).docs).toEqual(row.expectedDocs);
      });

      it('returns the expected result', async () => {
        expect((await run(row)).result).toEqual(row.expectedResult);
      });
    });
  });
});

describe('WorkersService Hunt index coverage', () => {
  const ACCOUNT = 'kibana/alertzero_threat_hunt';
  const noopSupply = {
    assertHardGate: jest.fn(async () => undefined),
    ensureSupplyForSpace: jest.fn(async () => undefined),
    teardownSupplyForSpace: jest.fn(async () => undefined),
  } as unknown as ThreatIntelSupplyService;

  const blockedScope = (resolution: string) => ({
    status: 'blocked',
    resolution,
    index_patterns: [],
    missing: ['logs-*'],
    report_matches: [],
    actionable_indices: [],
    window: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z' },
    row_limit: 25,
  });

  const setup = async ({ enabled = true }: { enabled?: boolean } = {}) => {
    const harness = createPersistentHarness();
    const logger = loggingSystemMock.createLogger() as Logger;
    const service = new WorkersService(
      harness.management,
      Promise.resolve(harness.managedWorkflows),
      logger,
      {},
      async (_request, registration, options) => {
        await harness.install(registration.id, options);
      },
      async () => [],
      noopSupply
    );
    await service.update(
      HUNT,
      { enabled, settings: { serviceAccountId: ACCOUNT }, settingsRevision: null },
      SPACE,
      request
    );
    const mocks = harness.management as unknown as {
      getLatestFinishedWorkflowExecution: jest.Mock;
      getStepExecution: jest.Mock;
      getWorkflowExecutions: jest.Mock;
    };
    mocks.getLatestFinishedWorkflowExecution.mockClear();
    mocks.getStepExecution.mockClear();
    return { harness, service, mocks, logger };
  };

  const huntOf = async (service: WorkersService) =>
    (await service.list(request, SPACE)).workers.find(({ id }) => id === HUNT);

  const finishedSweep = (
    mocks: { getLatestFinishedWorkflowExecution: jest.Mock; getStepExecution: jest.Mock },
    scope: unknown
  ) => {
    mocks.getLatestFinishedWorkflowExecution.mockResolvedValue({ id: 'exec-finished' });
    mocks.getStepExecution.mockResolvedValue({
      stepId: 'check_index_scope',
      startedAt: 's',
      finishedAt: '2026-10-28T10:00:00.000Z',
      output: scope,
    });
  };

  describe('degraded state', () => {
    it('is degraded with the empty-universe reason after a blocked:empty_universe sweep', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, blockedScope('blocked:empty_universe'));

      const hunt = await huntOf(service);

      expect(hunt).toMatchObject({
        state: 'degraded',
        stateReason: `The sweep at 2026-10-28 10:00 UTC running as ${ACCOUNT} could not see any index in this space's default data view`,
      });
    });

    it('says only hidden or alerts indices were found when the sweep skipped nothing else', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, {
        ...blockedScope('blocked:empty_universe'),
        missing: [],
        policy_skipped: ['.siem-signals-x'],
      });

      const hunt = await huntOf(service);

      expect(hunt).toMatchObject({
        state: 'degraded',
        stateReason: `The sweep at 2026-10-28 10:00 UTC found only hidden or alerts indices in this space's default data view, which Hunt does not search`,
      });
    });

    it('keeps the hidden-indices reason when the route supplies the now-empty universe', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, {
        ...blockedScope('blocked:empty_universe'),
        missing: [],
        policy_skipped: ['.siem-signals-x'],
      });

      const { workers } = await service.list(request, SPACE, async () => []);

      expect(workers.find(({ id }) => id === HUNT)?.stateReason).toContain(
        'found only hidden or alerts indices'
      );
    });

    it('keeps the could-not-see reason when skipped and missing entries are both present', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, {
        ...blockedScope('blocked:empty_universe'),
        missing: ['custom-1'],
        policy_skipped: ['.siem-signals-x'],
      });

      const hunt = await huntOf(service);

      expect(hunt?.stateReason).toContain('could not see any index');
    });

    it('is not degraded by a sweep that hunted with skipped names', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, {
        status: 'ok',
        resolution: 'universe',
        index_patterns: ['logs-*'],
        missing: ['custom-edr-1'],
        policy_skipped: ['.siem-signals-x'],
        report_matches: [],
        actionable_indices: [],
        window: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z' },
        row_limit: 25,
      });

      const hunt = await huntOf(service);

      expect(hunt?.state).not.toBe('degraded');
    });

    it('is degraded with the resolve reason after a blocked:discovery_failed sweep', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, blockedScope('blocked:discovery_failed'));

      const hunt = await huntOf(service);

      expect(hunt?.stateReason).toContain("could not resolve this space's default data view");
    });

    it('stays degraded when the sweep evaluated the current default data view', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, blockedScope('blocked:empty_universe'));

      const { workers } = await service.list(request, SPACE, async () => ['logs-*']);

      expect(workers.find(({ id }) => id === HUNT)?.state).toBe('degraded');
    });

    it('stays degraded after a discovery_failed sweep, which records no patterns to compare', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, { ...blockedScope('blocked:discovery_failed'), missing: [] });

      const { workers } = await service.list(request, SPACE, async () => ['logs-*']);

      expect(workers.find(({ id }) => id === HUNT)?.state).toBe('degraded');
    });

    it('is no longer degraded once the default data view changed since the blocked sweep', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, blockedScope('blocked:empty_universe'));

      const { workers } = await service.list(request, SPACE, async () => ['custom-*']);

      expect(workers.find(({ id }) => id === HUNT)?.state).toBe('ok');
    });

    it('stays ok after a sweep that resolved', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, {
        ...blockedScope('universe'),
        status: 'ok',
        index_patterns: ['logs-*'],
      });

      expect((await huntOf(service))?.state).toBe('ok');
    });

    it('reads the execution named by the finished-execution lookup', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, blockedScope('blocked:empty_universe'));
      mocks.getWorkflowExecutions.mockResolvedValue({
        results: [{ id: 'exec-skipped', status: 'skipped', startedAt: '2026-10-28T11:00:00.000Z' }],
        page: 1,
        size: 1,
        total: 1,
      });

      const hunt = await huntOf(service);

      expect(mocks.getStepExecution).toHaveBeenCalledWith(
        expect.objectContaining({ workflowExecutionId: 'exec-finished' }),
        SPACE,
        request
      );
      expect(hunt?.state).toBe('degraded');
    });

    it('keeps lastRun from the newest execution of any status', async () => {
      const { service, mocks } = await setup();
      finishedSweep(mocks, blockedScope('blocked:empty_universe'));
      mocks.getWorkflowExecutions.mockResolvedValue({
        results: [{ id: 'exec-skipped', status: 'skipped', startedAt: '2026-10-28T11:00:00.000Z' }],
        page: 1,
        size: 1,
        total: 1,
      });

      expect((await huntOf(service))?.lastRun).toBe('2026-10-28T11:00:00.000Z');
    });

    it('stays ok when the sweep read throws', async () => {
      const { service, mocks } = await setup();
      mocks.getLatestFinishedWorkflowExecution.mockRejectedValue(new Error('boom'));

      expect((await huntOf(service))?.state).toBe('ok');
    });

    it('stays paused and reads nothing when the hunt worker is disabled', async () => {
      const { service, mocks } = await setup({ enabled: false });
      finishedSweep(mocks, blockedScope('blocked:empty_universe'));

      expect((await huntOf(service))?.state).toBe('paused');
      expect(mocks.getLatestFinishedWorkflowExecution).not.toHaveBeenCalled();
    });

    it('never reads a sweep for another worker', async () => {
      const { service, mocks } = await setup();
      mocks.getLatestFinishedWorkflowExecution.mockClear();

      await service.get(TRIAGE, request, SPACE);

      expect(mocks.getLatestFinishedWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('getHuntCoverageInputs', () => {
    it('returns the workflow id and the stored account id', async () => {
      const { service } = await setup();

      await expect(service.getHuntCoverageInputs(SPACE, request)).resolves.toEqual({
        workflowId: expect.any(String),
        serviceAccountId: ACCOUNT,
      });
    });

    it('returns nulls when the hunt worker is not installed', async () => {
      const harness = createPersistentHarness();

      await expect(harness.createService().getHuntCoverageInputs(SPACE, request)).resolves.toEqual({
        workflowId: null,
        serviceAccountId: null,
      });
    });

    it('returns nulls when the status read throws', async () => {
      const { harness, service } = await setup();
      (harness.managedWorkflows.getWorkflowStatus as jest.Mock).mockRejectedValue(
        new Error('boom')
      );

      await expect(service.getHuntCoverageInputs(SPACE, request)).resolves.toEqual({
        workflowId: null,
        serviceAccountId: null,
      });
    });

    it('keeps the workflow id with a null account when the state has no template values', async () => {
      const { harness, service } = await setup();
      (harness.managedWorkflows.getInstalledWorkflowState as jest.Mock).mockResolvedValue({
        templateValues: null,
      });

      await expect(service.getHuntCoverageInputs(SPACE, request)).resolves.toEqual({
        workflowId: expect.any(String),
        serviceAccountId: null,
      });
    });

    it('keeps the workflow id with a null account when the state read throws', async () => {
      const { harness, service } = await setup();
      (harness.managedWorkflows.getInstalledWorkflowState as jest.Mock).mockRejectedValue(
        new Error('boom')
      );

      await expect(service.getHuntCoverageInputs(SPACE, request)).resolves.toEqual({
        workflowId: expect.any(String),
        serviceAccountId: null,
      });
    });

    it('never reads an execution', async () => {
      const { service, mocks } = await setup();

      await service.getHuntCoverageInputs(SPACE, request);

      expect(mocks.getStepExecution).not.toHaveBeenCalled();
    });
  });
});
