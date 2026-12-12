/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type { AiIndexService } from '../ai_indices/service';
import {
  createDreamingScheduleService,
  dreamingAutomationKindsOf,
  dreamingWorkflowIdFor,
  maintenanceWorkflowIdFor,
  relationshipsWorkflowIdFor,
  shouldDream,
  shouldMaintain,
  transcriptDreamingWorkflowIdFor,
  type DreamingWorkflowsApi,
} from './schedule';

const SPACE = 'default';

const aiIndex = (overrides: Partial<AiIndexItem> = {}): AiIndexItem => ({
  id: 'support',
  managed: false,
  dest: { type: 'index', value: 'ai-index-idx-support' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-11-01T00:00:00.000Z',
  date_modified: '2026-11-01T00:00:00.000Z',
  dreaming: {
    enabled: true,
    schedule: { interval: '24h' },
    facts: [{ type: 'preference' }],
    entities: { nodes: [{ type: 'customer' }] },
    maintenance: { enabled: true, schedule: { interval: '24h' } },
  },
  ...overrides,
});

describe('dreaming schedule and run settings', () => {
  let client: jest.Mocked<
    Pick<PluginScopedManagedWorkflowsApi, 'install' | 'uninstall' | 'getInstalledWorkflowState'>
  >;
  let workflowsManagement: { updateWorkflow: jest.Mock; getWorkflow: jest.Mock };
  let aiIndexService: jest.Mocked<Pick<AiIndexService, 'addAutomation' | 'removeAutomation'>>;
  let request: KibanaRequest;
  /** What is installed: workflow id to its interval and whether it is enabled. */
  let installed: Map<
    string,
    {
      intervalMinutes?: number;
      maintenanceIntervalMinutes?: number;
      enabled: boolean;
      valid?: boolean;
    }
  >;

  const service = () =>
    createDreamingScheduleService({
      logger: loggingSystemMock.createLogger(),
      getManagedWorkflowsClient: async () => client as unknown as PluginScopedManagedWorkflowsApi,
      getWorkflowsManagement: async () => workflowsManagement as unknown as DreamingWorkflowsApi,
      getAiIndexService: () => aiIndexService as unknown as AiIndexService,
    });

  const installCalls = () =>
    client.install.mock.calls.map(([definitionId, options]) => ({
      definitionId,
      values: options.values as Record<string, unknown>,
    }));
  const intervalOf = (definitionId: string) =>
    installCalls().find((call) => call.definitionId === definitionId)?.values;
  const enabledCalls = (workflowId: string) =>
    workflowsManagement.updateWorkflow.mock.calls
      .filter(([id]) => id === workflowId)
      .map(([, update]) => update);

  beforeEach(() => {
    installed = new Map();
    client = {
      install: jest.fn().mockResolvedValue(undefined),
      uninstall: jest.fn().mockResolvedValue(undefined),
      getInstalledWorkflowState: jest.fn(async (workflowId: string, _spaceId: string) => {
        const state = installed.get(workflowId);
        return state
          ? ({
              workflowId,
              spaceId: SPACE,
              definitionId: null,
              templateValues: state,
              documentVersion: 1,
            } as never)
          : null;
      }),
    };
    workflowsManagement = {
      updateWorkflow: jest.fn().mockResolvedValue(undefined),
      getWorkflow: jest.fn(async (workflowId: string) => {
        const state = installed.get(workflowId);
        return state ? { enabled: state.enabled, valid: state.valid ?? true } : null;
      }),
    };
    aiIndexService = {
      addAutomation: jest.fn().mockResolvedValue('attached'),
      removeAutomation: jest.fn().mockResolvedValue('removed'),
    };
    request = httpServerMock.createKibanaRequest();
  });

  describe('which automations an AI index runs', () => {
    it('runs dreaming, transcript dreaming, relationships and tidy up by the document intent', () => {
      expect(dreamingAutomationKindsOf(aiIndex())).toEqual([
        'dreaming',
        'transcript_dreaming',
        'relationships',
        'tidy_up',
      ]);
    });

    it('drops relationships and tidy up when their intent is off, and everything when dreaming is off', () => {
      expect(
        dreamingAutomationKindsOf(
          aiIndex({
            run_automations: { link_relationships: false },
            dreaming: { ...aiIndex().dreaming!, maintenance: { enabled: false } },
          })
        )
      ).toEqual(['dreaming', 'transcript_dreaming']);
      expect(
        dreamingAutomationKindsOf(aiIndex({ dreaming: { ...aiIndex().dreaming!, enabled: false } }))
      ).toEqual([]);
    });
  });

  it.each([
    ['dreaming on, everything on', {}, {}],
    ['relationships off', { run_automations: { link_relationships: false } }, {}],
    ['tidy up off', {}, { maintenance: { enabled: false } }],
    ['dreaming off', {}, { enabled: false }],
  ])(
    'agrees with the runtime gates on what runs: %s',
    (_name, indexOverrides, dreamingOverrides) => {
      const index = aiIndex({
        ...indexOverrides,
        dreaming: { ...aiIndex().dreaming!, ...dreamingOverrides },
      });
      const kinds = dreamingAutomationKindsOf(index);

      expect(kinds.includes('tidy_up')).toBe(shouldMaintain(index));
      expect(kinds.length > 0).toBe(shouldDream(index));
      expect(
        service()
          .getWorkflowIds({ aiIndex: index, spaceId: SPACE })
          .includes(relationshipsWorkflowIdFor('support', SPACE))
      ).toBe(kinds.includes('relationships'));
    }
  );

  it('installs each automation with its own interval, so a row change leaves the others alone', async () => {
    installed.set(transcriptDreamingWorkflowIdFor('support', SPACE), {
      intervalMinutes: 360,
      enabled: true,
    });
    installed.set(dreamingWorkflowIdFor('support', SPACE), {
      intervalMinutes: 1440,
      enabled: true,
    });

    await service().reconcile({
      aiIndex: aiIndex(),
      previous: aiIndex(),
      spaceId: SPACE,
      request,
      intervalOverrides: { relationships: '12h' },
    });

    expect(intervalOf(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID)).toMatchObject({
      intervalMinutes: 360,
    });
    expect(intervalOf(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID)).toMatchObject({
      intervalMinutes: 1440,
    });
    expect(intervalOf(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID)).toMatchObject({
      intervalMinutes: 720,
    });
  });

  it('keeps the interval and the enabled flag of an installed workflow when a save does not change them', async () => {
    const dreamingId = dreamingWorkflowIdFor('support', SPACE);
    installed.set(dreamingId, { intervalMinutes: 180, enabled: false });
    installed.set(maintenanceWorkflowIdFor('support', SPACE), {
      maintenanceIntervalMinutes: 90,
      enabled: true,
    });

    const previous = aiIndex();
    await service().reconcile({
      aiIndex: aiIndex({ dreaming: { ...previous.dreaming!, instructions: 'New instructions' } }),
      previous,
      spaceId: SPACE,
      request,
    });

    expect(intervalOf(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID)).toMatchObject({
      intervalMinutes: 180,
      instructions: 'New instructions',
    });
    expect(intervalOf(CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID)).toMatchObject({
      maintenanceIntervalMinutes: 90,
    });
    expect(enabledCalls(dreamingId)).toEqual([{ enabled: false }]);
  });

  it('applies a deprecated interval field written by the save to the workflows it sets', async () => {
    installed.set(dreamingWorkflowIdFor('support', SPACE), {
      intervalMinutes: 1440,
      enabled: true,
    });
    installed.set(relationshipsWorkflowIdFor('support', SPACE), {
      intervalMinutes: 1440,
      enabled: true,
    });

    const previous = aiIndex();
    await service().reconcile({
      aiIndex: aiIndex({ dreaming: { ...previous.dreaming!, schedule: { interval: '6h' } } }),
      previous,
      spaceId: SPACE,
      request,
    });

    expect(intervalOf(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID)).toMatchObject({ intervalMinutes: 360 });
    expect(intervalOf(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID)).toMatchObject({
      intervalMinutes: 360,
    });
  });

  it('sets every interval from the document in intent mode, which resets a Mixed Learn every', async () => {
    installed.set(transcriptDreamingWorkflowIdFor('support', SPACE), {
      intervalMinutes: 360,
      enabled: true,
    });

    await service().reconcile({
      aiIndex: aiIndex(),
      previous: aiIndex(),
      spaceId: SPACE,
      request,
      mode: 'intent',
    });

    expect(intervalOf(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID)).toMatchObject({
      intervalMinutes: 1440,
    });
  });

  it('installs a new workflow enabled, and reports it', async () => {
    const result = await service().reconcile({ aiIndex: aiIndex(), spaceId: SPACE, request });

    expect(result.installed).toHaveLength(4);
    expect(enabledCalls(dreamingWorkflowIdFor('support', SPACE))).toEqual([{ enabled: true }]);
  });

  it('installs a new workflow disabled while the AI index is paused', async () => {
    const result = await service().reconcile({
      aiIndex: aiIndex({ run_automations: { paused: true } }),
      spaceId: SPACE,
      request,
    });

    expect(enabledCalls(dreamingWorkflowIdFor('support', SPACE))).toEqual([{ enabled: false }]);
    expect(result.installed).toContain(dreamingWorkflowIdFor('support', SPACE));
  });

  it('keeps the batch workflows enabled, also while paused', async () => {
    await service().reconcile({
      aiIndex: aiIndex({ run_automations: { paused: true } }),
      spaceId: SPACE,
      request,
    });

    const batchIds = client.install.mock.calls
      .filter(
        ([definitionId]) =>
          definitionId === CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID ||
          definitionId === CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID
      )
      .map(([definitionId, options]) => `${definitionId}-${options.workflowIdSuffix}`);
    expect(batchIds).toHaveLength(2);
    for (const batchId of batchIds) {
      expect(enabledCalls(batchId)).toEqual([{ enabled: true }]);
    }
  });

  it('never enables an invalid workflow', async () => {
    const dreamingId = dreamingWorkflowIdFor('support', SPACE);
    installed.set(dreamingId, { intervalMinutes: 1440, enabled: false, valid: false });

    await service().reconcile({ aiIndex: aiIndex(), previous: aiIndex(), spaceId: SPACE, request });

    expect(enabledCalls(dreamingId)).toEqual([]);
  });

  it('backfills a batch workflow from the values its parent was installed with, so a row-edited interval survives an upgrade', async () => {
    const values = (intervalMinutes: number) => ({
      aiIndexId: 'support',
      instanceKey: 'support-key',
      intervalMinutes,
      memoriesIndex: 'idx',
      connectorId: '',
      instructions: '',
      factTypes: [],
      entityTypes: [],
      relationshipTypes: [],
    });
    const listed = [
      {
        workflowId: 'p1',
        spaceId: SPACE,
        definitionId: CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
        templateValues: values(360),
        documentVersion: 1,
      },
      {
        workflowId: 'p2',
        spaceId: SPACE,
        definitionId: CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
        templateValues: values(180),
        documentVersion: 1,
      },
    ];
    (client as unknown as { listInstalledWorkflowStates: jest.Mock }).listInstalledWorkflowStates =
      jest.fn().mockResolvedValue(listed);
    client.getInstalledWorkflowState.mockResolvedValue(null);
    client.getInstalledWorkflowState
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({} as never);

    await service().installMissingBatchWorkflows();

    const intervals = installCalls().map(({ values: v }) => v.intervalMinutes);
    expect(intervals).toEqual([360, 180]);
    expect(workflowsManagement.updateWorkflow).not.toHaveBeenCalled();
  });

  it('uninstalls relationships and tidy up with Link relationships and Tidy up off, and installs them again when on', async () => {
    const off = aiIndex({
      run_automations: { link_relationships: false },
      dreaming: { ...aiIndex().dreaming!, maintenance: { enabled: false } },
    });
    await service().reconcile({ aiIndex: off, previous: aiIndex(), spaceId: SPACE, request });

    const uninstalled = client.uninstall.mock.calls.map(([definitionId]) => definitionId);
    expect(uninstalled).toEqual(
      expect.arrayContaining([
        CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
        CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
        CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
      ])
    );
    expect(uninstalled).not.toContain(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID);

    client.install.mockClear();
    await service().reconcile({ aiIndex: aiIndex(), previous: off, spaceId: SPACE, request });
    expect(installCalls().map(({ definitionId }) => definitionId)).toEqual(
      expect.arrayContaining([
        CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
        CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
      ])
    );
  });

  it('lists no relationships workflow id while Link relationships is off', () => {
    const ids = service().getWorkflowIds({
      aiIndex: aiIndex({ run_automations: { link_relationships: false } }),
      spaceId: SPACE,
    });
    expect(ids).toEqual([
      dreamingWorkflowIdFor('support', SPACE),
      transcriptDreamingWorkflowIdFor('support', SPACE),
    ]);
  });
});
