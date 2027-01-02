/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import {
  WorkflowExecutionInvalidStatusError,
  WorkflowExecutionNotFoundError,
  WorkflowResumeNotAppliedError,
} from '@kbn/workflows/common/errors';
import { resumeWaitingWorkflowExecution } from './resume_waiting_workflow_execution';
import { FAST_RESUME_WINDOW_MS } from '../workflow_task_manager/workflow_task_manager';

const executionId = 'exec-1';
const spaceId = 'default';
const input = { approved: false };
const previousContext = { inputs: { host: 'host-1' }, resumeInput: null };

const waitingExecution = (overrides: Partial<EsWorkflowExecution> = {}): EsWorkflowExecution =>
  ({
    id: executionId,
    spaceId,
    status: ExecutionStatus.WAITING_FOR_INPUT,
    context: previousContext,
    ...overrides,
  }) as EsWorkflowExecution;

const revision = { seqNo: 3, primaryTerm: 1 };
const createDeps = () => {
  const readExecution = jest.fn().mockResolvedValue(waitingExecution());
  return {
    readExecution,
    workflowExecutionRepository: {
      getWorkflowExecutionWithVersion: async () => {
        const execution = await readExecution();
        return execution ? { execution, ...revision } : null;
      },
      tryUpdateWorkflowExecutionWithVersion: jest.fn().mockResolvedValue(true),
      tryRevertResumeContext: jest.fn().mockResolvedValue('reverted'),
    },
    workflowTaskManager: { isResumeInProgress: jest.fn().mockResolvedValue(false) },
    internalResumeWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    assertLicensed: jest.fn().mockResolvedValue(undefined),
    assertOwnerCanResume: jest.fn().mockResolvedValue(undefined),
    resolveResumedBy: jest.fn().mockResolvedValue('analyst'),
    logger: loggingSystemMock.createLogger(),
  };
};

