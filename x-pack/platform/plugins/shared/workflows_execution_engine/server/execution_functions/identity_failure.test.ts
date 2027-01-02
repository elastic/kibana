/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { httpServerMock } from '@kbn/core/server/mocks';
import { getErrorSource, TaskErrorSource } from '@kbn/task-manager-plugin/server/task_running';
import { usageApiPluginMock } from '@kbn/usage-api-plugin/server/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import type { EsWorkflowExecution, EsWorkflowStepExecution } from '@kbn/workflows';
import { getEventChainContext } from '@kbn/workflows-extensions/server';
import { mockContextDependencies } from './__mock__/context_dependencies';
import {
  createFakeKibanaRequest,
  createMockLogger,
  createMockStepExecutionRepository,
  createMockWorkflowExecutionEngineConfig,
} from './execution_functions_test_utils';
import { resumeWorkflow } from './resume_workflow';
import { runWorkflow } from './run_workflow';
import { setupDependencies } from './setup_dependencies';
import { drainConcurrencyQueueSlots } from '../concurrency/concurrency_queue_drainer';
import { UNSUPPORTED_INITIATOR } from '../lib/unsupported_run_as_mode';
import { isWorkflowIdentityTaskError } from '../lib/workflow_identity_task_error';
import { WorkflowsMeteringService } from '../metering';
import { workflowsExecutionEngineMock } from '../mocks';
import { isBulkUpdaterItem } from '../repositories/data_access_layer';
import {
  createMockGetExecutionsByIdsResponse,
  createMockStepDataClient,
  createMockWorkflowDataClient,
} from '../repositories/data_access_layer/mocks';
import { StepExecutionRepository } from '../repositories/step_execution_repository';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';

jest.mock('./setup_dependencies');
jest.mock('../concurrency/concurrency_queue_drainer');

const setup = (overrides: Partial<EsWorkflowExecution> = {}) => {
  const dependencies = mockContextDependencies();
  const accounts = dependencies.coreStart.security.serviceAccounts;
  jest.spyOn(accounts, 'isEnabled').mockReturnValue(true);
  jest
    .spyOn(accounts, 'withScopedRequestForWorkload')
    .mockRejectedValue(new Error('Binding changed'));
  let execution: EsWorkflowExecution = {
    id: 'child',
    workflowId: 'workflow',
    spaceId: 'default',
    status: ExecutionStatus.RUNNING,
    isTestRun: false,
    context: { parentWorkflowInvocation: 'sync', parentWorkflowExecutionId: 'parent' },
    yaml: '',
    scopeStack: [],
    createdAt: '2026-09-22T00:00:00Z',
    startedAt: '2026-09-22T00:00:00Z',
    finishedAt: '',
    error: null,
    cancelRequested: false,
    duration: 0,
    concurrencyGroupKey: 'group',
    workflowDefinition: {
      version: '1',
      name: 'Bound child',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps: [],
      settings: { run_as: 'account-a', concurrency: { strategy: 'queue', max: 1 } },
    },
    ...overrides,
  };
  let seqNo = 1;
  const dataClient = createMockWorkflowDataClient();
  dataClient.getByIds.mockImplementation(async () => ({
    items: [{ document: execution, index: '.workflows-executions', seqNo, primaryTerm: 1 }],
    missing: [],
  }));
  dataClient.bulk.mockImplementation(async ({ items }) => {
    const item = items[0];
    if (isBulkUpdaterItem(item) || item.seqNo !== seqNo) {
      return {
        errors: true,
        items: [
          {
            id: 'child',
            index: '.workflows-executions',
            error: { type: 'version_conflict_engine_exception' },
          },
        ],
      };
    }
    execution = { ...execution, ...item.document };
    seqNo++;
    return { errors: false, items: [{ id: 'child', index: '.workflows-executions' }] };
  });
  const repository = new WorkflowExecutionRepository(dataClient);
  jest.spyOn(repository, 'tryUpdateWorkflowExecutionWithVersion');
  jest.spyOn(repository, 'getWorkflowExecutionById').mockImplementation(async () => execution);
  jest.spyOn(repository, 'updateWorkflowExecution').mockImplementation(async (update) => {
    execution = { ...execution, ...update };
    seqNo++;
  });
  const meteringService = new WorkflowsMeteringService(
    usageApiPluginMock.createSetupContract().usageReporting,
    createMockLogger()
  );
  jest.spyOn(meteringService, 'reportWorkflowExecution').mockResolvedValue(undefined);
  return {
    accounts,
    dataClient,
    setTestRun: () => {
      execution.isTestRun = true;
    },
    setStatus: (status: ExecutionStatus) => {
      execution.status = status;
    },
    params: {
      workflowRunId: 'child',
      spaceId: 'default',
      signal: new AbortController().signal,
      logger: createMockLogger(),
      config: createMockWorkflowExecutionEngineConfig(),
      fakeRequest: createFakeKibanaRequest(),
      dependencies,
      workflowsExecutionEngine: workflowsExecutionEngineMock.createStart(),
      internalResumeWorkflowExecution: jest.fn().mockResolvedValue(undefined),
      meteringService,
      workflowExecutionRepository: repository,
      stepExecutionRepository: createMockStepExecutionRepository(),
    },
  };
};

