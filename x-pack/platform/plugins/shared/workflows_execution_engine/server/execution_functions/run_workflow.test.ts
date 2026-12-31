/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import apm from 'elastic-apm-node';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { WORKFLOW_EXECUTION_FAILED_TRIGGER_ID } from '@kbn/workflows-extensions/server';

import { mockContextDependencies } from './__mock__/context_dependencies';
import {
  buildMockSetupDependenciesReturn,
  createFakeKibanaRequest,
  createMockLogger,
  createMockStepExecutionRepository,
  createMockWorkflowExecutionEngineConfig,
  createMockWorkflowExecutionRepository,
  createMockWorkflowRuntime,
  getExpectedWorkflowExecutionLoopCallArgs,
} from './execution_functions_test_utils';
import { runWorkflow } from './run_workflow';
import { setupDependencies } from './setup_dependencies';
import { handleQueuedWorkflowRunAtTaskStart } from '../concurrency/handle_queued_workflow_run_at_task_start';
import type { WorkflowsMeteringService } from '../metering';
import { workflowsExecutionEngineMock } from '../mocks';
import { createMockWorkflowDataClient } from '../repositories/data_access_layer/mocks';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type {
  InternalResumeWorkflowExecution,
  WorkflowsExecutionEnginePluginStart,
} from '../types';
import type { WorkflowExecutionState } from '../workflow_context_manager/workflow_execution_state';
import { workflowExecutionLoop } from '../workflow_execution_loop';