describe('resumeWaitingWorkflowExecution', () => {
  const request = httpServerMock.createKibanaRequest();
  const internalRequest = httpServerMock.createKibanaRequest({
    headers: { 'x-elastic-internal-origin': 'Kibana' },
  });
  const handOffError = new Error('the API key could not be granted');
  let deps: ReturnType<typeof createDeps>;

  // Runs the retry delays while the resume settles.
  const resume = async (overrides: { resumedBy?: string; fastResume?: boolean } = {}) => {
    const [response] = await Promise.all([
      resumeWaitingWorkflowExecution(deps, { executionId, spaceId, input, request, ...overrides }),
      jest.runAllTimersAsync(),
    ]);
    return response;
  };
  const resumeError = (): Promise<unknown> =>
    resume().then(
      () => {
        throw new Error('expected the resume to fail');
      },
      (error: unknown) => error
    );
  const writtenResumedAt = (): string =>
    deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0].context
      .resumedAt;

  beforeEach(() => {
    jest.useFakeTimers();
    deps = createDeps();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not store an answer after cancellation was requested', async () => {
    deps.readExecution.mockResolvedValue(waitingExecution({ cancelRequested: true }));
    await expect(resume()).rejects.toBeInstanceOf(WorkflowExecutionInvalidStatusError);
    expect(
      deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
    ).not.toHaveBeenCalled();
  });

  it('clears a stale answer before writing another response so ES cannot merge the two', async () => {
    const second = waitingExecution({ currentNodeId: 'second' });
    deps.readExecution
      .mockResolvedValueOnce({
        ...second,
        context: {
          resumeInput: { old: true },
          fastResumeUntil: Date.now() + 60_000,
          resumeInputStepExecutionId: 'first',
          resumedAt: 'earlier',
          resumeInputStepResumedAt: 'earlier',
        },
      })
      .mockResolvedValueOnce(second);
    await resume();
    const { tryUpdateWorkflowExecutionWithVersion: write } = deps.workflowExecutionRepository;
    expect(write).toHaveBeenCalledTimes(2);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Discarded stale resume input')
    );
    expect(write.mock.calls[0][0].context).toMatchObject({
      fastResumeUntil: null,
      resumeInput: null,
      resumeInputStepExecutionId: null,
      resumeInputStepResumedAt: null,
    });
    expect(write.mock.calls[1][0].context).toMatchObject({
      resumeInput: input,
      resumeInputStepExecutionId: expect.any(String),
    });
  });

  it('rejects a claim for a previous wait before writing', async () => {
    deps.readExecution.mockResolvedValue(waitingExecution({ currentNodeId: 'second' }));
    await expect(
      resumeWaitingWorkflowExecution(deps, {
        executionId,
        spaceId,
        input,
        request,
        stepExecutionId: 'first',
      })
    ).rejects.toBeInstanceOf(WorkflowExecutionInvalidStatusError);
    expect(
      deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
    ).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'does not hand off after a changed checkpoint (interactive=%s)',
    async (interactive) => {
      deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mockResolvedValue(
        false
      );
      await expect(
        resumeWaitingWorkflowExecution(deps, {
          executionId,
          spaceId,
          input,
          request: interactive ? request : undefined,
        })
      ).rejects.toBeInstanceOf(WorkflowResumeNotAppliedError);
      expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
      expect(deps.workflowExecutionRepository.tryRevertResumeContext).not.toHaveBeenCalled();
    }
  );

  describe('with a request', () => {
    it('stores the response and hands it to Task Manager', async () => {
      await expect(resume()).resolves.toEqual({ resumedBy: 'analyst' });

      expect(deps.resolveResumedBy).toHaveBeenCalledWith(request);
      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).toHaveBeenCalledWith(
        {
          id: executionId,
          context: {
            ...previousContext,
            resumeInput: input,
            resumeInputStepExecutionId: null,
            resumeInputStepResumedAt: null,
            resumedBy: 'analyst',
            resumedAt: expect.any(String),
            pendingInteractiveResume: true,
            fastResumeUntil: null,
          },
        },
        revision,
        { refresh: false }
      );
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        request,
        { isUserInteractive: true }
      );
      expect(deps.workflowExecutionRepository.tryRevertResumeContext).not.toHaveBeenCalled();
    });

    it('hands a service account run off with the approver request', async () => {
      deps.readExecution.mockResolvedValue(
        waitingExecution({ effectiveIdentity: { type: 'service_account', id: 'kibana/runner' } })
      );

      await resume();

      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        request,
        { isUserInteractive: true }
      );
    });

    it('refuses a user identity missing its workflow snapshot before writing the response', async () => {
      deps.readExecution.mockResolvedValue(
        waitingExecution({
          effectiveIdentity: { type: 'user', mode: 'owner', username: 'alice', realm: 'native' },
        })
      );

      const error = await resumeError();

      expect(error).toBeInstanceOf(WorkflowResumeNotAppliedError);
      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
      expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it.each(['owner', 'initiator'] as const)(
      'records the approver but never hands off their request for %s, even on retry',
      async (mode) => {
        const execution = waitingExecution({
          executedBy: 'starter',
          workflowDefinition: {
            version: '1',
            name: 'Approval',
            enabled: true,
            steps: [],
            triggers: [],
            settings: { run_as: mode },
          },
          effectiveIdentity: {
            type: 'user',
            mode,
            username: 'alice',
            realm: 'native',
            activationId: 'activation',
          },
        });
        deps.readExecution.mockResolvedValue(execution);
        deps.internalResumeWorkflowExecution.mockRejectedValueOnce(handOffError);
        await expect(resume()).resolves.toEqual({ resumedBy: 'analyst' });
        expect(deps.assertOwnerCanResume).toHaveBeenCalledTimes(mode === 'owner' ? 1 : 0);
        expect(
          deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
        ).toHaveBeenCalledWith(
          {
            id: executionId,
            context: expect.objectContaining({ resumedBy: 'analyst', resumeInput: input }),
          },
          revision,
          { refresh: false }
        );
        expect(deps.internalResumeWorkflowExecution.mock.calls).toEqual([
          [executionId, spaceId, undefined, undefined, { isUserInteractive: true }],
          [executionId, spaceId, undefined, undefined, { isUserInteractive: true }],
        ]);
      }
    );

    it('rejects a failed Owner preflight before writing an approval', async () => {
      deps.readExecution.mockResolvedValue(
        waitingExecution({
          workflowDefinition: {
            version: '1',
            name: 'Approval',
            enabled: true,
            steps: [],
            triggers: [],
            settings: { run_as: 'owner' },
          },
          effectiveIdentity: {
            type: 'user',
            mode: 'owner',
            username: 'alice',
            realm: 'native',
            activationId: 'old',
          },
        })
      );
      const stale = new Error('activation changed');
      deps.assertOwnerCanResume.mockRejectedValueOnce(stale);
      expect(await resumeError()).toMatchObject({ cause: stale });
      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
      expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('marks an opted-in managed execution for a fast resume and requests an immediate claim', async () => {
      deps.readExecution.mockResolvedValue(waitingExecution({ managed: true }));

      const answeredAt = Date.now();
      await resumeWaitingWorkflowExecution(deps, {
        executionId,
        spaceId,
        input,
        request: internalRequest,
        fastResume: true,
      });

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).toHaveBeenCalledWith(
        {
          id: executionId,
          context: expect.objectContaining({
            pendingInteractiveResume: true,
            fastResumeUntil: answeredAt + FAST_RESUME_WINDOW_MS,
          }),
        },
        revision,
        { refresh: false }
      );
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        internalRequest,
        { isUserInteractive: true, requestImmediateClaim: true }
      );
    });

    it('does not mark an unmanaged execution resumed from the UI for a fast resume', async () => {
      await resumeWaitingWorkflowExecution(deps, {
        executionId,
        spaceId,
        input,
        request: internalRequest,
        fastResume: true,
      });

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0]
          .context
      ).toHaveProperty('fastResumeUntil', null);
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        internalRequest,
        { isUserInteractive: true }
      );
    });

    it('does not mark a managed execution resumed from the UI unless the caller opts in', async () => {
      deps.readExecution.mockResolvedValue(waitingExecution({ managed: true }));

      await resumeWaitingWorkflowExecution(deps, {
        executionId,
        spaceId,
        input,
        request: internalRequest,
      });

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0]
          .context
      ).toHaveProperty('fastResumeUntil', null);
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        internalRequest,
        { isUserInteractive: true }
      );
    });

    it('ends the window an earlier answer opened when a new answer does not opt in', async () => {
      deps.readExecution.mockResolvedValue(
        waitingExecution({
          managed: true,
          context: { ...previousContext, fastResumeUntil: Date.now() + FAST_RESUME_WINDOW_MS },
        })
      );

      await resumeWaitingWorkflowExecution(deps, {
        executionId,
        spaceId,
        input,
        request: internalRequest,
      });

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0]
          .context
      ).toHaveProperty('fastResumeUntil', null);
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        internalRequest,
        { isUserInteractive: true }
      );
    });

    it('does not mark a managed execution resumed through the public API for a fast resume', async () => {
      deps.readExecution.mockResolvedValue(waitingExecution({ managed: true }));

      await resume({ fastResume: true });

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0]
          .context
      ).toHaveProperty('fastResumeUntil', null);
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        request,
        { isUserInteractive: true }
      );
    });

    it('records the given responder instead of resolving one', async () => {
      await expect(resume({ resumedBy: 'external_resume:step-1' })).resolves.toEqual({
        resumedBy: 'external_resume:step-1',
      });

      expect(deps.resolveResumedBy).not.toHaveBeenCalled();
    });

    it.each([
      ['the execution does not exist', null, WorkflowExecutionNotFoundError],
      [
        'the execution is not waiting for input',
        waitingExecution({ status: ExecutionStatus.RUNNING }),
        WorkflowExecutionInvalidStatusError,
      ],
      [
        'the execution already finished',
        waitingExecution({ finishedAt: '2026-10-20T00:00:00.000Z' }),
        WorkflowExecutionInvalidStatusError,
      ],
    ])('rejects without writing when %s', async (_, execution, errorClass) => {
      deps.readExecution.mockResolvedValue(execution);

      await expect(resume()).rejects.toBeInstanceOf(errorClass);

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
      expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it.each([
      ['the license check', (failure: Error) => deps.assertLicensed.mockRejectedValue(failure)],
      ['the execution read', (failure: Error) => deps.readExecution.mockRejectedValue(failure)],
    ])('reports %s failing as not applied, without writing', async (_, fail) => {
      const failure = new Error('unavailable');
      fail(failure);

      const error = await resumeError();

      expect(error).toBeInstanceOf(WorkflowResumeNotAppliedError);
      expect((error as WorkflowResumeNotAppliedError).cause).toBe(failure);
      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
    });

    it('retries a failed handoff', async () => {
      deps.internalResumeWorkflowExecution.mockRejectedValueOnce(handOffError);

      await expect(resume()).resolves.toEqual({ resumedBy: 'analyst' });

      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledTimes(2);
      expect(deps.workflowTaskManager.isResumeInProgress).not.toHaveBeenCalled();
      expect(deps.workflowExecutionRepository.tryRevertResumeContext).not.toHaveBeenCalled();
    });

    it('stops retrying once the budget is spent', async () => {
      deps.internalResumeWorkflowExecution.mockImplementation(async () => {
        // A Task Manager call that fails after a whole ES timeout.
        jest.setSystemTime(Date.now() + 5_000);
        throw handOffError;
      });

      const error = await resumeError();

      expect(error).toBeInstanceOf(WorkflowResumeNotAppliedError);
      expect((error as WorkflowResumeNotAppliedError).cause).toBe(handOffError);
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledTimes(1);
    });

    describe('when every handoff attempt fails', () => {
      beforeEach(() => {
        deps.internalResumeWorkflowExecution.mockRejectedValue(handOffError);
      });

      it('reverts the response it wrote and rejects as not applied', async () => {
        const error = await resumeError();

        expect(error).toBeInstanceOf(WorkflowResumeNotAppliedError);
        expect((error as WorkflowResumeNotAppliedError).cause).toBe(handOffError);
        expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledTimes(3);
        expect(deps.workflowExecutionRepository.tryRevertResumeContext).toHaveBeenCalledWith({
          workflowExecutionId: executionId,
          spaceId,
          resumedBy: 'analyst',
          resumedAt: writtenResumedAt(),
          previousContext,
        });
      });

      it.each(['not_pending', 'not_found'] as const)(
        'rejects as not applied when the revert finds the response %s',
        async (result) => {
          deps.workflowExecutionRepository.tryRevertResumeContext.mockResolvedValue(result);

          await expect(resume()).rejects.toBeInstanceOf(WorkflowResumeNotAppliedError);
        }
      );

      it.each(['consumed', 'in_flight'] as const)(
        'reports success when the revert finds the response %s',
        async (result) => {
          deps.workflowExecutionRepository.tryRevertResumeContext.mockResolvedValue(result);

          await expect(resume()).resolves.toEqual({ resumedBy: 'analyst' });
        }
      );

      it('reports success without reverting when a resume is already in progress', async () => {
        deps.workflowTaskManager.isResumeInProgress.mockResolvedValue(true);

        await expect(resume()).resolves.toEqual({ resumedBy: 'analyst' });

        expect(deps.workflowTaskManager.isResumeInProgress).toHaveBeenCalledWith(executionId);
        expect(deps.workflowExecutionRepository.tryRevertResumeContext).not.toHaveBeenCalled();
      });

      it('keeps the handoff error without reverting when the in-progress check fails', async () => {
        deps.workflowTaskManager.isResumeInProgress.mockRejectedValue(new Error('unreadable'));

        await expect(resume()).rejects.toBe(handOffError);

        expect(deps.workflowExecutionRepository.tryRevertResumeContext).not.toHaveBeenCalled();
      });

      it('keeps the handoff error when the response cannot be reverted', async () => {
        deps.workflowExecutionRepository.tryRevertResumeContext.mockResolvedValue('conflict');

        await expect(resume()).rejects.toBe(handOffError);
      });

      it('keeps the handoff error when the revert fails', async () => {
        deps.workflowExecutionRepository.tryRevertResumeContext.mockRejectedValue(
          new Error('cluster unavailable')
        );

        await expect(resume()).rejects.toBe(handOffError);
      });
    });

    it('reverts without handing off when the context write fails', async () => {
      const writeError = new Error('request timed out');
      deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mockRejectedValue(
        writeError
      );
      deps.workflowExecutionRepository.tryRevertResumeContext.mockResolvedValue('not_pending');

      const error = await resumeError();

      expect(error).toBeInstanceOf(WorkflowResumeNotAppliedError);
      expect((error as WorkflowResumeNotAppliedError).cause).toBe(writeError);
      expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
      expect(deps.workflowTaskManager.isResumeInProgress).not.toHaveBeenCalled();
      expect(deps.workflowExecutionRepository.tryRevertResumeContext).toHaveBeenCalled();
    });
  });

  describe('without a request', () => {
    const resumeExternally = () =>
      resumeWaitingWorkflowExecution(deps, {
        executionId,
        spaceId,
        input,
        resumedBy: 'external_resume:step-1',
      });

    it.each(['owner', 'initiator'])(
      'refuses %s from the execution definition before waking the parked task',
      async (mode) => {
        deps.readExecution.mockResolvedValue(
          waitingExecution({
            workflowDefinition: {
              name: 'Waiting workflow',
              enabled: true,
              version: '1',
              triggers: [],
              steps: [],
              settings: { run_as: mode },
            },
          })
        );

        await expect(resumeExternally()).rejects.toMatchObject({
          cause: expect.objectContaining({
            message: expect.stringContaining(
              mode === 'initiator'
                ? 'Choose Owner or a service account'
                : `Run as ${mode} isn't supported on this path yet.`
            ),
          }),
        });
        expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
        expect(
          deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
        ).not.toHaveBeenCalled();
      }
    );

    it('stores the response against the checked revision before waking the retained task', async () => {
      await expect(resumeExternally()).resolves.toEqual({ resumedBy: 'external_resume:step-1' });

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).toHaveBeenCalledWith(
        {
          id: executionId,
          context: {
            ...previousContext,
            resumeInput: input,
            resumeInputStepExecutionId: null,
            resumeInputStepResumedAt: null,
            resumedBy: 'external_resume:step-1',
            resumedAt: expect.any(String),
            pendingInteractiveResume: false,
            fastResumeUntil: null,
          },
        },
        revision,
        { refresh: false }
      );
      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined
      );
    });

    it('does not mark a managed execution for a fast resume', async () => {
      deps.readExecution.mockResolvedValue(waitingExecution({ managed: true }));

      await resumeExternally();

      expect(
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0]
          .context
      ).toHaveProperty('fastResumeUntil', null);
    });

    it.each(['reverted', 'not_pending'])(
      'releases the external claim after a failed write confirmed %s',
      async (outcome) => {
        const failure = new Error('write failed');
        deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mockRejectedValue(
          failure
        );
        deps.workflowExecutionRepository.tryRevertResumeContext.mockResolvedValue(outcome);
        await expect(resumeExternally()).rejects.toMatchObject({
          name: 'WorkflowResumeNotAppliedError',
          cause: failure,
        });
        expect(deps.workflowTaskManager.isResumeInProgress).not.toHaveBeenCalled();
        expect(deps.internalResumeWorkflowExecution).not.toHaveBeenCalled();
      }
    );

    it('preserves the external claim when the failed write cannot be reverted', async () => {
      const failure = new Error('write failed');
      deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion.mockRejectedValue(
        failure
      );
      deps.workflowExecutionRepository.tryRevertResumeContext.mockResolvedValue('conflict');
      await expect(resumeExternally()).rejects.toBe(failure);
    });

    it('neither retries nor reverts a failed handoff', async () => {
      deps.internalResumeWorkflowExecution.mockRejectedValue(handOffError);

      await expect(resumeExternally()).rejects.toBe(handOffError);

      expect(deps.internalResumeWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(deps.workflowExecutionRepository.tryRevertResumeContext).not.toHaveBeenCalled();
    });

    it('marks a failure before the write as unapplied', async () => {
      const failure = new Error('license inactive');
      deps.assertLicensed.mockRejectedValue(failure);

      await expect(resumeExternally()).rejects.toMatchObject({ cause: failure });
    });
  });
});
