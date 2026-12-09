/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { ExecutionStatus } from '@kbn/workflows';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import { applyBudgetTier, type AiIndexBudget, type BudgetTier } from '../../common/dreaming_budget';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import { DEFAULT_TRANSCRIPT_SETTLE_MINUTES } from '../../common/step_types/dreaming_memory';
import type { AiIndexService } from '../ai_indices/service';
import type { DreamingWorkflowsApi } from './schedule';
import { attachedDreamingWorkflowIdsFor } from './schedule';
import { DreamingNotSetUpError } from './dreaming_not_set_up_error';
import { DreamingRunNothingStartedError } from './dreaming_run_nothing_started_error';
import {
  createDreamingScheduleService,
  dreamingTemplateValuesFor,
  dreamingWorkflowIdFor,
  maintenanceWorkflowIdFor,
  relationshipsBatchWorkflowIdFor,
  relationshipsWorkflowIdFor,
  shouldDream,
  shouldMaintain,
  transcriptDreamingBatchWorkflowIdFor,
  transcriptDreamingWorkflowIdFor,
  dreamingBatchWorkflowIdFor,
  dreamingBatchWorkflowPairsFor,
} from './schedule';

const SPACE = 'marketing';
const suffix = `support-${createHash('sha256').update(SPACE).digest('hex').slice(0, 16)}`;
const WORKFLOW_ID = `${CONTEXT_ENGINE_DREAMING_WORKFLOW_ID}-${suffix}`;

const dreaming = {
  enabled: true,
  schedule: { interval: '6h' },
  instructions: 'Remember what customers prefer.',
  facts: [{ type: 'preference', description: 'Something a customer wants.' }],
  entities: { nodes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }] },
  relationships: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
};