const mockGetCurrentWorkflow = jest.fn().mockResolvedValue(null);
jest.mock('@kbn/workflows', () => ({
  ...jest.requireActual('@kbn/workflows'),
  WorkflowRepository: jest.fn().mockImplementation(() => ({ getWorkflow: mockGetCurrentWorkflow })),
}));
jest.mock('./setup_dependencies');
jest.mock('../concurrency/handle_queued_workflow_run_at_task_start', () => ({
  handleQueuedWorkflowRunAtTaskStart: jest.fn().mockResolvedValue(false),
}));
jest.mock('../workflow_execution_loop', () => ({
  workflowExecutionLoop: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('elastic-apm-node', () => ({
  __esModule: true,
  default: {
    startSpan: jest.fn(),
  },
}));

const mockSetupDependencies = setupDependencies as jest.MockedFunction<typeof setupDependencies>;
const mockWorkflowExecutionLoop = workflowExecutionLoop as jest.MockedFunction<
  typeof workflowExecutionLoop
>;
const mockStartSpan = apm.startSpan as jest.Mock;

const mockWorkflowExecutionEngine = workflowsExecutionEngineMock.createStart();

const mockHandleQueuedWorkflowRunAtTaskStart =
  handleQueuedWorkflowRunAtTaskStart as jest.MockedFunction<
    typeof handleQueuedWorkflowRunAtTaskStart
  >;

describe('runWorkflow', () => {
  it.each([false, true])('finalizes identity failure (inherited: %s)', async (inherited) => {
    jest.clearAllMocks();
    const dependencies = mockContextDependencies();
    jest.spyOn(dependencies.coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(true);
    jest
      .spyOn(dependencies.coreStart.security.serviceAccounts, 'withScopedRequestForWorkload')
      .mockRejectedValue(
        new Error('The workload binding does not match the expected service account.')
      );
    const workflowExecutionRepository = new WorkflowExecutionRepository(
      createMockWorkflowDataClient()
    );
    jest.spyOn(workflowExecutionRepository, 'updateWorkflowExecution').mockResolvedValue(undefined);
    jest.spyOn(workflowExecutionRepository, 'getWorkflowExecutionById').mockResolvedValue({
      isTestRun: false,
      context: {},
      yaml: '',
      scopeStack: [],
      createdAt: '2026-09-22T00:00:00Z',
      startedAt: '2026-09-22T00:00:00Z',
      finishedAt: '',
      error: null,
      cancelRequested: false,
      duration: 0,
      id: 'run-identity-failure',
      workflowId: 'workflow',
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_INPUT,
      effectiveIdentity: inherited
        ? {
            type: 'service_account',
            id: 'account-a',
            inheritedFrom: {
              workloadId: 'root-parent',
            },
          }
        : undefined,
      workflowDefinition: {
        version: '1',
        name: 'Identity test',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: inherited ? undefined : { run_as: 'account-a' },
      },
    });
    const execution = await workflowExecutionRepository.getWorkflowExecutionById(
      'run-identity-failure',
      'default'
    );
    if (!execution) throw new Error('Missing test execution');
    jest
      .spyOn(workflowExecutionRepository, 'getWorkflowExecutionWithVersion')
      .mockResolvedValue({ execution, seqNo: 1, primaryTerm: 1 });
    jest
      .spyOn(workflowExecutionRepository, 'tryUpdateWorkflowExecutionWithVersion')
      .mockResolvedValue(true);
    const stepExecutionRepository = createMockStepExecutionRepository();
    stepExecutionRepository.markNonTerminalStepsFailed.mockImplementation(async () => {
      expect(
        workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
    });

    await expect(
      runWorkflow({
        workflowRunId: 'run-identity-failure',
        spaceId: 'default',
        signal: new AbortController().signal,
        dependencies,
        logger: createMockLogger(),
        config: createMockWorkflowExecutionEngineConfig(),
        fakeRequest: createFakeKibanaRequest(),
        workflowsExecutionEngine: mockWorkflowExecutionEngine,
        workflowExecutionRepository,
        stepExecutionRepository,
      })
    ).rejects.toThrow('expected service account');

    expect(stepExecutionRepository.markNonTerminalStepsFailed).toHaveBeenCalledWith(
      'run-identity-failure',
      expect.objectContaining({ type: 'ServiceAccountExecutionError' }),
      undefined
    );
    expect(workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.FAILED, finishedAt: expect.any(String) }),
      { seqNo: 1, primaryTerm: 1 }
    );
    expect(mockSetupDependencies).not.toHaveBeenCalled();
    expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
  });

  describe('wiring / spans / metering', () => {
    const workflowRunId = 'test-workflow-run-id';
    const spaceId = 'default';

    const mockConfig = createMockWorkflowExecutionEngineConfig();

    let dependencies: ReturnType<typeof mockContextDependencies>;
    let fakeRequest: KibanaRequest;
    let logger: Logger;
    let taskAbortController: AbortController;
    let workflowRuntime: ReturnType<typeof createMockWorkflowRuntime>;
    let workflowExecutionRepository: ReturnType<typeof createMockWorkflowExecutionRepository>;
    let stepExecutionRepository: ReturnType<typeof createMockStepExecutionRepository>;
    let mockGetWorkflowExecutionFromState: jest.Mock;
    let mockLoadSecrets: jest.Mock;
    const recordedSpans: Array<{ end: jest.Mock; setOutcome: jest.Mock }> = [];

    const defaultRunningExecution = () => ({
      id: workflowRunId,
      workflowId: 'wf',
      spaceId,
      status: ExecutionStatus.RUNNING,
      isTestRun: false,
      workflowDefinition: { name: 'Test Workflow', steps: [] },
      triggeredBy: 'manual' as const,
    });

    const runWorkflowWithDefaults = (overrides?: {
      inlineExecution?: boolean;
      canDeferIdentityVerification?: boolean;
      meteringService?: WorkflowsMeteringService;
      workflowsExecutionEngine?: WorkflowsExecutionEnginePluginStart;
      internalResumeWorkflowExecution?: InternalResumeWorkflowExecution;
    }) =>
      runWorkflow({
        workflowRunId,
        spaceId,
        signal: taskAbortController.signal,
        inlineExecution: overrides?.inlineExecution,
        canDeferIdentityVerification: overrides?.canDeferIdentityVerification,
        logger,
        config: mockConfig,
        fakeRequest,
        dependencies,
        workflowsExecutionEngine:
          overrides?.workflowsExecutionEngine ?? mockWorkflowExecutionEngine,
        meteringService: overrides?.meteringService,
        internalResumeWorkflowExecution: overrides?.internalResumeWorkflowExecution,
        workflowExecutionRepository: workflowExecutionRepository as any,
        stepExecutionRepository,
      });

    beforeEach(() => {
      jest.clearAllMocks();
      recordedSpans.length = 0;
      mockWorkflowExecutionEngine.triggerEvents.isEnabled = true;

      mockStartSpan.mockImplementation(() => {
        const span = { end: jest.fn(), setOutcome: jest.fn() };
        recordedSpans.push(span);
        return span;
      });

      dependencies = mockContextDependencies();
      fakeRequest = createFakeKibanaRequest();
      logger = createMockLogger();
      taskAbortController = new AbortController();

      workflowRuntime = createMockWorkflowRuntime();
      workflowExecutionRepository = createMockWorkflowExecutionRepository();
      stepExecutionRepository = createMockStepExecutionRepository();

      mockGetWorkflowExecutionFromState = jest.fn().mockImplementation(defaultRunningExecution);
      mockLoadSecrets = jest.fn().mockResolvedValue(true);

      mockSetupDependencies.mockResolvedValue({
        ...buildMockSetupDependenciesReturn({
          workflowRuntime,
          workflowExecutionRepository,
          loadSecrets: mockLoadSecrets,
        }),
        workflowExecutionState: {
          getWorkflowExecution: mockGetWorkflowExecutionFromState,
          getLastFailedStepContext: jest.fn(),
        } as unknown as WorkflowExecutionState,
      });

      mockWorkflowExecutionLoop.mockResolvedValue(undefined);
    });

    describe('current workflow access', () => {
      describe('promoted Owner tasks', () => {
        const owner = {
          username: 'alice',
          realm: 'native',
          profile_uid: 'u_alice',
        };
        const current = {
          workflowUid: 'lifetime',
          spaceId,
          enabled: true,
          definition: {
            name: 'Saved',
            steps: [],
            settings: { run_as: 'owner' },
          },
          owner_id: owner.profile_uid,
          run_as_owner: owner,
          run_as_activation_id: 'activation',
        };
        const atSpace = jest.fn();
        const authenticate = jest.fn();
        const update = jest.fn();
        const setupOwner = (admittedProfileUid?: string) => {
          const execution = {
            ...defaultRunningExecution(),
            workflowUid: current.workflowUid,
            workflowDefinition: current.definition,
            effectiveIdentity: {
              type: 'user',
              mode: 'owner',
              username: 'alice',
              realm: 'native',
              profileUid: 'u_alice',
              activationId: 'activation',
            },
            admittedProfileUid,
          };
          fakeRequest = httpServerMock.createKibanaRequest();
          const authz = securityMock.createStart().authz;
          atSpace.mockResolvedValue({ hasPrivilegeUids: [owner.profile_uid] });
          authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
          Object.assign(dependencies, { authz });
          const scoped = elasticsearchServiceMock.createScopedClusterClient();
          authenticate.mockResolvedValue({
            username: owner.username,
            enabled: true,
          });
          scoped.asCurrentUser.security.authenticate.mockImplementation(authenticate);
          jest
            .spyOn(dependencies.coreStart.elasticsearch.client, 'asScoped')
            .mockReturnValue(scoped);
          dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_alice');
          dependencies.coreStart.userProfile.bulkGet.mockResolvedValue([
            { uid: owner.profile_uid, enabled: true, user: { username: owner.username }, data: {} },
          ]);
          workflowExecutionRepository.getWorkflowExecutionById.mockResolvedValue(execution);
          mockGetWorkflowExecutionFromState.mockReturnValue(execution);
          Object.assign(workflowExecutionRepository, {
            getWorkflowExecutionWithVersion: jest
              .fn()
              .mockResolvedValue({ execution, seqNo: 1, primaryTerm: 1 }),
            tryUpdateWorkflowExecutionWithVersion: update.mockResolvedValue(true),
          });
        };

        it.each([
          { admitted: 'u_bob', role: 'executor', allowed: true },
          { admitted: 'u_bob', role: 'viewer', allowed: false },
          { admitted: undefined, role: 'executor', allowed: false },
        ])(
          'rechecks the starter after public becomes private: %j',
          async ({ admitted, role, allowed }) => {
            setupOwner(admitted);
            mockGetCurrentWorkflow.mockResolvedValueOnce({
              ...current,
              access_control: {
                access_mode: 'private',
                entries: [
                  {
                    id: 'u_bob',
                    type: 'user',
                    role,
                    added_at: '2026-12-01T00:00:00.000Z',
                  },
                ],
              },
            });
            await runWorkflowWithDefaults();
            expect(dependencies.coreStart.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
            expect(dependencies.coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(
              fakeRequest
            );
            expect(mockGetCurrentWorkflow).toHaveBeenCalledTimes(1);
            if (allowed) {
              expect(mockWorkflowExecutionLoop.mock.calls[0][0].fakeRequest).toBe(fakeRequest);
            } else {
              expect(workflowRuntime.start).not.toHaveBeenCalled();
              expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
                expect.objectContaining({
                  status: ExecutionStatus.FAILED,
                  error: expect.objectContaining({
                    type: 'WorkflowAccessDeniedError',
                  }),
                })
              );
            }
          }
        );

        it.each([
          { run_as_activation_id: 'later' },
          { workflowUid: 'recreated' },
          { run_as_owner: undefined },
          { definition: { settings: { run_as: 'kibana/service' } } },
          { enabled: false },
        ])('stops before setup on stale or incomplete activation: %j', async (patch) => {
          setupOwner('u_bob');
          mockGetCurrentWorkflow.mockResolvedValueOnce({
            ...current,
            ...patch,
          });
          await expect(runWorkflowWithDefaults()).rejects.toThrow(
            'enabled' in patch ? /workflow is disabled/ : /activation/
          );
          expect(authenticate).not.toHaveBeenCalled();
          expect(mockSetupDependencies).not.toHaveBeenCalled();
          expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
              status: ExecutionStatus.FAILED,
              error: expect.objectContaining({ type: 'OwnerExecutionError' }),
            }),
            expect.anything()
          );
        });

        it.each(['workflow read', 'profile lookup', 'authentication'])(
          'rechecks and starts once after a transient %s failure',
          async (reason) => {
            setupOwner('u_bob');
            if (reason === 'workflow read') {
              mockGetCurrentWorkflow.mockRejectedValueOnce(new Error('ES unavailable'));
            } else {
              mockGetCurrentWorkflow.mockResolvedValueOnce(current);
              if (reason === 'profile lookup') {
                dependencies.coreStart.userProfile.bulkGet.mockRejectedValueOnce(
                  new Error('profile outage')
                );
              } else {
                authenticate.mockRejectedValueOnce({ statusCode: 503 });
              }
            }
            const options = { canDeferIdentityVerification: true };
            await expect(runWorkflowWithDefaults(options)).resolves.toEqual({
              retryIdentityVerification: true,
            });
            expect(mockSetupDependencies).not.toHaveBeenCalled();
            expect(update).not.toHaveBeenCalled();
            expect(stepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();

            mockGetCurrentWorkflow.mockResolvedValueOnce(current);
            await runWorkflowWithDefaults(options);
            expect(mockGetCurrentWorkflow).toHaveBeenCalledTimes(2);
            expect(workflowRuntime.start).toHaveBeenCalledTimes(1);
          }
        );

        it('finalizes and propagates a transient inline failure because no task can retry it', async () => {
          setupOwner('u_bob');
          mockGetCurrentWorkflow.mockRejectedValueOnce(new Error('ES unavailable'));
          await expect(runWorkflowWithDefaults({ inlineExecution: true })).rejects.toThrow(
            'ES unavailable'
          );
          expect(update).toHaveBeenCalledWith(
            expect.objectContaining({ status: ExecutionStatus.FAILED }),
            expect.anything()
          );
        });

        it('finalizes after the last Owner verification deferral', async () => {
          setupOwner('u_bob');
          mockGetCurrentWorkflow.mockRejectedValueOnce(new Error('ES unavailable'));
          await runWorkflowWithDefaults({ canDeferIdentityVerification: false });
          expect(mockSetupDependencies).not.toHaveBeenCalled();
          expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
              status: ExecutionStatus.FAILED,
              error: expect.objectContaining({ type: 'OwnerExecutionError' }),
            }),
            expect.anything()
          );
        });

        it('does not defer a permanent privilege denial', async () => {
          setupOwner('u_bob');
          mockGetCurrentWorkflow.mockResolvedValueOnce(current);
          atSpace.mockResolvedValueOnce({ hasPrivilegeUids: [] });
          await expect(
            runWorkflowWithDefaults({ canDeferIdentityVerification: true })
          ).rejects.toThrow('no longer has access');
          expect(update).toHaveBeenCalledWith(
            expect.objectContaining({ status: ExecutionStatus.FAILED }),
            expect.anything()
          );
        });

        it('does not start or reschedule a claim cancelled during verification', async () => {
          setupOwner('u_bob');
          mockGetCurrentWorkflow.mockResolvedValueOnce(current);
          authenticate.mockImplementationOnce(async () => {
            taskAbortController.abort(new Error('claim cancelled'));
            return { username: owner.username, enabled: true };
          });
          await expect(
            runWorkflowWithDefaults({ canDeferIdentityVerification: true })
          ).rejects.toThrow('claim cancelled');
          expect(mockSetupDependencies).not.toHaveBeenCalled();
          expect(update).not.toHaveBeenCalled();
        });

        it.each(['privilege', 'disabled', 'wrong user', 'revoked'])(
          'stops before setup on %s',
          async (reason) => {
            setupOwner('u_bob');
            mockGetCurrentWorkflow.mockResolvedValueOnce(current);
            if (reason === 'privilege') atSpace.mockResolvedValueOnce({ hasPrivilegeUids: [] });
            if (reason === 'disabled')
              authenticate.mockResolvedValueOnce({
                username: 'alice',
                enabled: false,
              });
            if (reason === 'wrong user') authenticate.mockResolvedValueOnce({ username: 'bob' });
            if (reason === 'revoked') authenticate.mockRejectedValueOnce({ statusCode: 401 });
            const message =
              reason === 'revoked'
                ? 'repair'
                : reason === 'wrong user'
                  ? 'unavailable'
                  : 'no longer has access';
            await expect(runWorkflowWithDefaults()).rejects.toThrow(message);
            expect(mockSetupDependencies).not.toHaveBeenCalled();
            expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
          }
        );
      });

      it.each([null, '2026-09-14T00:00:00.000Z'])(
        'stops a run after access is removed with deleted_at=%s',
        async (deletedAt) => {
          mockGetCurrentWorkflow.mockResolvedValueOnce({
            owner_id: 'owner',
            access_control: { access_mode: 'private', entries: [] },
            deleted_at: deletedAt,
          });
          dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue(
            'former-executor'
          );
          await runWorkflowWithDefaults();
          expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
            expect.objectContaining({
              status: ExecutionStatus.FAILED,
              error: expect.objectContaining({ type: 'WorkflowAccessDeniedError' }),
            })
          );
          expect(mockLoadSecrets).not.toHaveBeenCalled();
          expect(workflowRuntime.start).not.toHaveBeenCalled();
          expect(mockGetCurrentWorkflow).toHaveBeenCalledWith('wf', spaceId, {
            includeGlobal: true,
            includeDeleted: true,
          });
        }
      );

      it('denies a private workflow when the execution identity has no profile', async () => {
        mockGetCurrentWorkflow.mockResolvedValueOnce({
          owner_id: 'owner',
          access_control: { access_mode: 'private', entries: [] },
        });
        dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue(null);

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            status: ExecutionStatus.FAILED,
            error: expect.objectContaining({ type: 'WorkflowAccessDeniedError' }),
          })
        );
        expect(workflowRuntime.start).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      });

      describe('with the profile admitted at start', () => {
        const runAdmitted = async (
          entries: Array<{ id: string; role: 'executor' | 'editor' }>,
          overrides: Record<string, unknown> = {}
        ) => {
          mockGetCurrentWorkflow.mockResolvedValueOnce({
            owner_id: 'owner',
            access_control: {
              access_mode: 'private',
              entries: entries.map((entry) => ({
                type: 'user',
                added_at: '2026-09-17T00:00:00.000Z',
                ...entry,
              })),
            },
          });
          // The run's own request resolves no profile, like an API key or a service account.
          dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue(null);
          mockGetWorkflowExecutionFromState.mockReturnValue({
            ...defaultRunningExecution(),
            admittedProfileUid: 'u_alice',
            ...overrides,
          });
          await runWorkflowWithDefaults();
        };

        it('runs while that profile can still execute the workflow', async () => {
          await runAdmitted([{ id: 'u_alice', role: 'executor' }]);

          expect(dependencies.coreStart.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
          expect(workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalledWith(
            expect.objectContaining({
              error: expect.objectContaining({ type: 'WorkflowAccessDeniedError' }),
            })
          );
        });

        it('fails a queued run after that profile loses execute permission', async () => {
          await runAdmitted([]);

          expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
            expect.objectContaining({
              status: ExecutionStatus.FAILED,
              error: expect.objectContaining({ type: 'WorkflowAccessDeniedError' }),
            })
          );
          expect(workflowRuntime.start).not.toHaveBeenCalled();
        });

        it('fails a queued saved debug run after that profile is downgraded from editor to executor', async () => {
          await runAdmitted([{ id: 'u_alice', role: 'executor' }], {
            isTestRun: true,
            isEphemeral: false,
            context: { debug: { enabled: true } },
          });

          expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
            expect.objectContaining({
              status: ExecutionStatus.FAILED,
              error: expect.objectContaining({ type: 'WorkflowAccessDeniedError' }),
            })
          );
          expect(workflowRuntime.start).not.toHaveBeenCalled();
        });

        it('runs a queued saved debug run while that profile still has editor access', async () => {
          await runAdmitted([{ id: 'u_alice', role: 'editor' }], {
            isTestRun: true,
            isEphemeral: false,
            context: { debug: { enabled: true } },
          });

          expect(workflowRuntime.start).toHaveBeenCalled();
        });
      });

      it('resumes the waiting parent after child execution access is removed', async () => {
        mockGetCurrentWorkflow.mockResolvedValueOnce({
          owner_id: 'owner',
          access_control: { access_mode: 'private', entries: [] },
        });
        dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue('former-executor');
        const childExecution = {
          ...defaultRunningExecution(),
          context: {
            parentWorkflowInvocation: 'sync',
            parentWorkflowExecutionId: 'parent-execution',
          },
        };
        mockGetWorkflowExecutionFromState.mockReturnValue(childExecution);
        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce(childExecution)
          .mockResolvedValue({
            ...childExecution,
            status: ExecutionStatus.FAILED,
          });
        const internalResumeWorkflowExecution = jest.fn().mockResolvedValue(undefined);

        await runWorkflowWithDefaults({ internalResumeWorkflowExecution });

        expect(internalResumeWorkflowExecution).toHaveBeenCalledWith(
          'parent-execution',
          spaceId,
          undefined
        );
        expect(workflowRuntime.start).not.toHaveBeenCalled();
      });

      it.each([
        { role: 'executor', isEphemeral: false, allowed: true },
        { role: 'executor', isEphemeral: true, allowed: false },
        { role: 'executor', isEphemeral: undefined, allowed: false },
        { role: 'viewer', isEphemeral: false, allowed: false },
        { role: 'editor', isEphemeral: true, allowed: true },
      ])(
        'checks $role access for a test with isEphemeral=$isEphemeral',
        async ({ role, isEphemeral, allowed }) => {
          mockGetCurrentWorkflow.mockResolvedValueOnce({
            owner_id: 'owner',
            enabled: false,
            access_control: {
              access_mode: 'private',
              entries: [{ type: 'user', id: 'recipient', role }],
            },
          });
          dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue('recipient');
          mockGetWorkflowExecutionFromState.mockReturnValue({
            ...defaultRunningExecution(),
            isTestRun: true,
            isEphemeral,
          });

          await runWorkflowWithDefaults();

          if (allowed) {
            expect(workflowRuntime.start).toHaveBeenCalled();
          } else {
            expect(workflowRuntime.start).not.toHaveBeenCalled();
            expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith(
              expect.objectContaining({
                status: ExecutionStatus.FAILED,
                error: expect.objectContaining({ type: 'WorkflowAccessDeniedError' }),
              })
            );
          }
        }
      );

      it('runs a public workflow without requiring an ACL profile', async () => {
        mockGetCurrentWorkflow.mockResolvedValueOnce({
          owner_id: 'owner',
          access_control: { access_mode: 'public', entries: [] },
        });
        await runWorkflowWithDefaults();
        expect(dependencies.coreStart.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
        expect(workflowRuntime.start).toHaveBeenCalled();
      });

      it('resolves the execution profile before checking a private workflow', async () => {
        mockGetCurrentWorkflow.mockResolvedValueOnce({
          owner_id: 'owner',
          access_control: { access_mode: 'private', entries: [] },
        });
        dependencies.coreStart.userProfile.getCurrentProfileId.mockResolvedValue('owner');
        await runWorkflowWithDefaults();
        expect(dependencies.coreStart.userProfile.getCurrentProfileId).toHaveBeenCalledWith({
          request: fakeRequest,
        });
        expect(workflowRuntime.start).toHaveBeenCalled();
      });
    });

    describe('happy path / wiring', () => {
      it('calls setupDependencies with all expected arguments', async () => {
        await runWorkflowWithDefaults();

        expect(mockSetupDependencies).toHaveBeenCalledWith(
          workflowRunId,
          spaceId,
          logger,
          mockConfig,
          dependencies,
          workflowExecutionRepository,
          stepExecutionRepository,
          fakeRequest,
          mockWorkflowExecutionEngine
        );
      });

      it('calls workflowRuntime.start then workflowExecutionLoop in order', async () => {
        await runWorkflowWithDefaults();

        expect(mockLoadSecrets).toHaveBeenCalledTimes(1);
        expect(workflowRuntime.start).toHaveBeenCalledTimes(1);
        expect(mockWorkflowExecutionLoop).toHaveBeenCalledTimes(1);
        expect(mockLoadSecrets.mock.invocationCallOrder[0]).toBeLessThan(
          workflowRuntime.start.mock.invocationCallOrder[0]!
        );
        expect(workflowRuntime.start.mock.invocationCallOrder[0]).toBeLessThan(
          mockWorkflowExecutionLoop.mock.invocationCallOrder[0]!
        );
      });

      it('passes all setupDependencies outputs and context into workflowExecutionLoop', async () => {
        await runWorkflowWithDefaults();

        expect(mockWorkflowExecutionLoop).toHaveBeenCalledWith(
          getExpectedWorkflowExecutionLoopCallArgs({
            workflowRuntime,
            workflowExecutionRepository,
            dependencies,
            fakeRequest,
            signal: taskAbortController.signal,
          })
        );
      });
    });

    describe('elastic-apm-node spans', () => {
      it('ends setup, start, and loop spans; loop span outcome is success on full run', async () => {
        await runWorkflowWithDefaults();

        const [setupSpan, startSpan, loopSpan] = recordedSpans;
        expect(setupSpan!.end).toHaveBeenCalled();
        expect(startSpan!.end).toHaveBeenCalled();
        expect(loopSpan!.setOutcome).toHaveBeenCalledWith('success');
        expect(loopSpan!.end).toHaveBeenCalled();
      });

      it('ends only setup span when event-driven run is skipped before runtime start', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          id: workflowRunId,
          workflowId: 'wf',
          spaceId,
          status: ExecutionStatus.RUNNING,
          isTestRun: false,
          workflowDefinition: { name: 'Test Workflow', steps: [] },
          triggeredBy: 'cases.caseCreated',
          context: {
            event: { caseId: 'case-1' },
            metadata: { eventTriggerId: 'cases.caseCreated', eventId: 'evt-1' },
          },
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = false;

        await runWorkflowWithDefaults();

        expect(recordedSpans).toHaveLength(1);
        expect(recordedSpans[0]!.end).toHaveBeenCalled();
      });

      it('ends setup and start spans when workflowRuntime.start throws', async () => {
        workflowRuntime.start.mockRejectedValue(new Error('start failed'));

        await expect(runWorkflowWithDefaults()).rejects.toThrow('start failed');

        const [setupSpan, startSpan] = recordedSpans;
        expect(setupSpan!.end).toHaveBeenCalled();
        expect(startSpan!.end).toHaveBeenCalled();
        expect(recordedSpans).toHaveLength(2);
      });

      it('sets loop span outcome to failure and ends loop span when workflowExecutionLoop rejects', async () => {
        mockWorkflowExecutionLoop.mockRejectedValue(new Error('loop failed'));

        await expect(runWorkflowWithDefaults()).rejects.toThrow('loop failed');

        const loopSpan = recordedSpans[2];
        expect(loopSpan!.setOutcome).toHaveBeenCalledWith('failure');
        expect(loopSpan!.end).toHaveBeenCalled();
      });
    });

    describe('event-driven execution gate', () => {
      const baseExecution = () => ({
        id: workflowRunId,
        workflowId: 'wf',
        spaceId,
        status: ExecutionStatus.RUNNING,
        isTestRun: false,
        workflowDefinition: { name: 'Test Workflow', steps: [] },
      });

      it('loads execution after loop even when metering is omitted', async () => {
        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
          workflowRunId,
          spaceId
        );
      });

      it('when triggeredBy is undefined, does not treat as event-driven', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          ...baseExecution(),
          triggeredBy: undefined,
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = false;

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
        expect(workflowRuntime.start).toHaveBeenCalled();
      });

      it('when triggeredBy is null, does not treat as event-driven', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          ...baseExecution(),
          triggeredBy: null,
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = false;

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
        expect(workflowRuntime.start).toHaveBeenCalled();
      });

      it('when built-in trigger manual, continues even if trigger events are disabled', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          ...baseExecution(),
          triggeredBy: 'manual',
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = false;

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
        expect(workflowRuntime.start).toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).toHaveBeenCalled();
      });

      it('when event-driven trigger and trigger events disabled, skips and does not start or loop', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          ...baseExecution(),
          triggeredBy: 'cases.caseCreated',
          context: {
            event: { caseId: 'case-1' },
            metadata: { eventTriggerId: 'cases.caseCreated', eventId: 'evt-1' },
          },
          metadata: { eventTriggerId: 'cases.caseCreated', eventId: 'evt-1' },
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = false;

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).toHaveBeenCalledWith({
          id: workflowRunId,
          status: ExecutionStatus.SKIPPED,
          cancellationReason: 'Event-driven execution disabled by operator',
          cancelledAt: expect.any(String),
          cancelledBy: 'system',
        });
        expect(logger.debug).toHaveBeenCalledWith(
          expect.stringContaining(
            `Event-driven execution is disabled; skipping workflow run ${workflowRunId}`
          )
        );
        expect(mockLoadSecrets).not.toHaveBeenCalled();
        expect(workflowRuntime.start).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      });

      it('when event-driven trigger and trigger events enabled, full run proceeds', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          ...baseExecution(),
          triggeredBy: 'cases.caseCreated',
          context: {
            event: { caseId: 'case-1' },
            metadata: { eventTriggerId: 'cases.caseCreated', eventId: 'evt-1' },
          },
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = true;

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
        expect(workflowRuntime.start).toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).toHaveBeenCalled();
      });

      it('when custom provenance triggeredBy has no event evidence, continues even if trigger events are disabled', async () => {
        mockGetWorkflowExecutionFromState.mockReturnValue({
          ...baseExecution(),
          triggeredBy: 'attack-discovery-pipeline',
        });
        mockWorkflowExecutionEngine.triggerEvents.isEnabled = false;

        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.updateWorkflowExecution).not.toHaveBeenCalled();
        expect(workflowRuntime.start).toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).toHaveBeenCalled();
      });
    });

    describe('workflowRuntime.start() error handling', () => {
      it('logs error and stack for Error and rethrows', async () => {
        const err = new Error('start failed');
        workflowRuntime.start.mockRejectedValue(err);

        await expect(runWorkflowWithDefaults()).rejects.toThrow('start failed');

        expect(logger.error).toHaveBeenCalledWith(
          `Workflow execution ${workflowRunId} failed during runtime start: start failed`
        );
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining(`Workflow execution ${workflowRunId} runtime start error stack:`)
        );
      });

      it('logs stringified message without stack for non-Error and rethrows', async () => {
        workflowRuntime.start.mockRejectedValue('boom');

        await expect(runWorkflowWithDefaults()).rejects.toBe('boom');

        expect(logger.error).toHaveBeenCalledWith(
          `Workflow execution ${workflowRunId} failed during runtime start: boom`
        );
        const stackCalls = (logger.error as jest.Mock).mock.calls.filter((c: string[]) =>
          String(c[0]).includes('runtime start error stack')
        );
        expect(stackCalls).toHaveLength(0);
      });
    });

    describe('workflowExecutionLoop failure', () => {
      it('propagates error from workflowExecutionLoop', async () => {
        const loopError = new Error('loop failed');
        mockWorkflowExecutionLoop.mockRejectedValue(loopError);

        await expect(runWorkflowWithDefaults()).rejects.toThrow('loop failed');
      });
    });

    describe('metering', () => {
      const finalExecution = {
        id: workflowRunId,
        workflowId: 'wf',
        spaceId,
        status: ExecutionStatus.COMPLETED,
      };

      it('does not report metering when meteringService is omitted but still loads execution after loop', async () => {
        await runWorkflowWithDefaults();

        expect(workflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
          workflowRunId,
          spaceId
        );
      });

      it('calls reportWorkflowExecution when final execution exists', async () => {
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;

        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValue(finalExecution)
          .mockResolvedValueOnce({ ...finalExecution, status: ExecutionStatus.PENDING });

        await runWorkflowWithDefaults({ meteringService });

        expect(reportWorkflowExecution).toHaveBeenCalledTimes(1);
        expect(reportWorkflowExecution).toHaveBeenCalledWith(
          finalExecution,
          dependencies.cloudSetup
        );
      });

      it('does not call reportWorkflowExecution when getWorkflowExecutionById returns null', async () => {
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;

        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce({ workflowId: 'workflow', spaceId: 'default' })
          .mockResolvedValue(null);

        await runWorkflowWithDefaults({ meteringService });

        expect(reportWorkflowExecution).not.toHaveBeenCalled();
      });

      it('logs warn and resolves when getWorkflowExecutionById throws in metering block', async () => {
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;

        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce({ workflowId: 'workflow', spaceId: 'default' })
          .mockRejectedValue(new Error('fetch failed'));

        await expect(runWorkflowWithDefaults({ meteringService })).resolves.toBeUndefined();

        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `Failed to fetch execution after loop (execution=${workflowRunId}): fetch failed`
          )
        );
        expect(reportWorkflowExecution).not.toHaveBeenCalled();
      });
    });

    describe('secrets that cannot be read', () => {
      it('ends the run without a rethrow, and runs the clean-up of a finished run', async () => {
        mockLoadSecrets.mockResolvedValueOnce(false);
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;
        const failedExecution = {
          id: workflowRunId,
          workflowId: 'wf',
          spaceId,
          status: ExecutionStatus.FAILED,
        };
        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce(defaultRunningExecution())
          .mockResolvedValue(failedExecution);

        await expect(runWorkflowWithDefaults({ meteringService })).resolves.toBeUndefined();

        expect(workflowRuntime.start).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
        expect(reportWorkflowExecution).toHaveBeenCalledWith(
          failedExecution,
          dependencies.cloudSetup
        );
      });
    });

    describe('queued-at-start handling', () => {
      it('returns shouldDeleteTask when the dormant queue run is handled at task start', async () => {
        mockHandleQueuedWorkflowRunAtTaskStart.mockResolvedValueOnce(true);

        const result = await runWorkflowWithDefaults();

        expect(result).toEqual({ shouldDeleteTask: true });
        expect(mockLoadSecrets).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      });

      it('reports metering once via handlePostExecutionLoop when queued run ends FAILED', async () => {
        mockHandleQueuedWorkflowRunAtTaskStart.mockResolvedValueOnce(true);
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;
        const failedExecution = {
          id: workflowRunId,
          workflowId: 'wf',
          spaceId,
          status: ExecutionStatus.FAILED,
        };
        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce(defaultRunningExecution())
          .mockResolvedValue(failedExecution);

        await runWorkflowWithDefaults({ meteringService });

        expect(reportWorkflowExecution).toHaveBeenCalledTimes(1);
        expect(reportWorkflowExecution).toHaveBeenCalledWith(
          failedExecution,
          dependencies.cloudSetup
        );
      });
    });
  });

  describe('workflow_execution_failed event emission', () => {
    const workflowRunId = 'run-1';
    const spaceId = 'default';
    const logger = loggingSystemMock.create().get();
    const fakeRequest = { headers: {} } as KibanaRequest;
    let dependencies: ReturnType<typeof mockContextDependencies>;
    let mockGetWorkflowExecutionById: jest.Mock;
    let mockGetLastFailedStepContext: jest.Mock;
    let mockGetWorkflowExecutionStatus: jest.Mock;
    let mockGetWorkflowExecution: jest.Mock;
    let mockGetWorkflowExecutionFromState: jest.Mock;
    let mockRuntimeStart: jest.Mock;
    let mockLoadSecrets: jest.Mock;
    const mockWorkflowExecutionRepositoryForEmit = createMockWorkflowExecutionRepository();
    const mockStepExecutionRepositoryForEmit = createMockStepExecutionRepository();

    const mockWorkflowExecutionEngineLocal = workflowsExecutionEngineMock.createStart();

    const nonTerminalExecutionForFreshFetch = {
      id: workflowRunId,
      workflowId: 'wf-1',
      spaceId,
      status: ExecutionStatus.RUNNING,
      isTestRun: false,
      workflowDefinition: { name: 'Test Workflow', steps: [] },
      triggeredBy: 'manual',
    };

    beforeEach(() => {
      jest.clearAllMocks();
      dependencies = mockContextDependencies();
      mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
      mockGetLastFailedStepContext = jest.fn().mockReturnValue(undefined);
      mockGetWorkflowExecutionStatus = jest.fn();
      mockGetWorkflowExecution = jest.fn();
      mockGetWorkflowExecutionFromState = jest
        .fn()
        .mockReturnValue(nonTerminalExecutionForFreshFetch);
      mockRuntimeStart = jest.fn().mockResolvedValue(undefined);
      mockLoadSecrets = jest.fn().mockResolvedValue(true);

      mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent.mockClear();
      mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent.mockResolvedValue(undefined);

      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          start: mockRuntimeStart,
          getWorkflowExecutionStatus: mockGetWorkflowExecutionStatus,
          getWorkflowExecution: mockGetWorkflowExecution,
        },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getLastFailedStepContext: mockGetLastFailedStepContext,
          getWorkflowExecution: mockGetWorkflowExecutionFromState,
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {
          getWorkflowExecutionById: mockGetWorkflowExecutionById,
        },
        esClient: elasticsearchServiceMock.createElasticsearchClient(),
        loadSecrets: mockLoadSecrets,
      } as any);
    });

    it('emits workflow_execution_failed event when execution fails', async () => {
      mockWorkflowExecutionLoop.mockRejectedValueOnce(new Error('Step failed'));

      const failedExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.FAILED,
        isTestRun: false,
        workflowDefinition: { name: 'Test Workflow', steps: [] },
        error: { type: 'Error', message: 'Step failed' },
        createdAt: '2024-01-01T10:00:00.000Z',
        finishedAt: '2024-01-01T10:05:00.000Z',
        triggeredBy: 'manual',
      };
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.FAILED);
      mockGetWorkflowExecution.mockReturnValue(failedExecution);
      mockGetWorkflowExecutionById.mockResolvedValue(failedExecution);
      mockGetLastFailedStepContext.mockReturnValue({
        stepId: 'step_1',
        stepName: 'HTTP request',
        stepExecutionId: 'se-1',
      });

      await expect(
        runWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          logger: logger as Logger,
          config: { logging: { console: false } } as any,
          fakeRequest,
          dependencies,
          workflowsExecutionEngine: mockWorkflowExecutionEngineLocal,
          workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
          stepExecutionRepository: mockStepExecutionRepositoryForEmit,
        })
      ).rejects.toThrow('Step failed');

      expect(mockGetWorkflowExecutionFromState).toHaveBeenCalled();
      expect(mockGetWorkflowExecutionStatus).toHaveBeenCalled();
      expect(mockGetWorkflowExecution).toHaveBeenCalled();
      expect(mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
      expect(mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent).toHaveBeenCalledWith({
        triggerId: WORKFLOW_EXECUTION_FAILED_TRIGGER_ID,
        payload: expect.objectContaining({
          workflow: expect.objectContaining({
            id: 'wf-1',
            name: 'Test Workflow',
            spaceId: 'default',
            isErrorHandler: false,
          }),
          execution: expect.objectContaining({
            id: workflowRunId,
            startedAt: '2024-01-01T10:00:00.000Z',
            failedAt: '2024-01-01T10:05:00.000Z',
          }),
          error: expect.objectContaining({
            message: 'Step failed',
            stepId: 'step_1',
            stepName: 'HTTP request',
            stepExecutionId: 'se-1',
          }),
        }),
        request: fakeRequest,
      });
    });

    it('emits workflow_execution_failed with no step fields when failure was not due to a step', async () => {
      mockWorkflowExecutionLoop.mockRejectedValueOnce(new Error('Runtime error'));
      const failedExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.FAILED,
        isTestRun: false,
        workflowDefinition: { name: 'Test Workflow', steps: [] },
        error: { type: 'Error', message: 'Runtime error' },
        createdAt: '2024-01-01T10:00:00.000Z',
        finishedAt: '2024-01-01T10:05:00.000Z',
        triggeredBy: 'manual',
      };
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.FAILED);
      mockGetWorkflowExecution.mockReturnValue(failedExecution);
      mockGetLastFailedStepContext.mockReturnValue(undefined);

      await expect(
        runWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          logger: logger as Logger,
          config: { logging: { console: false } } as any,
          fakeRequest,
          dependencies,
          workflowsExecutionEngine: mockWorkflowExecutionEngineLocal,
          workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
          stepExecutionRepository: mockStepExecutionRepositoryForEmit,
        })
      ).rejects.toThrow('Runtime error');

      expect(mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
      const emittedPayload =
        mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent.mock.calls[0]![0].payload;
      expect(emittedPayload.error.message).toBe('Runtime error');
      expect(emittedPayload.error).not.toHaveProperty('stepId');
      expect(emittedPayload.error).not.toHaveProperty('stepName');
    });

    it('loads execution after loop when metering is omitted (post-loop fetch)', async () => {
      mockWorkflowExecutionLoop.mockResolvedValue(undefined);
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.COMPLETED);

      await runWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        logger: logger as Logger,
        config: { logging: { console: false } } as any,
        fakeRequest,
        dependencies,
        workflowsExecutionEngine: mockWorkflowExecutionEngineLocal,
        workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
        stepExecutionRepository: mockStepExecutionRepositoryForEmit,
      });

      expect(mockWorkflowExecutionRepositoryForEmit.getWorkflowExecutionById).toHaveBeenCalledWith(
        workflowRunId,
        spaceId
      );
    });

    it('does not emit when execution status is not FAILED', async () => {
      mockWorkflowExecutionLoop.mockRejectedValueOnce(new Error('Step failed'));
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.COMPLETED);
      mockGetWorkflowExecution.mockReturnValue({
        id: workflowRunId,
        status: ExecutionStatus.COMPLETED,
        isTestRun: false,
      });
      mockGetLastFailedStepContext.mockReturnValue(undefined);

      await expect(
        runWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          logger: logger as Logger,
          config: { logging: { console: false } } as any,
          fakeRequest,
          dependencies,
          workflowsExecutionEngine: mockWorkflowExecutionEngineLocal,
          workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
          stepExecutionRepository: mockStepExecutionRepositoryForEmit,
        })
      ).rejects.toThrow('Step failed');

      expect(mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent).not.toHaveBeenCalled();
    });

    it('does not emit when execution is a test run', async () => {
      mockWorkflowExecutionLoop.mockRejectedValueOnce(new Error('Step failed'));
      const testRunExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.FAILED,
        isTestRun: true,
        workflowDefinition: { name: 'Test' },
        error: { message: 'Step failed' },
        createdAt: '2024-01-01T10:00:00.000Z',
        finishedAt: '2024-01-01T10:05:00.000Z',
        triggeredBy: 'manual',
      };
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.FAILED);
      mockGetWorkflowExecution.mockReturnValue(testRunExecution);

      await expect(
        runWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          logger: logger as Logger,
          config: { logging: { console: false } } as any,
          fakeRequest,
          dependencies,
          workflowsExecutionEngine: mockWorkflowExecutionEngineLocal,
          workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
          stepExecutionRepository: mockStepExecutionRepositoryForEmit,
        })
      ).rejects.toThrow('Step failed');

      expect(mockWorkflowExecutionEngineLocal.triggerEvents.emitEvent).not.toHaveBeenCalled();
    });

    it('returns without starting runtime when execution is already CANCELLED (e.g. cancel won race)', async () => {
      const cancelledExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.CANCELLED,
        isTestRun: false,
        workflowDefinition: { name: 'Test Workflow', steps: [] },
        triggeredBy: 'manual',
      };
      mockGetWorkflowExecutionFromState.mockReturnValue(cancelledExecution);
      const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);

      await runWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        logger: logger as Logger,
        config: { logging: { console: false } } as any,
        fakeRequest,
        dependencies,
        workflowsExecutionEngine: mockWorkflowExecutionEngineLocal,
        meteringService: { reportWorkflowExecution } as any,
        workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
        stepExecutionRepository: mockStepExecutionRepositoryForEmit,
      });

      expect(mockLoadSecrets).not.toHaveBeenCalled();
      expect(mockRuntimeStart).not.toHaveBeenCalled();
      expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      expect(reportWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(reportWorkflowExecution).toHaveBeenCalledWith(
        cancelledExecution,
        dependencies.cloudSetup
      );
    });
  });
});