const expectedUnsupportedRunAsMessage = (mode: string) =>
  mode === 'initiator' ? UNSUPPORTED_INITIATOR : `Run as ${mode} isn't supported on this path yet.`;

describe.each([
  ['run', runWorkflow],
  ['resume', resumeWorkflow],
] as const)('%s identity failure', (_name, execute) => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(drainConcurrencyQueueSlots).mockReset();
  });

  it.each(['owner', 'initiator'] as const)(
    'fails closed on a persisted %s identity even with a service account in the definition',
    async (mode) => {
      const { params, accounts } = setup({
        effectiveIdentity: { type: 'user', mode, username: 'alice', realm: 'native' },
      });
      const message = expectedUnsupportedRunAsMessage(mode);
      await expect(execute(params)).rejects.toThrow(message);
      expect(accounts.withScopedRequestForWorkload).not.toHaveBeenCalled();
      expect(setupDependencies).not.toHaveBeenCalled();
      expect(
        await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default')
      ).toMatchObject({
        status: ExecutionStatus.FAILED,
        error: { type: 'UnsupportedRunAsModeError', message },
      });
      expect(params.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        'parent',
        'default',
        undefined
      );
    }
  );

  it.each(['owner', 'initiator'])(
    'refuses a %s snapshot without a recorded identity instead of using the task request',
    async (mode) => {
      const { params, accounts } = setup({
        workflowDefinition: {
          version: '1',
          name: 'Queued workflow',
          enabled: true,
          triggers: [],
          steps: [],
          settings: { run_as: ` ${mode.toUpperCase()} ` },
        },
      });
      await expect(execute(params)).rejects.toThrow(expectedUnsupportedRunAsMessage(mode));
      expect(accounts.withScopedRequestForWorkload).not.toHaveBeenCalled();
      expect(setupDependencies).not.toHaveBeenCalled();
    }
  );

  it('finalizes the execution and immediately wakes its parent, drains the queue and reports metering', async () => {
    const { params } = setup();
    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(params.stepExecutionRepository.markNonTerminalStepsFailed).toHaveBeenCalledWith(
      'child',
      expect.objectContaining({ type: 'ServiceAccountExecutionError' }),
      undefined
    );
    expect(params.internalResumeWorkflowExecution).toHaveBeenCalledWith(
      'parent',
      'default',
      undefined
    );
    expect(drainConcurrencyQueueSlots).toHaveBeenCalledWith(
      expect.objectContaining({ concurrencyGroupKey: 'group' })
    );
    expect(params.meteringService.reportWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.FAILED, finishedAt: expect.any(String) }),
      params.dependencies.cloudSetup
    );
    expect(setupDependencies).not.toHaveBeenCalled();
  });

  it('reports a permanent identity failure to Task Manager as a user error', async () => {
    const { params, accounts } = setup();
    const missingAccount = Boom.notFound('No service account is bound to workload workflow.');
    jest.mocked(accounts.withScopedRequestForWorkload).mockRejectedValueOnce(missingAccount);
    await expect(execute(params)).rejects.toBe(missingAccount);
    expect(getErrorSource(missingAccount)).toBe(TaskErrorSource.USER);
    expect(isWorkflowIdentityTaskError(missingAccount)).toBe(true);
    expect(params.meteringService.reportWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.FAILED }),
      params.dependencies.cloudSetup
    );
  });

  it('reports a permanent identity failure as a user error when the execution is already terminal', async () => {
    const { params, accounts } = setup();
    const rebound = Boom.forbidden(
      'The workload binding does not match the expected service account.'
    );
    jest.mocked(accounts.withScopedRequestForWorkload).mockImplementationOnce(async () => {
      await params.workflowExecutionRepository.updateWorkflowExecution({
        id: 'child',
        status: ExecutionStatus.CANCELLED,
        cancelRequested: true,
      });
      throw rebound;
    });
    await expect(execute(params)).rejects.toBe(rebound);
    expect(getErrorSource(rebound)).toBe(TaskErrorSource.USER);
  });

  it('keeps a transient identity failure a framework error', async () => {
    const { params, accounts } = setup();
    const unavailable = Boom.serverUnavailable('Token exchange unavailable.');
    jest.mocked(accounts.withScopedRequestForWorkload).mockRejectedValueOnce(unavailable);
    await expect(execute(params)).rejects.toBe(unavailable);
    expect(getErrorSource(unavailable)).toBeUndefined();
    expect(isWorkflowIdentityTaskError(unavailable)).toBe(false);
  });

  it('finalizes a waiting step that has not been refreshed before publishing failure', async () => {
    const { params } = setup();
    const step: EsWorkflowStepExecution = {
      id: 'unrefreshed-approval',
      stepId: 'approval',
      workflowRunId: 'child',
      workflowId: 'workflow',
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_INPUT,
    } as EsWorkflowStepExecution;
    await params.workflowExecutionRepository.updateWorkflowExecution({
      id: 'child',
      stepExecutionIds: [step.id],
    });
    const stepClient = createMockStepDataClient();
    stepClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
    stepClient.getByIds.mockResolvedValue(createMockGetExecutionsByIdsResponse([step]));
    stepClient.bulk.mockImplementation(async ({ items }) => {
      expect(
        params.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
      Object.assign(step, items[0].document);
      return { errors: false, items: [{ id: step.id, index: '.workflows-step-executions' }] };
    });

    await expect(
      execute({
        ...params,
        stepExecutionRepository: new StepExecutionRepository(stepClient),
      })
    ).rejects.toThrow('Binding changed');

    expect(step.status).toBe(ExecutionStatus.FAILED);
    expect(step.finishedAt).toEqual(expect.any(String));
    expect(stepClient.getByIds).toHaveBeenCalledWith([step.id], expect.any(Object));
    expect(stepClient.search).not.toHaveBeenCalled();
    expect(
      await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default')
    ).toMatchObject({ status: ExecutionStatus.FAILED });
  });

  it.each([
    'before cleanup',
    'during step write',
    'terminal during step write',
    'terminal after last conflict',
  ] as const)('cancels waiting steps when cancellation wins %s', async (when) => {
    const { params, accounts } = setup();
    const approval = {
      id: 'approval-execution',
      stepId: 'approval',
      workflowRunId: 'child',
      status: ExecutionStatus.WAITING_FOR_INPUT,
    } as EsWorkflowStepExecution;
    const completed = {
      ...approval,
      id: 'completed-step',
      status: ExecutionStatus.COMPLETED,
    };
    const failed = {
      ...approval,
      id: 'failed-step',
      status: ExecutionStatus.FAILED,
      error: { type: 'ConnectorError', message: 'Earlier failure' },
    };
    const steps = [approval, completed, failed];
    const originalTerminalSteps = structuredClone([completed, failed]);
    await params.workflowExecutionRepository.updateWorkflowExecution({
      id: 'child',
      stepExecutionIds: steps.map(({ id }) => id),
    });
    const cancel = async () =>
      params.workflowExecutionRepository.updateWorkflowExecution({
        id: 'child',
        cancelRequested: true,
        cancellationReason: 'Cancelled by the user',
        ...(when.startsWith('terminal') ? { status: ExecutionStatus.CANCELLED } : {}),
      });
    const stepClient = createMockStepDataClient();
    stepClient.getByIds.mockImplementation(async () =>
      createMockGetExecutionsByIdsResponse(structuredClone(steps))
    );
    let firstWrite = true;
    stepClient.bulk.mockImplementation(async ({ items }) => {
      if (firstWrite && (when === 'during step write' || when === 'terminal during step write')) {
        firstWrite = false;
        await cancel();
        // The stale failure write lands after cancellation has won.
        approval.status = ExecutionStatus.CANCELLED;
      }
      for (const item of items) {
        if (isBulkUpdaterItem(item)) {
          throw new Error('identity_failure test mock does not apply updater items');
        }
        const { document } = item;
        const step = steps.find(({ id }) => id === document.id);
        if (!step) throw new Error(`Missing test step ${document.id}`);
        Object.assign(step, document);
      }
      return { errors: false, items: [] };
    });
    if (when === 'terminal after last conflict') {
      let conflicts = 0;
      jest
        .mocked(params.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion)
        .mockImplementation(async () => {
          if (++conflicts === 3) await cancel();
          return false;
        });
    }
    if (when === 'before cleanup') {
      jest.mocked(accounts.withScopedRequestForWorkload).mockImplementationOnce(async () => {
        await cancel();
        throw new Error('Binding changed');
      });
    }

    await expect(
      execute({ ...params, stepExecutionRepository: new StepExecutionRepository(stepClient) })
    ).rejects.toThrow('Binding changed');

    expect(approval).toMatchObject({
      status: ExecutionStatus.CANCELLED,
      error: { type: 'WorkflowCancelled', message: 'Cancelled by the user' },
      finishedAt: expect.any(String),
    });
    expect([completed, failed]).toEqual(originalTerminalSteps);
    expect(
      await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default')
    ).toMatchObject({ status: ExecutionStatus.CANCELLED, error: null });
    expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).not.toHaveBeenCalled();
  });

  it('emits a failure event using the original request when minting fails', async () => {
    const { params } = setup();
    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).toHaveBeenCalledWith({
      triggerId: 'workflows.failed',
      request: params.fakeRequest,
      payload: expect.objectContaining({
        workflow: expect.objectContaining({ id: 'workflow' }),
        execution: expect.objectContaining({ id: 'child' }),
        error: { message: 'Binding changed' },
      }),
    });
    await execute(params);
    expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
  });

  it('preserves event-chain limits when failure occurs before runtime setup', async () => {
    const { params } = setup();
    await params.workflowExecutionRepository.updateWorkflowExecution({
      id: 'child',
      context: { event: { eventChainDepth: 3, eventChainVisitedWorkflowIds: ['upstream'] } },
    });
    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(getEventChainContext(params.fakeRequest)).toEqual({
      depth: 3,
      sourceExecutionId: 'child',
      visitedWorkflowIds: ['upstream', 'workflow'],
    });
  });

  it('still completes cleanup when failure-event dispatch throws', async () => {
    const { params } = setup();
    params.workflowsExecutionEngine.triggerEvents.emitEvent.mockRejectedValue(
      new Error('Dispatch unavailable')
    );
    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
    expect(params.internalResumeWorkflowExecution).toHaveBeenCalledTimes(1);
    expect(drainConcurrencyQueueSlots).toHaveBeenCalledTimes(1);
    expect(params.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Dispatch unavailable')
    );
  });

  it('does not emit identity-failure events for test runs', async () => {
    const { params, setTestRun } = setup();
    setTestRun();
    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).not.toHaveBeenCalled();
  });

  it('completes parent and queue cleanup immediately using the finalized execution without re-reading it', async () => {
    const { params, accounts } = setup();
    const repository = params.workflowExecutionRepository;
    const execution = await repository.getWorkflowExecutionById('child', 'default');
    const getByIdSpy = jest
      .spyOn(repository, 'getWorkflowExecutionById')
      .mockResolvedValueOnce(execution)
      .mockRejectedValueOnce(new Error('Unexpected post-execution read'));
    getByIdSpy.mockClear();

    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(getByIdSpy).toHaveBeenCalledTimes(1);
    expect(accounts.withScopedRequestForWorkload).toHaveBeenCalledTimes(1);
    expect(repository.tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledTimes(1);
    expect(repository.updateWorkflowExecution).toHaveBeenCalledTimes(1);
    expect({
      parentResumes: params.internalResumeWorkflowExecution.mock.calls,
      queueDrains: jest.mocked(drainConcurrencyQueueSlots).mock.calls,
    }).toEqual({
      parentResumes: [['parent', 'default', undefined]],
      queueDrains: [[expect.objectContaining({ concurrencyGroupKey: 'group' })]],
    });
  });

  it('keeps parent cleanup pending when wake-up and fail-closed recovery fail', async () => {
    const { params, accounts } = setup();
    const repository = params.workflowExecutionRepository;
    const read = jest.mocked(repository.getWorkflowExecutionById).getMockImplementation();
    if (!read) throw new Error('Missing test repository implementation');
    jest.mocked(repository.getWorkflowExecutionById).mockImplementation(async (id, space) => {
      if (id === 'parent') throw new Error('Parent read unavailable');
      return read(id, space);
    });
    params.internalResumeWorkflowExecution.mockRejectedValue(new Error('Wake unavailable'));
    await expect(execute(params)).rejects.toThrow('Parent read unavailable');
    expect((await read('child', 'default'))?.context?.serviceAccountFailureCleanupPending).toBe(
      true
    );
    params.internalResumeWorkflowExecution.mockResolvedValue(undefined);
    await execute(params);
    expect((await read('child', 'default'))?.context?.serviceAccountFailureCleanupPending).toBe(
      false
    );
    expect(accounts.withScopedRequestForWorkload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ExecutionStatus.COMPLETED,
    ExecutionStatus.FAILED,
    ExecutionStatus.CANCELLED,
    ExecutionStatus.SKIPPED,
  ])('does not remint or rewrite a terminal execution (%s)', async (status) => {
    const { params, accounts, setStatus } = setup();
    setStatus(status);
    await execute(params);
    expect(accounts.withScopedRequestForWorkload).not.toHaveBeenCalled();
    expect(params.workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
    expect(params.stepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();
    expect(setupDependencies).not.toHaveBeenCalled();
    expect(params.internalResumeWorkflowExecution).not.toHaveBeenCalled();
    expect(drainConcurrencyQueueSlots).not.toHaveBeenCalled();
    expect(params.meteringService.reportWorkflowExecution).not.toHaveBeenCalled();
  });

  it('does not repeat successful identity-failure cleanup on a later invocation', async () => {
    const { params } = setup();
    await expect(execute(params)).rejects.toThrow('Binding changed');
    await execute(params);
    expect(params.internalResumeWorkflowExecution).toHaveBeenCalledTimes(1);
    expect(drainConcurrencyQueueSlots).toHaveBeenCalledTimes(1);
    expect(params.meteringService.reportWorkflowExecution).toHaveBeenCalledTimes(1);
  });
  it('retries failed queue cleanup and retains the marker until it succeeds', async () => {
    const { params } = setup();
    jest.mocked(drainConcurrencyQueueSlots).mockRejectedValueOnce(new Error('ES unavailable'));
    await expect(execute(params)).rejects.toThrow('queue cleanup is still pending');
    expect(
      (await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default'))
        ?.context?.serviceAccountFailureCleanupPending
    ).toBe(true);
    await execute(params);
    expect(drainConcurrencyQueueSlots).toHaveBeenCalledTimes(2);
    expect(
      (await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default'))
        ?.context?.serviceAccountFailureCleanupPending
    ).toBe(false);
  });

  it.each(['during minting', 'during finalization'])(
    'preserves a cancellation committed %s',
    async (when) => {
      const { params, accounts } = setup();
      const cancel = async () =>
        params.workflowExecutionRepository.updateWorkflowExecution({
          id: 'child',
          status: ExecutionStatus.CANCELLED,
          cancelRequested: true,
        });
      if (when === 'during minting') {
        jest.mocked(accounts.withScopedRequestForWorkload).mockImplementationOnce(async () => {
          await cancel();
          throw new Error('Binding changed');
        });
      } else {
        jest
          .mocked(params.stepExecutionRepository.markNonTerminalStepsFailed)
          .mockImplementationOnce(cancel);
      }
      await expect(execute(params)).rejects.toThrow('Binding changed');
      expect(
        (await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default'))
          ?.status
      ).toBe(ExecutionStatus.CANCELLED);
      expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).not.toHaveBeenCalled();
    }
  );

  it('finalizes a pending cancellation instead of emitting an identity-failure event', async () => {
    const { params, accounts } = setup();
    jest.mocked(accounts.withScopedRequestForWorkload).mockImplementationOnce(async () => {
      await params.workflowExecutionRepository.updateWorkflowExecution({
        id: 'child',
        cancelRequested: true,
      });
      throw new Error('Binding changed');
    });
    await expect(execute(params)).rejects.toThrow('Binding changed');
    expect(
      (await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default'))
        ?.status
    ).toBe(ExecutionStatus.CANCELLED);
    expect(params.workflowsExecutionEngine.triggerEvents.emitEvent).not.toHaveBeenCalled();
    expect(drainConcurrencyQueueSlots).toHaveBeenCalledTimes(1);
  });

  it.each(['owner', 'initiator'] as const)(
    'refuses an unsupported stored %s user identity before selecting credentials',
    async (mode) => {
      const { params, accounts } = setup();
      await params.workflowExecutionRepository.updateWorkflowExecution({
        id: 'child',
        workflowDefinition: {
          version: '1',
          name: 'Child',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [],
          settings: { run_as: 'kibana/account-a', concurrency: { strategy: 'queue', max: 1 } },
        },
        effectiveIdentity: {
          type: 'user',
          mode,
          username: 'alice',
          realm: 'native',
        },
      });

      let caught: unknown;
      try {
        await execute(params);
      } catch (error) {
        caught = error;
      }

      const expectedMessage = expectedUnsupportedRunAsMessage(mode);
      expect(caught).toBeInstanceOf(Error);
      if (!(caught instanceof Error)) {
        throw new Error('Expected run/resume to reject with an Error');
      }
      expect(caught.message).toContain(expectedMessage);
      expect(getErrorSource(caught)).toBe(TaskErrorSource.USER);
      expect(isWorkflowIdentityTaskError(caught)).toBe(true);
      expect(accounts.withScopedRequestForWorkload).not.toHaveBeenCalled();
      expect(setupDependencies).not.toHaveBeenCalled();

      const updated = await params.workflowExecutionRepository.getWorkflowExecutionById(
        'child',
        'default'
      );
      expect(updated?.status).toBe(ExecutionStatus.FAILED);
      expect(updated?.error).toMatchObject({
        type: 'UnsupportedRunAsModeError',
        message: expect.stringContaining(expectedMessage),
      });
      expect(drainConcurrencyQueueSlots).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    {
      label: 'permanent 401 auth failure',
      authError: { statusCode: 401 },
      expectedSource: TaskErrorSource.USER,
      expectedIdentityError: true,
      expectedMessage: 'The workflow initiator credential is missing or invalid.',
    },
    {
      label: 'transient 503 outage',
      authError: { statusCode: 503 },
      expectedSource: undefined,
      expectedIdentityError: false,
      expectedMessage: 'Could not authenticate the workflow initiator. Please retry.',
    },
  ])(
    'classifies an initiator $label accurately for Task Manager and execution error reporting',
    async ({ authError, expectedSource, expectedIdentityError, expectedMessage }) => {
      const { params } = setup({
        workflowDefinition: {
          version: '1',
          name: 'Initiator workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [],
          settings: { run_as: 'initiator', concurrency: { strategy: 'queue', max: 1 } },
        },
        effectiveIdentity: {
          type: 'user',
          mode: 'initiator',
          username: 'alice',
          realm: 'native',
          profileUid: 'u_alice',
        },
      });
      const scoped = {
        asCurrentUser: {
          security: {
            authenticate: jest.fn().mockRejectedValue(authError),
          },
        },
      };
      jest
        .spyOn(params.dependencies.coreStart.elasticsearch.client, 'asScoped')
        .mockReturnValue(scoped as never);
      params.fakeRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });

      let caught: unknown;
      try {
        await execute(params);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(getErrorSource(caught as Error)).toBe(expectedSource);
      expect(isWorkflowIdentityTaskError(caught)).toBe(expectedIdentityError);
      expect(
        await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default')
      ).toMatchObject({
        status: ExecutionStatus.FAILED,
        error: {
          type: 'InitiatorExecutionError',
          message: expectedMessage,
        },
      });
    }
  );

  it('defers transient 503 initiator auth failures without failing the execution and recovers on retry', async () => {
    const { params } = setup({
      status: ExecutionStatus.PENDING,
      workflowDefinition: {
        version: '1',
        name: 'Initiator workflow',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'initiator', concurrency: { strategy: 'queue', max: 1 } },
      },
      effectiveIdentity: {
        type: 'user',
        mode: 'initiator',
        username: 'alice',
        realm: 'native',
        profileUid: 'u_alice',
      },
    });
    const authenticate = jest
      .fn()
      .mockRejectedValueOnce({ statusCode: 503 })
      .mockResolvedValueOnce({
        username: 'alice',
        enabled: true,
        authentication_realm: { name: 'native', type: 'native' },
        api_key: { id: 'key-1' },
      });
    const getApiKey = jest.fn().mockResolvedValue({
      api_keys: [
        {
          id: 'key-1',
          invalidated: false,
          username: 'alice',
          profile_uid: 'u_alice',
          realm: 'native',
        },
      ],
    });
    jest.spyOn(params.dependencies.coreStart.elasticsearch.client, 'asScoped').mockReturnValue({
      asCurrentUser: { security: { authenticate, getApiKey } },
    } as never);
    params.fakeRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });

    const deferred = await execute({ ...params, canDeferIdentityVerification: true });
    expect(deferred).toEqual({ retryIdentityVerification: true });
    expect(setupDependencies).not.toHaveBeenCalled();
    expect(drainConcurrencyQueueSlots).not.toHaveBeenCalled();
    expect(
      (await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default'))
        ?.status
    ).toBe(ExecutionStatus.PENDING);

    // Second attempt succeeds past identity verification into setupDependencies.
    const sentinel = new Error('entered-execution');
    jest.mocked(setupDependencies).mockRejectedValueOnce(sentinel);
    await expect(execute({ ...params, canDeferIdentityVerification: true })).rejects.toBe(sentinel);
    expect(setupDependencies).toHaveBeenCalledTimes(1);
  });

  it('does not defer permanent 401 initiator auth failures even when retry budget remains', async () => {
    const { params } = setup({
      status: ExecutionStatus.PENDING,
      workflowDefinition: {
        version: '1',
        name: 'Initiator workflow',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'initiator', concurrency: { strategy: 'queue', max: 1 } },
      },
      effectiveIdentity: {
        type: 'user',
        mode: 'initiator',
        username: 'alice',
        realm: 'native',
        profileUid: 'u_alice',
      },
    });
    jest.spyOn(params.dependencies.coreStart.elasticsearch.client, 'asScoped').mockReturnValue({
      asCurrentUser: {
        security: { authenticate: jest.fn().mockRejectedValue({ statusCode: 401 }) },
      },
    } as never);
    params.fakeRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });

    let caught: unknown;
    try {
      await execute({ ...params, canDeferIdentityVerification: true });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(getErrorSource(caught as Error)).toBe(TaskErrorSource.USER);
    expect(isWorkflowIdentityTaskError(caught)).toBe(true);
    expect(
      await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default')
    ).toMatchObject({
      status: ExecutionStatus.FAILED,
      error: { type: 'InitiatorExecutionError' },
    });
  });

  it('finalizes FAILED once transient 503 initiator auth retries are exhausted', async () => {
    const { params } = setup({
      status: ExecutionStatus.PENDING,
      workflowDefinition: {
        version: '1',
        name: 'Initiator workflow',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'initiator', concurrency: { strategy: 'queue', max: 1 } },
      },
      effectiveIdentity: {
        type: 'user',
        mode: 'initiator',
        username: 'alice',
        realm: 'native',
        profileUid: 'u_alice',
      },
    });
    jest.spyOn(params.dependencies.coreStart.elasticsearch.client, 'asScoped').mockReturnValue({
      asCurrentUser: {
        security: { authenticate: jest.fn().mockRejectedValue({ statusCode: 503 }) },
      },
    } as never);
    params.fakeRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });

    await execute({ ...params, canDeferIdentityVerification: false });

    expect(
      await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default')
    ).toMatchObject({
      status: ExecutionStatus.FAILED,
      error: {
        type: 'InitiatorExecutionError',
        message: 'Could not authenticate the workflow initiator. Please retry.',
      },
    });
  });

  it('defers transient 503 owner credential failures without failing the execution', async () => {
    const { params } = setup({
      status: ExecutionStatus.PENDING,
      workflowUid: 'wf-uid-1',
      workflowDefinition: {
        version: '1',
        name: 'Owner workflow',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { run_as: 'owner', concurrency: { strategy: 'queue', max: 1 } },
      },
      effectiveIdentity: {
        type: 'user',
        mode: 'owner',
        username: 'alice',
        realm: 'native',
        profileUid: 'u_alice',
        activationId: 'act-1',
      },
    });
    jest
      .spyOn(params.dependencies.coreStart.elasticsearch.client.asInternalUser, 'get')
      .mockRejectedValue(Boom.serverUnavailable('ES temporarily unavailable'));

    const deferred = await execute({ ...params, canDeferIdentityVerification: true });
    expect(deferred).toEqual({ retryIdentityVerification: true });
    expect(drainConcurrencyQueueSlots).not.toHaveBeenCalled();
    expect(
      (await params.workflowExecutionRepository.getWorkflowExecutionById('child', 'default'))
        ?.status
    ).toBe(ExecutionStatus.PENDING);
  });
});