const aiIndex = (overrides: Partial<AiIndexItem> = {}): AiIndexItem => ({
  id: 'support',
  managed: false,
  dest: { type: 'index', value: 'ai-index-idx-support' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-11-01T00:00:00.000Z',
  date_modified: '2026-11-01T00:00:00.000Z',
  dreaming,
  ...overrides,
});

describe('shouldDream', () => {
  it('dreams only with dreaming on and a type to build', () => {
    expect(shouldDream(aiIndex())).toBe(true);
    expect(shouldDream(aiIndex({ dreaming: { ...dreaming, enabled: false } }))).toBe(false);
    expect(shouldDream(aiIndex({ dreaming: { enabled: true } }))).toBe(false);
    expect(shouldDream(aiIndex({ dreaming: undefined }))).toBe(false);
  });
});

describe('createDreamingScheduleService', () => {
  let client: jest.Mocked<
    Pick<
      PluginScopedManagedWorkflowsApi,
      | 'install'
      | 'uninstall'
      | 'execute'
      | 'listInstalledWorkflowStates'
      | 'getInstalledWorkflowState'
    >
  >;
  let workflowsManagement: {
    updateWorkflow: jest.Mock;
    cancelAllActiveWorkflowExecutions: jest.Mock;
    getWorkflowExecutions: jest.Mock;
    getWorkflowExecution: jest.Mock;
    getWorkflow: jest.Mock;
  };
  let aiIndexService: jest.Mocked<Pick<AiIndexService, 'addAutomation' | 'removeAutomation'>>;
  let request: KibanaRequest;

  const createService = (management: typeof workflowsManagement | undefined) =>
    createDreamingScheduleService({
      logger: loggingSystemMock.createLogger(),
      getManagedWorkflowsClient: async () => client as unknown as PluginScopedManagedWorkflowsApi,
      getWorkflowsManagement: async () => management as unknown as DreamingWorkflowsApi | undefined,
      getAiIndexService: () => aiIndexService as unknown as AiIndexService,
    });

  beforeEach(() => {
    client = {
      install: jest.fn().mockResolvedValue(undefined),
      uninstall: jest.fn().mockResolvedValue(undefined),
      execute: jest.fn(),
      listInstalledWorkflowStates: jest.fn().mockResolvedValue([]),
      getInstalledWorkflowState: jest.fn().mockResolvedValue(null),
    };
    workflowsManagement = {
      updateWorkflow: jest.fn().mockResolvedValue(undefined),
      cancelAllActiveWorkflowExecutions: jest.fn().mockResolvedValue(undefined),
      getWorkflowExecutions: jest.fn().mockResolvedValue({
        results: [],
        total: 0,
        page: 1,
        size: 1,
      }),
      getWorkflowExecution: jest.fn().mockResolvedValue({ status: ExecutionStatus.RUNNING }),
      getWorkflow: jest.fn().mockResolvedValue({ yaml: '', enabled: true }),
    };
    aiIndexService = {
      addAutomation: jest.fn().mockResolvedValue('attached'),
      removeAutomation: jest.fn().mockResolvedValue('removed'),
    };
    request = httpServerMock.createKibanaRequest();
  });

  it('lists the workflows dreaming attaches, not the transcript batch workflow', () => {
    const ids = attachedDreamingWorkflowIdsFor('support', SPACE);

    expect(ids).toContain(dreamingWorkflowIdFor('support', SPACE));
    expect(ids).toContain(maintenanceWorkflowIdFor('support', SPACE));
    expect(ids).toContain(transcriptDreamingWorkflowIdFor('support', SPACE));
    expect(ids).toContain(relationshipsWorkflowIdFor('support', SPACE));
    expect(ids).not.toContain(transcriptDreamingBatchWorkflowIdFor('support', SPACE));
  });

  it('pairs every batch workflow with its parent', () => {
    expect(dreamingBatchWorkflowPairsFor('support', SPACE)).toEqual([
      {
        parentId: dreamingWorkflowIdFor('support', SPACE),
        batchId: dreamingBatchWorkflowIdFor('support', SPACE),
      },
      {
        parentId: relationshipsWorkflowIdFor('support', SPACE),
        batchId: relationshipsBatchWorkflowIdFor('support', SPACE),
      },
      {
        parentId: transcriptDreamingWorkflowIdFor('support', SPACE),
        batchId: transcriptDreamingBatchWorkflowIdFor('support', SPACE),
      },
    ]);
  });

  it('names the workflow per AI index and space', () => {
    expect(dreamingWorkflowIdFor('support', SPACE)).toBe(WORKFLOW_ID);
    expect(dreamingWorkflowIdFor('support', 'default')).not.toBe(WORKFLOW_ID);
  });

  it('installs the workflow with the saved config as its values', async () => {
    await createService(workflowsManagement).reconcile({
      aiIndex: aiIndex(),
      spaceId: SPACE,
      request,
    });

    expect(client.install).toHaveBeenCalledWith(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, {
      spaceId: SPACE,
      workflowIdSuffix: suffix,
      values: {
        aiIndexId: 'support',
        instanceKey: suffix,
        memoriesIndex: 'ai-index-idx-support',
        intervalMinutes: 360,
        connectorId: '',
        settleMinutes: DEFAULT_TRANSCRIPT_SETTLE_MINUTES,
        instructions: 'Remember what customers prefer.',
        factTypes: dreaming.facts,
        entityTypes: dreaming.entities.nodes,
        relationshipTypes: dreaming.relationships,
        maintenanceIntervalMinutes: 1440,
        maintenanceMode: 'report',
      },
    });
  });

  it('defaults the schedule and passes the configured model', async () => {
    await createService(workflowsManagement).reconcile({
      aiIndex: aiIndex({
        dreaming: { enabled: true, connector_id: 'my-connector', facts: [{ type: 'note' }] },
      }),
      spaceId: SPACE,
      request,
    });

    expect(client.install.mock.calls[0][1].values).toEqual(
      expect.objectContaining({
        intervalMinutes: 1440,
        connectorId: 'my-connector',
        settleMinutes: DEFAULT_TRANSCRIPT_SETTLE_MINUTES,
        instructions: '',
        entityTypes: [],
        relationshipTypes: [],
      })
    );
  });

  it('passes the configured settle minutes', async () => {
    await createService(workflowsManagement).reconcile({
      aiIndex: aiIndex({
        dreaming: { enabled: true, settle_minutes: 1, facts: [{ type: 'note' }] },
      }),
      spaceId: SPACE,
      request,
    });

    expect(client.install.mock.calls[0][1].values).toEqual(
      expect.objectContaining({ settleMinutes: 1 })
    );
  });

  it('defaults settle minutes to what the transcript workflow renders when it gets none', () => {
    const values = dreamingTemplateValuesFor(
      aiIndex({ dreaming: { enabled: true, facts: [{ type: 'note' }] } }),
      { enabled: true, facts: [{ type: 'note' }] },
      SPACE
    );

    expect(values.settleMinutes).toBe(DEFAULT_TRANSCRIPT_SETTLE_MINUTES);
    expect(
      CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW.yamlTemplate({
        ...values,
        settleMinutes: undefined,
      })
    ).toContain(`settle_minutes: ${DEFAULT_TRANSCRIPT_SETTLE_MINUTES}`);
  });

  it('enables the workflow as the caller, and attaches it to the AI index', async () => {
    await createService(workflowsManagement).reconcile({
      aiIndex: aiIndex(),
      spaceId: SPACE,
      request,
    });

    expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
      WORKFLOW_ID,
      { enabled: true },
      SPACE,
      request
    );
    expect(aiIndexService.addAutomation).toHaveBeenCalledWith('support', SPACE, {
      type: 'workflow',
      value: WORKFLOW_ID,
    });
  });

  it('does not attach the workflow to a managed AI index, which takes no automations', async () => {
    await createService(workflowsManagement).reconcile({
      aiIndex: aiIndex({ managed: true }),
      spaceId: SPACE,
      request,
    });

    expect(client.install).toHaveBeenCalled();
    expect(aiIndexService.addAutomation).not.toHaveBeenCalled();
  });

  it.each([
    ['dreaming is off', { dreaming: { ...dreaming, enabled: false } }],
    ['dreaming was never configured', { dreaming: undefined }],
  ])('removes the workflow and detaches it when %s', async (_, overrides) => {
    await createService(workflowsManagement).reconcile({
      aiIndex: aiIndex(overrides),
      spaceId: SPACE,
      request,
    });

    expect(client.install).not.toHaveBeenCalled();
    expect(client.uninstall).toHaveBeenCalledWith(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, {
      spaceId: SPACE,
      workflowIdSuffix: suffix,
    });
    expect(aiIndexService.removeAutomation).toHaveBeenCalledWith('support', SPACE, {
      type: 'workflow',
      value: WORKFLOW_ID,
    });
  });

  describe('transcript dreaming', () => {
    const traceWorkflowId = `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID}-${suffix}`;

    it('installs, enables and attaches its workflow with dreaming, on the same config', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(transcriptDreamingWorkflowIdFor('support', SPACE)).toBe(traceWorkflowId);
      const [, [dreamingId, dreamingInstall], [batchId, batchInstall], [traceId, traceInstall]] =
        client.install.mock.calls;
      expect([dreamingId, batchId, traceId]).toEqual([
        CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
      ]);
      expect(batchInstall).toEqual(dreamingInstall);
      expect(traceInstall).toEqual(dreamingInstall);
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        traceWorkflowId,
        { enabled: true },
        SPACE,
        request
      );
      expect(aiIndexService.addAutomation).toHaveBeenCalledWith('support', SPACE, {
        type: 'workflow',
        value: traceWorkflowId,
      });
    });

    it('enables the batch workflow it runs each batch with, without making it an automation', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      const batchWorkflowId = transcriptDreamingBatchWorkflowIdFor('support', SPACE);
      expect(batchWorkflowId).toBe(
        `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID}-${suffix}`
      );
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        batchWorkflowId,
        { enabled: true },
        SPACE,
        request
      );
      expect(aiIndexService.addAutomation).not.toHaveBeenCalledWith('support', SPACE, {
        type: 'workflow',
        value: batchWorkflowId,
      });
    });

    it('enables the batch workflows of dreaming and relationships without making them automations', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      for (const [batchDefinitionId, batchWorkflowId] of [
        [CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID, dreamingBatchWorkflowIdFor('support', SPACE)],
        [
          CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
          relationshipsBatchWorkflowIdFor('support', SPACE),
        ],
      ]) {
        expect(batchWorkflowId).toBe(`${batchDefinitionId}-${suffix}`);
        expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
          batchWorkflowId,
          { enabled: true },
          SPACE,
          request
        );
        expect(aiIndexService.addAutomation).not.toHaveBeenCalledWith('support', SPACE, {
          type: 'workflow',
          value: batchWorkflowId,
        });
      }
    });

    it('installs and attaches the relationships workflow last, to link what dreaming wrote', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      const relationshipsWorkflowId = relationshipsWorkflowIdFor('support', SPACE);
      expect(relationshipsWorkflowId).toBe(`${CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID}-${suffix}`);
      expect(client.install.mock.calls.map(([definitionId]) => definitionId)).toEqual([
        CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
        CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
        CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
        CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
      ]);
      expect(aiIndexService.addAutomation.mock.calls.map(([, , { value }]) => value)).toEqual([
        `${CONTEXT_ENGINE_DREAMING_WORKFLOW_ID}-${suffix}`,
        traceWorkflowId,
        relationshipsWorkflowId,
      ]);
    });

    it('is installed whether or not the AI index has trace sources yet', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: aiIndex({ traces: [] }),
        spaceId: SPACE,
        request,
      });

      expect(client.install).toHaveBeenCalledWith(
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
        expect.anything()
      );
    });

    it('is removed and detached with dreaming, and with the AI index', async () => {
      const service = createService(workflowsManagement);
      await service.reconcile({
        aiIndex: aiIndex({ dreaming: { ...dreaming, enabled: false } }),
        spaceId: SPACE,
        request,
      });
      expect(client.uninstall).toHaveBeenCalledWith(
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
        {
          spaceId: SPACE,
          workflowIdSuffix: suffix,
        }
      );
      expect(aiIndexService.removeAutomation).toHaveBeenCalledWith('support', SPACE, {
        type: 'workflow',
        value: traceWorkflowId,
      });

      client.uninstall.mockClear();
      await service.remove({ aiIndexId: 'support', spaceId: SPACE, request });
      expect(client.uninstall).toHaveBeenCalledWith(
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
        {
          spaceId: SPACE,
          workflowIdSuffix: suffix,
        }
      );
    });
  });

  describe('memory maintenance', () => {
    const maintenanceWorkflowId = `${CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID}-${suffix}`;
    const maintaining = (maintenance: Record<string, unknown> = {}) =>
      aiIndex({ dreaming: { ...dreaming, maintenance: { enabled: true, ...maintenance } } });

    it('maintains only an AI index that dreams with maintenance on', () => {
      expect(shouldMaintain(maintaining())).toBe(true);
      expect(shouldMaintain(maintaining({ enabled: false }))).toBe(false);
      expect(shouldMaintain(aiIndex())).toBe(false);
      expect(
        shouldMaintain(
          aiIndex({ dreaming: { ...dreaming, enabled: false, maintenance: { enabled: true } } })
        )
      ).toBe(false);
    });

    it('installs, enables and attaches its workflow last, on its own schedule and mode', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: maintaining({ mode: 'apply', schedule: { interval: '12h' } }),
        spaceId: SPACE,
        request,
      });

      expect(maintenanceWorkflowIdFor('support', SPACE)).toBe(maintenanceWorkflowId);
      const [definitionId, install] = client.install.mock.calls[6];
      expect(definitionId).toBe(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID);
      expect(install.values).toEqual(
        expect.objectContaining({ maintenanceIntervalMinutes: 720, maintenanceMode: 'apply' })
      );
      expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
        maintenanceWorkflowId,
        { enabled: true },
        SPACE,
        request
      );
      expect(aiIndexService.addAutomation).toHaveBeenCalledWith('support', SPACE, {
        type: 'workflow',
        value: maintenanceWorkflowId,
      });
      expect(client.uninstall).not.toHaveBeenCalled();
    });

    it('is removed and detached while maintenance is off, and dreaming keeps running', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: maintaining({ enabled: false }),
        spaceId: SPACE,
        request,
      });

      expect(client.install).not.toHaveBeenCalledWith(
        CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
        expect.anything()
      );
      expect(client.install).toHaveBeenCalledWith(
        CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
        expect.anything()
      );
      expect(client.uninstall).toHaveBeenCalledWith(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID, {
        spaceId: SPACE,
        workflowIdSuffix: suffix,
      });
      expect(aiIndexService.removeAutomation).toHaveBeenCalledWith('support', SPACE, {
        type: 'workflow',
        value: maintenanceWorkflowId,
      });
    });
  });

  it('refuses to install a workflow it could not enable', async () => {
    await expect(
      createService(undefined).reconcile({ aiIndex: aiIndex(), spaceId: SPACE, request })
    ).rejects.toThrow('the workflows management plugin is not available');
    expect(client.install).not.toHaveBeenCalled();
  });

  it('removes the workflow of a deleted AI index', async () => {
    await createService(workflowsManagement).remove({
      aiIndexId: 'support',
      spaceId: SPACE,
      request,
    });

    expect(client.uninstall).toHaveBeenCalledWith(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, {
      spaceId: SPACE,
      workflowIdSuffix: suffix,
    });
    expect(aiIndexService.removeAutomation).not.toHaveBeenCalled();
  });

  it('cancels a run in progress, which blocks the uninstall, then uninstalls', async () => {
    client.uninstall
      .mockRejectedValueOnce(
        new Error(`Cannot force-delete workflow with running executions: ${WORKFLOW_ID}`)
      )
      .mockRejectedValueOnce(
        new Error(`Cannot force-delete workflow with running executions: ${WORKFLOW_ID}`)
      )
      .mockResolvedValue(undefined);

    await createService(workflowsManagement).remove({
      aiIndexId: 'support',
      spaceId: SPACE,
      request,
    });

    expect(workflowsManagement.cancelAllActiveWorkflowExecutions).toHaveBeenCalledWith(
      dreamingBatchWorkflowIdFor('support', SPACE),
      SPACE,
      request
    );
    expect(client.uninstall).toHaveBeenCalledTimes(9);
  });

  it('does not cancel runs when the uninstall fails for another reason', async () => {
    client.uninstall.mockRejectedValue(new Error('cluster unavailable'));

    await expect(
      createService(workflowsManagement).remove({ aiIndexId: 'support', spaceId: SPACE, request })
    ).rejects.toThrow('cluster unavailable');
    expect(workflowsManagement.cancelAllActiveWorkflowExecutions).not.toHaveBeenCalled();
  });

  describe('budget', () => {
    const relationshipsWorkflowId = relationshipsWorkflowIdFor('support', SPACE);
    const budgeted = (budget: AiIndexBudget) => {
      const config = applyBudgetTier(dreaming, budget as BudgetTier);
      return aiIndex({ budget, dreaming: config });
    };
    const enabledStates = () =>
      Object.fromEntries(
        workflowsManagement.updateWorkflow.mock.calls.map(([id, { enabled }]) => [id, enabled])
      );
    const installedDefinitionIds = () => client.install.mock.calls.map(([id]) => id);

    it.each([
      ['light', 48, false, false],
      ['normal', 24, true, true],
      ['heavy', 6, true, true],
    ] as const)(
      'installs %s with dreaming every %ih, relationships enabled: %s, maintenance: %s',
      async (budget, hoursEvery, relationshipsEnabled, maintains) => {
        await createService(workflowsManagement).reconcile({
          aiIndex: budgeted(budget),
          spaceId: SPACE,
          request,
        });

        const installs = new Map(client.install.mock.calls.map(([id, install]) => [id, install]));
        expect(installs.get(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID)?.values).toEqual(
          expect.objectContaining({ intervalMinutes: hoursEvery * 60 })
        );
        expect(installs.get(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID)?.values).toEqual(
          expect.objectContaining({ intervalMinutes: hoursEvery * 60 })
        );
        expect(installs.has(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID)).toBe(true);
        expect(enabledStates()[relationshipsWorkflowId]).toBe(relationshipsEnabled);
        expect(installs.has(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID)).toBe(maintains);
        expect(enabledStates()[dreamingWorkflowIdFor('support', SPACE)]).toBe(true);
        expect(enabledStates()[transcriptDreamingWorkflowIdFor('support', SPACE)]).toBe(true);
      }
    );

    it('runs maintenance in report mode with the tier sweep size and interval', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: budgeted('heavy'),
        spaceId: SPACE,
        request,
      });
      const maintenance = client.install.mock.calls.find(
        ([id]) => id === CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID
      );
      expect(maintenance?.[1].values).toEqual(
        expect.objectContaining({ maintenanceIntervalMinutes: 360, maintenanceMode: 'report' })
      );
      expect(installedDefinitionIds()).toContain(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID);
    });

    it('leaves relationships enabled again when a Light index moves to Normal', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: budgeted('normal'),
        spaceId: SPACE,
        request,
      });
      expect(enabledStates()[relationshipsWorkflowId]).toBe(true);
    });

    it('enables relationships of a Custom index on first install', async () => {
      await createService(workflowsManagement).reconcile({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });
      expect(enabledStates()[relationshipsWorkflowId]).toBe(true);
    });

    it.each([true, false])(
      'updates an installed relationships workflow of a Custom index with the enabled state it has (%s), so its schedule follows the interval',
      async (kept) => {
        client.getInstalledWorkflowState.mockImplementation(async (workflowId: string) =>
          workflowId === relationshipsWorkflowId ? ({} as never) : null
        );
        workflowsManagement.getWorkflow.mockImplementation(async (workflowId: string) => ({
          yaml: '',
          enabled: workflowId === relationshipsWorkflowId ? kept : true,
        }));
        await createService(workflowsManagement).reconcile({
          aiIndex: aiIndex({
            budget: 'custom',
            dreaming: { ...dreaming, schedule: { interval: '9h' } },
          }),
          spaceId: SPACE,
          request,
        });

        expect(client.install.mock.calls.map(([id]) => id)).toContain(
          CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID
        );
        expect(workflowsManagement.updateWorkflow).toHaveBeenCalledWith(
          relationshipsWorkflowId,
          { enabled: kept },
          SPACE,
          request
        );
        expect(enabledStates()[dreamingWorkflowIdFor('support', SPACE)]).toBe(true);
      }
    );

    it('does not list relationships as an automation of a Light index, and lists it again on Normal', async () => {
      const service = createService(workflowsManagement);
      await service.reconcile({ aiIndex: budgeted('light'), spaceId: SPACE, request });
      const relationships = { type: 'workflow', value: relationshipsWorkflowId };
      expect(aiIndexService.addAutomation).not.toHaveBeenCalledWith(
        'support',
        SPACE,
        relationships
      );
      expect(aiIndexService.removeAutomation).toHaveBeenCalledWith('support', SPACE, relationships);

      await service.reconcile({ aiIndex: budgeted('normal'), spaceId: SPACE, request });
      expect(aiIndexService.addAutomation).toHaveBeenCalledWith('support', SPACE, relationships);
    });

    it('leaves out relationships from the ids and the run of a Light index', async () => {
      const service = createService(workflowsManagement);
      const light = budgeted('light');
      expect(service.getWorkflowIds({ aiIndex: light, spaceId: SPACE })).toEqual([
        dreamingWorkflowIdFor('support', SPACE),
        transcriptDreamingWorkflowIdFor('support', SPACE),
      ]);

      client.execute.mockResolvedValue('execution-1');
      await service.run({ aiIndex: light, spaceId: SPACE, request });
      expect(client.execute.mock.calls.map(([, definitionId]) => definitionId)).toEqual([
        CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
      ]);
    });

    it('does not run a relationships workflow a Custom index has disabled', async () => {
      workflowsManagement.getWorkflow.mockResolvedValue({ yaml: '', enabled: false });
      client.execute.mockResolvedValue('execution-1');

      await createService(workflowsManagement).run({ aiIndex: aiIndex(), spaceId: SPACE, request });

      expect(client.execute.mock.calls.map(([, definitionId]) => definitionId)).toEqual([
        CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
        CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
      ]);
    });
  });

  describe('getWorkflowIds', () => {
    it('returns no ids when dreaming is off or not set up', () => {
      const service = createService(workflowsManagement);
      expect(
        service.getWorkflowIds({
          aiIndex: aiIndex({ dreaming: { enabled: false } }),
          spaceId: SPACE,
        })
      ).toEqual([]);
      expect(
        service.getWorkflowIds({
          aiIndex: aiIndex({ dreaming: { enabled: true } }),
          spaceId: SPACE,
        })
      ).toEqual([]);
    });

    it('returns attached workflow ids in display order', () => {
      const ids = createService(workflowsManagement).getWorkflowIds({
        aiIndex: aiIndex(),
        spaceId: SPACE,
      });

      expect(ids).toEqual([
        dreamingWorkflowIdFor('support', SPACE),
        transcriptDreamingWorkflowIdFor('support', SPACE),
        relationshipsWorkflowIdFor('support', SPACE),
      ]);
    });
  });

  describe('run', () => {
    it('rejects when dreaming is not set up', async () => {
      await expect(
        createService(workflowsManagement).run({
          aiIndex: aiIndex({ dreaming: { enabled: true } }),
          spaceId: SPACE,
          request,
        })
      ).rejects.toBeInstanceOf(DreamingNotSetUpError);
    });

    it('rejects when dreaming is disabled', async () => {
      await expect(
        createService(workflowsManagement).run({
          aiIndex: aiIndex({ dreaming: { ...dreaming, enabled: false } }),
          spaceId: SPACE,
          request,
        })
      ).rejects.toBeInstanceOf(DreamingNotSetUpError);
    });

    it('starts all three workflows and returns partial failures', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      const traceId = transcriptDreamingWorkflowIdFor('support', SPACE);
      const relationshipsId = relationshipsWorkflowIdFor('support', SPACE);
      client.execute
        .mockResolvedValueOnce('exec-dreaming')
        .mockRejectedValueOnce(new Error('Cannot start: running executions'))
        .mockResolvedValueOnce('exec-relationships');

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(client.execute).toHaveBeenCalledTimes(3);
      expect(result).toEqual({
        executions: [
          { workflow_id: dreamingId, execution_id: 'exec-dreaming' },
          { workflow_id: relationshipsId, execution_id: 'exec-relationships' },
        ],
        failed: [traceId],
        skipped: [],
      });
    });

    it('puts concurrency-skipped runs in skipped instead of executions', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      const traceId = transcriptDreamingWorkflowIdFor('support', SPACE);
      const relationshipsId = relationshipsWorkflowIdFor('support', SPACE);
      client.execute
        .mockResolvedValueOnce('exec-dreaming')
        .mockResolvedValueOnce('exec-trace-skipped')
        .mockResolvedValueOnce('exec-relationships');
      workflowsManagement.getWorkflowExecution.mockImplementation(async (executionId: string) =>
        executionId === 'exec-trace-skipped'
          ? { status: ExecutionStatus.SKIPPED }
          : { status: ExecutionStatus.RUNNING }
      );

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(workflowsManagement.getWorkflowExecution).toHaveBeenCalledWith(
        'exec-trace-skipped',
        SPACE,
        { request }
      );
      expect(result).toEqual({
        executions: [
          { workflow_id: dreamingId, execution_id: 'exec-dreaming' },
          { workflow_id: relationshipsId, execution_id: 'exec-relationships' },
        ],
        failed: [],
        skipped: [traceId],
      });
    });

    it('returns only skipped workflows when every workflow already has an active run', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      const traceId = transcriptDreamingWorkflowIdFor('support', SPACE);
      const relationshipsId = relationshipsWorkflowIdFor('support', SPACE);
      workflowsManagement.getWorkflowExecutions.mockResolvedValue({
        results: [{ id: 'active-exec', status: ExecutionStatus.RUNNING }],
        total: 1,
        page: 1,
        size: 1,
      });

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(client.execute).not.toHaveBeenCalled();
      expect(result).toEqual({
        executions: [],
        failed: [],
        skipped: [dreamingId, traceId, relationshipsId],
      });
    });

    it('skips a workflow with an active run without calling execute', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      const traceId = transcriptDreamingWorkflowIdFor('support', SPACE);
      const relationshipsId = relationshipsWorkflowIdFor('support', SPACE);
      workflowsManagement.getWorkflowExecutions.mockImplementation(
        async (params: { workflowId: string }) =>
          params.workflowId === traceId
            ? {
                results: [{ id: 'trace-active', status: ExecutionStatus.RUNNING }],
                total: 1,
                page: 1,
                size: 1,
              }
            : { results: [], total: 0, page: 1, size: 1 }
      );
      client.execute
        .mockResolvedValueOnce('exec-dreaming')
        .mockResolvedValueOnce('exec-relationships');

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(client.execute).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        executions: [
          { workflow_id: dreamingId, execution_id: 'exec-dreaming' },
          { workflow_id: relationshipsId, execution_id: 'exec-relationships' },
        ],
        failed: [],
        skipped: [traceId],
      });
    });

    it('still executes when the active-run lookup throws', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      workflowsManagement.getWorkflowExecutions.mockRejectedValue(new Error('lookup failed'));
      client.execute.mockResolvedValue('exec-id');

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(client.execute).toHaveBeenCalledTimes(3);
      expect(result.executions[0]).toEqual({
        workflow_id: dreamingId,
        execution_id: 'exec-id',
      });
    });

    it('throws when no workflow could be started', async () => {
      client.execute.mockRejectedValue(new Error('running executions'));

      await expect(
        createService(workflowsManagement).run({
          aiIndex: aiIndex(),
          spaceId: SPACE,
          request,
        })
      ).rejects.toBeInstanceOf(DreamingRunNothingStartedError);
    });

    it('treats an execution as started when its status cannot be read yet', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      client.execute
        .mockResolvedValueOnce('exec-dreaming')
        .mockResolvedValueOnce('exec-trace')
        .mockResolvedValueOnce('exec-relationships');
      workflowsManagement.getWorkflowExecution.mockResolvedValue(null);

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(result.executions).toHaveLength(3);
      expect(result.executions[0]).toEqual({
        workflow_id: dreamingId,
        execution_id: 'exec-dreaming',
      });
      expect(result.skipped).toEqual([]);
      expect(result.failed).toEqual([]);
    });

    it('treats an execution as started when its status lookup fails', async () => {
      const dreamingId = dreamingWorkflowIdFor('support', SPACE);
      const traceId = transcriptDreamingWorkflowIdFor('support', SPACE);
      const relationshipsId = relationshipsWorkflowIdFor('support', SPACE);
      client.execute
        .mockResolvedValueOnce('exec-dreaming')
        .mockResolvedValueOnce('exec-trace')
        .mockResolvedValueOnce('exec-relationships');
      workflowsManagement.getWorkflowExecution.mockRejectedValue(new Error('lookup failed'));

      const result = await createService(workflowsManagement).run({
        aiIndex: aiIndex(),
        spaceId: SPACE,
        request,
      });

      expect(result).toEqual({
        executions: [
          { workflow_id: dreamingId, execution_id: 'exec-dreaming' },
          { workflow_id: traceId, execution_id: 'exec-trace' },
          { workflow_id: relationshipsId, execution_id: 'exec-relationships' },
        ],
        failed: [],
        skipped: [],
      });
    });
  });

  describe('installMissingBatchWorkflows', () => {
    const state = (definitionId: string, templateValues: Record<string, unknown> | null) => ({
      workflowId: `${definitionId}-${suffix}`,
      spaceId: SPACE,
      definitionId,
      templateValues,
      documentVersion: 10,
    });
    const values = { aiIndexId: 'support', instanceKey: suffix };

    it('installs the batch workflow of each installed dreaming and relationships workflow', async () => {
      client.listInstalledWorkflowStates.mockResolvedValue([
        state(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, values),
        state(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID, values),
        state(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID, values),
        state(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID, values),
        state(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, null),
      ]);
      client.getInstalledWorkflowState.mockImplementation(async (workflowId: string) =>
        client.install.mock.calls.some(
          ([definitionId]) => `${definitionId}-${suffix}` === workflowId
        )
          ? state(workflowId, values)
          : null
      );

      await createService(workflowsManagement).installMissingBatchWorkflows();

      const options = { spaceId: SPACE, workflowIdSuffix: suffix, values };
      expect(client.install.mock.calls).toEqual([
        [CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID, options],
        [CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID, options],
      ]);
    });

    it('leaves a batch workflow that is already installed as it is', async () => {
      client.listInstalledWorkflowStates.mockResolvedValue([
        state(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, { instanceKey: suffix }),
      ]);
      client.getInstalledWorkflowState.mockResolvedValue(
        state(CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID, { instanceKey: suffix })
      );

      await createService(workflowsManagement).installMissingBatchWorkflows();

      expect(client.getInstalledWorkflowState).toHaveBeenCalledWith(
        `${CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID}-${suffix}`,
        SPACE
      );
      expect(client.install).not.toHaveBeenCalled();
    });

    it('retries the listing of installed workflows', async () => {
      client.listInstalledWorkflowStates
        .mockRejectedValueOnce(new Error('es down'))
        .mockResolvedValue([]);

      await createService(workflowsManagement).installMissingBatchWorkflows();

      expect(client.listInstalledWorkflowStates).toHaveBeenCalledTimes(2);
    });

    it('does nothing, without retrying, when Workflows is not available', async () => {
      client.listInstalledWorkflowStates.mockRejectedValue(
        new Error('Workflows is not available in this environment')
      );

      await expect(createService(workflowsManagement).installMissingBatchWorkflows()).resolves.toBe(
        'skipped'
      );

      expect(client.listInstalledWorkflowStates).toHaveBeenCalledTimes(1);
      expect(client.install).not.toHaveBeenCalled();
    });

    it('rejects when a batch install fails', async () => {
      client.listInstalledWorkflowStates.mockResolvedValue([
        state(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, { instanceKey: suffix }),
      ]);
      client.install.mockRejectedValue(new Error('boom'));

      await expect(
        createService(workflowsManagement).installMissingBatchWorkflows()
      ).rejects.toThrow('boom');
    });

    it('rejects when an install resolves without storing the batch workflow', async () => {
      client.listInstalledWorkflowStates.mockResolvedValue([
        state(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, { instanceKey: suffix }),
      ]);
      client.getInstalledWorkflowState.mockResolvedValue(null);

      await expect(
        createService(workflowsManagement).installMissingBatchWorkflows()
      ).rejects.toThrow('was not stored');
      expect(client.install).toHaveBeenCalledTimes(1);
    });
  });
});
