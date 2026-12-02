/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { ALERTZERO_ACTION_WORKFLOW_IDS } from '@kbn/workflows/managed';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { WatchWorkflowsManagementClientImpl } from './watch_workflows_management_client';

describe('WatchWorkflowsManagementClientImpl', () => {
  it('searches failed AlertZero managed executions from the last 24 hours', async () => {
    const searchExecutionsView = jest.fn().mockResolvedValue({ results: [], total: 0 });
    const client = new WatchWorkflowsManagementClientImpl({
      searchExecutionsView,
    } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
    const request = httpServerMock.createKibanaRequest();

    await client.searchFailedManagedExecutions({ page: 2, size: 100 }, 'other-space', request);

    expect(searchExecutionsView).toHaveBeenCalledWith(
      {
        request,
        statuses: [ExecutionStatus.FAILED],
        finishedAfter: 'now-24h',
        includeManagedExecutions: true,
        query: {
          bool: {
            filter: [{ term: { managedBy: 'alertzero' } }],
            must_not: [{ terms: { originManagedWorkflowId: [...ALERTZERO_ACTION_WORKFLOW_IDS] } }],
          },
        },
        sortField: 'finishedAt',
        sortOrder: 'desc',
        page: 2,
        size: 100,
      },
      'other-space'
    );
  });

  it('reads the newest execution of a workflow in any status', async () => {
    const newest = { id: 'run-2', status: ExecutionStatus.COMPLETED };
    const searchExecutionsView = jest.fn().mockResolvedValue({ results: [newest], total: 2 });
    const client = new WatchWorkflowsManagementClientImpl({
      searchExecutionsView,
    } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
    const request = httpServerMock.createKibanaRequest();

    await expect(
      client.getLatestWorkflowExecution('worker-default', 'space', request)
    ).resolves.toBe(newest);

    expect(searchExecutionsView).toHaveBeenCalledWith(
      {
        request,
        includeManagedExecutions: true,
        query: { bool: { filter: [{ term: { workflowId: 'worker-default' } }] } },
        sortField: 'createdAt',
        sortOrder: 'desc',
        page: 1,
        size: 1,
      },
      'space'
    );
  });

  it('reads the newest finished execution, never a skipped or in-progress one', async () => {
    const newest = { id: 'run-1', status: ExecutionStatus.FAILED };
    const searchExecutionsView = jest.fn().mockResolvedValue({ results: [newest], total: 1 });
    const client = new WatchWorkflowsManagementClientImpl({
      searchExecutionsView,
    } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
    const request = httpServerMock.createKibanaRequest();

    await expect(
      client.getLatestFinishedWorkflowExecution('worker-default', 'space', request)
    ).resolves.toBe(newest);

    expect(searchExecutionsView).toHaveBeenCalledWith(
      {
        request,
        includeManagedExecutions: true,
        statuses: [
          ExecutionStatus.COMPLETED,
          ExecutionStatus.FAILED,
          ExecutionStatus.CANCELLED,
          ExecutionStatus.TIMED_OUT,
        ],
        query: { bool: { filter: [{ term: { workflowId: 'worker-default' } }] } },
        sortField: 'createdAt',
        sortOrder: 'desc',
        page: 1,
        size: 1,
      },
      'space'
    );
  });

  it('returns undefined when no execution has finished', async () => {
    const searchExecutionsView = jest.fn().mockResolvedValue({ results: [], total: 0 });
    const client = new WatchWorkflowsManagementClientImpl({
      searchExecutionsView,
    } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);

    await expect(
      client.getLatestFinishedWorkflowExecution(
        'worker-default',
        'space',
        httpServerMock.createKibanaRequest()
      )
    ).resolves.toBeUndefined();
  });

  describe('getExecutionsByIds', () => {
    const setup = (results: unknown[]) => {
      const searchExecutionsView = jest.fn().mockResolvedValue({ results, total: results.length });
      const client = new WatchWorkflowsManagementClientImpl({
        searchExecutionsView,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      return { client, searchExecutionsView };
    };

    it('reads the distinct ids in one request-scoped search, managed executions included', async () => {
      const found = [{ id: 'run-1', status: ExecutionStatus.COMPLETED }];
      const { client, searchExecutionsView } = setup(found);
      const request = httpServerMock.createKibanaRequest();

      await expect(
        client.getExecutionsByIds(['run-1', 'run-2', 'run-1'], 'space', request)
      ).resolves.toBe(found);

      expect(searchExecutionsView).toHaveBeenCalledTimes(1);
      expect(searchExecutionsView).toHaveBeenCalledWith(
        {
          request,
          includeManagedExecutions: true,
          query: { ids: { values: ['run-1', 'run-2'] } },
          page: 1,
          size: 2,
        },
        'space'
      );
    });

    it('reads nothing for no ids', async () => {
      const { client, searchExecutionsView } = setup([]);

      await expect(
        client.getExecutionsByIds([], 'space', httpServerMock.createKibanaRequest())
      ).resolves.toEqual([]);
      expect(searchExecutionsView).not.toHaveBeenCalled();
    });
  });

  describe('getStepExecution', () => {
    const setup = (results: unknown[]) => {
      const searchStepExecutions = jest.fn().mockResolvedValue({ results, total: results.length });
      const client = new WatchWorkflowsManagementClientImpl({
        searchStepExecutions,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      return { client, searchStepExecutions };
    };
    const params = { workflowId: 'wf', workflowExecutionId: 'exec', stepId: 'step' };

    it('searches the one step of the one execution, returning only the fields it reads', async () => {
      const { client, searchStepExecutions } = setup([]);
      const request = httpServerMock.createKibanaRequest();
      await client.getStepExecution(params, 'space', request);
      expect(searchStepExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          request,
          workflowId: 'wf',
          stepId: 'step',
          workflowExecutionIds: ['exec'],
          includeOutput: true,
          sourceIncludes: ['stepId', 'startedAt', 'finishedAt', 'output'],
        }),
        'space'
      );
    });

    it('prefers the document that carries the output when the step id is shared', async () => {
      const { client } = setup([{ stepId: 'step' }, { stepId: 'step', output: { a: 1 } }]);
      await expect(
        client.getStepExecution(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toEqual({ stepId: 'step', output: { a: 1 } });
    });

    it('is undefined when the step has no document', async () => {
      const { client } = setup([]);
      await expect(
        client.getStepExecution(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toBeUndefined();
    });
  });

  describe('getChildExecutionId', () => {
    const setup = (results: unknown[]) => {
      const searchStepExecutions = jest.fn().mockResolvedValue({ results, total: results.length });
      const client = new WatchWorkflowsManagementClientImpl({
        searchStepExecutions,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      return { client, searchStepExecutions };
    };
    const params = {
      workflowId: 'system-security-floor-alert-triage-batch',
      workflowExecutionId: '6621e532-10f6-404a-aff0-5c7e1de3ab07',
      stepId: 'classify_alerts',
    };
    // The batch's `classify_alerts` record as captured from a real run (output left out).
    const batchClassifyRecord = {
      stepId: 'classify_alerts',
      stepType: 'workflow.execute',
      status: 'completed',
      workflowRunId: '6621e532-10f6-404a-aff0-5c7e1de3ab07',
      workflowId: 'system-security-floor-alert-triage-batch',
      state: {
        workflowId: 'system-security-alert-analysis',
        executionId: '2bdf5aae-392f-4001-9e7a-08d49694e2e3',
        startedAt: '2026-11-30T15:28:43.239Z',
        __inputRecorded: true,
      },
    };

    it('searches the workflow.execute record of the step in the one execution, reading its state', async () => {
      const { client, searchStepExecutions } = setup([]);
      const request = httpServerMock.createKibanaRequest();
      await client.getChildExecutionId(params, 'space', request);
      expect(searchStepExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          request,
          workflowId: params.workflowId,
          stepId: 'classify_alerts',
          stepType: 'workflow.execute',
          workflowExecutionIds: [params.workflowExecutionId],
          sourceIncludes: expect.arrayContaining(['state']),
        }),
        'space'
      );
    });

    it('returns the id of the child execution from the real batch record', async () => {
      const { client } = setup([batchClassifyRecord]);
      await expect(
        client.getChildExecutionId(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toBe('2bdf5aae-392f-4001-9e7a-08d49694e2e3');
    });

    it('returns the first record that has an id, skipping wrapper records', async () => {
      const { client } = setup([
        { stepId: 'classify_alerts', state: { attempt: 0 } },
        { stepId: 'classify_alerts', state: null },
        batchClassifyRecord,
      ]);
      await expect(
        client.getChildExecutionId(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toBe('2bdf5aae-392f-4001-9e7a-08d49694e2e3');
    });

    it('is undefined when there is no record', async () => {
      const { client } = setup([]);
      await expect(
        client.getChildExecutionId(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toBeUndefined();
    });

    it('is undefined for a wrapper record whose state has no execution id', async () => {
      const { client } = setup([{ stepId: 'classify_alerts', state: { attempt: 0 } }]);
      await expect(
        client.getChildExecutionId(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toBeUndefined();
    });

    it('is undefined for a record with a null state or no state', async () => {
      const { client } = setup([{ stepId: 'classify_alerts', state: null }, { stepId: 'x' }]);
      await expect(
        client.getChildExecutionId(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toBeUndefined();
    });

    it.each([[42], [null], [{ id: 'x' }], [''], [['a']]])(
      'is undefined when the execution id is not a non-empty string (%p)',
      async (executionId) => {
        const { client } = setup([{ stepId: 'classify_alerts', state: { executionId } }]);
        await expect(
          client.getChildExecutionId(params, 'space', httpServerMock.createKibanaRequest())
        ).resolves.toBeUndefined();
      }
    );
  });

  describe('getStepRecords', () => {
    const setup = (results: unknown[]) => {
      const searchStepExecutions = jest.fn().mockResolvedValue({ results, total: results.length });
      const client = new WatchWorkflowsManagementClientImpl({
        searchStepExecutions,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      return { client, searchStepExecutions };
    };
    const params = {
      workflowId: 'system-security-alert-analysis',
      workflowExecutionId: '2bdf5aae-392f-4001-9e7a-08d49694e2e3',
      stepIds: ['get_rule_metadata', 'build_host_entity'],
      sourceIncludes: ['stepId', 'stepType', 'output'],
      size: 120,
    };

    it('searches the step ids as an array within the one run, with the given fields and size', async () => {
      const { client, searchStepExecutions } = setup([]);
      const request = httpServerMock.createKibanaRequest();
      await client.getStepRecords(params, 'space', request);
      expect(searchStepExecutions).toHaveBeenCalledWith(
        {
          request,
          workflowId: 'system-security-alert-analysis',
          stepId: ['get_rule_metadata', 'build_host_entity'],
          workflowExecutionIds: ['2bdf5aae-392f-4001-9e7a-08d49694e2e3'],
          sourceIncludes: ['stepId', 'stepType', 'output'],
          page: 1,
          size: 120,
        },
        'space'
      );
    });

    it('returns every record, keeping several per step id', async () => {
      const records = [
        { stepId: 'get_rule_metadata', stepType: 'data.set', output: { a: 1 } },
        { stepId: 'get_rule_metadata', stepType: 'timeout', output: null },
        { stepId: 'build_host_entity', stepType: 'data.set', output: { b: 2 } },
      ];
      const { client } = setup(records);
      await expect(
        client.getStepRecords(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toEqual(records);
    });

    it('is empty when there are no records', async () => {
      const { client } = setup([]);
      await expect(
        client.getStepRecords(params, 'space', httpServerMock.createKibanaRequest())
      ).resolves.toEqual([]);
    });
  });

  describe('searchExecutions', () => {
    it('searchExecutions passes workflowId term, startedAfter, sort and paging to searchExecutionsView with the request', async () => {
      const page = { results: [], total: 0, page: 2, size: 50 };
      const searchExecutionsView = jest.fn().mockResolvedValue(page);
      const client = new WatchWorkflowsManagementClientImpl({
        searchExecutionsView,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      const request = httpServerMock.createKibanaRequest();

      await expect(
        client.searchExecutions(
          {
            workflowId: 'system-security-floor-alert-triage-batch',
            startedAfter: 'now-7d',
            sortOrder: 'asc',
            page: 2,
            size: 50,
          },
          'space',
          request
        )
      ).resolves.toBe(page);

      expect(searchExecutionsView).toHaveBeenCalledWith(
        {
          request,
          query: { term: { workflowId: 'system-security-floor-alert-triage-batch' } },
          startedAfter: 'now-7d',
          includeManagedExecutions: true,
          trackTotalHits: true,
          sortField: 'startedAt',
          sortOrder: 'asc',
          page: 2,
          size: 50,
        },
        'space'
      );
    });

    it('searchExecutions accepts an ISO startedAfter', async () => {
      const searchExecutionsView = jest.fn().mockResolvedValue({ results: [], total: 0 });
      const client = new WatchWorkflowsManagementClientImpl({
        searchExecutionsView,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);

      await client.searchExecutions(
        {
          workflowId: 'wf',
          startedAfter: '2026-11-13T00:00:00.000Z',
          sortOrder: 'desc',
          page: 1,
          size: 10,
        },
        'space',
        httpServerMock.createKibanaRequest()
      );

      expect(searchExecutionsView).toHaveBeenCalledWith(
        expect.objectContaining({ startedAfter: '2026-11-13T00:00:00.000Z' }),
        'space'
      );
    });

    it('searchExecutions rejects an unparseable startedAfter', async () => {
      const searchExecutionsView = jest.fn();
      const client = new WatchWorkflowsManagementClientImpl({
        searchExecutionsView,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);

      await expect(
        client.searchExecutions(
          { workflowId: 'wf', startedAfter: 'last week', sortOrder: 'desc', page: 1, size: 10 },
          'space',
          httpServerMock.createKibanaRequest()
        )
      ).rejects.toThrow(/startedAfter/);
      expect(searchExecutionsView).not.toHaveBeenCalled();
    });
  });

  describe('getStepOutputs', () => {
    const setup = (results: unknown[]) => {
      const searchStepExecutions = jest.fn().mockResolvedValue({ results, total: results.length });
      const client = new WatchWorkflowsManagementClientImpl({
        searchStepExecutions,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      return { client, searchStepExecutions };
    };

    it('getStepOutputs returns a map keyed by workflowExecutionId and omits executions without the step', async () => {
      const { client, searchStepExecutions } = setup([
        { workflowRunId: 'exec-1', stepId: 'classify_alerts', output: { a: 1 } },
        { workflowRunId: 'exec-2', stepId: 'classify_alerts', output: { b: 2 } },
      ]);
      const request = httpServerMock.createKibanaRequest();

      const outputs = await client.getStepOutputs(
        {
          workflowId: 'wf',
          stepId: 'classify_alerts',
          workflowExecutionIds: ['exec-1', 'exec-2', 'exec-3'],
          sourceIncludes: ['output.verdicts'],
        },
        'space',
        request
      );

      expect(outputs).toEqual(
        new Map([
          ['exec-1', { a: 1 }],
          ['exec-2', { b: 2 }],
        ])
      );
      expect(outputs.has('exec-3')).toBe(false);
      expect(searchStepExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          request,
          workflowId: 'wf',
          stepId: 'classify_alerts',
          workflowExecutionIds: ['exec-1', 'exec-2', 'exec-3'],
          includeOutput: true,
          sourceIncludes: ['output.verdicts', 'workflowRunId', 'stepId'],
        }),
        'space'
      );
    });

    it('getStepOutputs prefers the document that carries the output when a step id is shared', async () => {
      const { client } = setup([
        { workflowRunId: 'exec-1', stepId: 's' },
        { workflowRunId: 'exec-1', stepId: 's', output: { a: 1 } },
        { workflowRunId: 'exec-2', stepId: 's' },
      ]);

      await expect(
        client.getStepOutputs(
          { workflowId: 'wf', stepId: 's', workflowExecutionIds: ['exec-1', 'exec-2'] },
          'space',
          httpServerMock.createKibanaRequest()
        )
      ).resolves.toEqual(new Map([['exec-1', { a: 1 }]]));
    });

    it('getStepOutputs keeps the real output when the retry and fallback wrappers of the same step store output: null', async () => {
      // Shapes captured from `.workflows-step-executions` for a real batch run: a step wrapped in
      // retry + fallback has three documents under one stepId, and only the workflow.execute
      // document carries the output. The wrappers store `output: null` (not an absent field), and
      // the search returns them newest first, after the document that carries the output.
      const classifyOutput = {
        verdicts: [
          {
            alert_id: '83dde849abcf22a49bab59c39932806de892245df19ab0cfb70cf0f36bac4ed6',
            classification: 'false_positive',
            confidence_score: 0.96,
            rationale: 'Gate D: the liveness-probe service account runs /bin/sh to read /healthz.',
          },
        ],
        missing_alert_ids: [],
        true_positive_count: 0,
        false_positive_count: 1,
        inconclusive_count: 0,
      };
      const { client } = setup([
        {
          workflowRunId: '7138367b-b5b2-4e98-ad0f-b6a59f114dae',
          stepId: 'classify_alerts',
          output: classifyOutput,
        },
        {
          workflowRunId: '7138367b-b5b2-4e98-ad0f-b6a59f114dae',
          stepId: 'classify_alerts',
          output: null,
        },
        {
          workflowRunId: '7138367b-b5b2-4e98-ad0f-b6a59f114dae',
          stepId: 'classify_alerts',
          output: null,
        },
      ]);

      await expect(
        client.getStepOutputs(
          {
            workflowId: 'system-security-floor-alert-triage-batch',
            stepId: 'classify_alerts',
            workflowExecutionIds: ['7138367b-b5b2-4e98-ad0f-b6a59f114dae'],
          },
          'default',
          httpServerMock.createKibanaRequest()
        )
      ).resolves.toEqual(new Map([['7138367b-b5b2-4e98-ad0f-b6a59f114dae', classifyOutput]]));
    });

    it.each<[string, Array<{ output: unknown }>]>([
      ['last', [{ output: null }, { output: null }, { output: { a: 1 } }]],
      ['in the middle', [{ output: null }, { output: { a: 1 } }, { output: null }]],
    ])(
      'getStepOutputs keeps the real output whatever its position among output: null documents (%s)',
      async (_position, documents) => {
        const { client } = setup(
          documents.map(({ output }) => ({ workflowRunId: 'exec-1', stepId: 's', output }))
        );

        await expect(
          client.getStepOutputs(
            { workflowId: 'wf', stepId: 's', workflowExecutionIds: ['exec-1'] },
            'space',
            httpServerMock.createKibanaRequest()
          )
        ).resolves.toEqual(new Map([['exec-1', { a: 1 }]]));
      }
    );

    it('getStepOutputs omits an execution whose only documents store output: null', async () => {
      const { client } = setup([{ workflowRunId: 'exec-1', stepId: 's', output: null }]);

      const outputs = await client.getStepOutputs(
        { workflowId: 'wf', stepId: 's', workflowExecutionIds: ['exec-1'] },
        'space',
        httpServerMock.createKibanaRequest()
      );

      expect(outputs.has('exec-1')).toBe(false);
    });

    it('getStepOutputs returns an empty map for an empty id list without calling the API', async () => {
      const { client, searchStepExecutions } = setup([]);

      await expect(
        client.getStepOutputs(
          { workflowId: 'wf', stepId: 's', workflowExecutionIds: [] },
          'space',
          httpServerMock.createKibanaRequest()
        )
      ).resolves.toEqual(new Map());
      expect(searchStepExecutions).not.toHaveBeenCalled();
    });
  });

  describe('getExecutionInputs', () => {
    const setup = (execution: unknown) => {
      const getWorkflowExecution = jest.fn().mockResolvedValue(execution);
      const client = new WatchWorkflowsManagementClientImpl({
        getWorkflowExecution,
      } as unknown as NonNullable<WorkflowsServerPluginSetup['management']>);
      return { client, getWorkflowExecution };
    };

    it('getExecutionInputs returns context.inputs of the execution', async () => {
      const inputs = { rule_name: 'Rule', alert_ids: ['a1'], confidence_floor: 0.9 };
      const { client, getWorkflowExecution } = setup({ id: 'exec', context: { inputs } });
      const request = httpServerMock.createKibanaRequest();

      await expect(client.getExecutionInputs('exec', 'space', request)).resolves.toEqual(inputs);
      expect(getWorkflowExecution).toHaveBeenCalledWith('exec', 'space', {
        omitStepExecutions: true,
        includeInput: true,
        request,
      });
    });

    it('getExecutionInputs returns undefined for a null execution or when inputs is not an object', async () => {
      const request = httpServerMock.createKibanaRequest();
      const cases: unknown[] = [
        null,
        { id: 'exec' },
        { id: 'exec', context: {} },
        { id: 'exec', context: { inputs: 'text' } },
        { id: 'exec', context: { inputs: ['a'] } },
        { id: 'exec', context: { inputs: null } },
      ];
      const results = await Promise.all(
        cases.map((execution) =>
          setup(execution).client.getExecutionInputs('exec', 'space', request)
        )
      );
      expect(results).toEqual(cases.map(() => undefined));
    });
  });
});
