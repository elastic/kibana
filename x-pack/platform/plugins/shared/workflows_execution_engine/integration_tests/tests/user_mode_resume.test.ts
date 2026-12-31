/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ExecutionStatus, WorkflowRepository } from '@kbn/workflows';
import { resumeWaitingWorkflowExecution } from '../../server/execution_functions/resume_waiting_workflow_execution';
import { assertOwnerCanResume } from '../../server/lib/resolve_resume_request';
import { getUiamKeyCreator } from '../../server/uiam_key_creator';
import { FakeConnectors } from '../mocks/actions_plugin_mock';
import { WorkflowRunFixture } from '../workflow_run_fixture';

describe('user-mode continuations', () => {
  const spaceId = 'default';
  const executionId = 'run';
  const owner = { username: 'alice', realm: 'native', profile_uid: 'u_alice' };
  const identity = {
    type: 'user' as const,
    username: owner.username,
    realm: owner.realm,
    profileUid: owner.profile_uid,
  };
  const workflow = {
    workflowUid: 'uid',
    enabled: true,
    spaceId,
    owner_id: owner.profile_uid,
    run_as_owner: owner,
    run_as_activation_id: 'activation',
    definition: { settings: { run_as: 'owner' } },
    access_control: { access_mode: 'private', entries: [] },
  };
  let fixture: WorkflowRunFixture;
  let ownerCredentials: ReturnType<typeof taskManagerMock.createCredentialClient>;
  let mintedOwnerRequests: ReturnType<typeof httpServerMock.createKibanaRequest>[];
  const authenticate = jest.fn();
  const getApiKey = jest.fn();
  const atSpace = jest.fn();
  const execution = () => {
    const run = fixture.workflowExecutionRepositoryMock.workflowExecutions.get(executionId);
    if (!run) throw new Error('Missing execution');
    return run;
  };
  const getRequest = () =>
    fixture.actionsClientMock.getActionsClientWithRequest.mock.calls.at(-1)?.[0];
  const current = (overrides = {}) => {
    jest
      .mocked(fixture.dependencies.coreStart.elasticsearch.client.asInternalUser.search)
      .mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          hits: [{ _index: 'workflows', _id: 'workflow', _source: { ...workflow, ...overrides } }],
        },
      });
  };
  const start = async (steps: string, mode: 'owner' | 'initiator' = 'owner') => {
    const ownerRun = mode === 'owner';
    const settings = ownerRun ? 'settings: { run_as: owner }' : '';
    const workflowYaml = `name: Test\nversion: '1'\nenabled: true\ntriggers: [{ type: manual }]\n${settings}\nsteps:\n${steps}`;
    if (!ownerRun) current({ definition: {}, run_as_activation_id: undefined });
    await fixture.runWorkflow({
      workflowId: 'workflow',
      executionId,
      workflowUid: workflow.workflowUid,
      admittedProfileUid: owner.profile_uid,
      triggeredBy: ownerRun ? 'scheduled' : 'manual',
      workflowYaml,
      effectiveIdentity: ownerRun
        ? { ...identity, mode: 'owner', activationId: workflow.run_as_activation_id }
        : undefined,
    });
    if (!ownerRun) {
      // Initiator admission ships separately. Seed its recorded identity at the parked checkpoint.
      const parked = execution();
      expect([ExecutionStatus.WAITING, ExecutionStatus.WAITING_FOR_INPUT]).toContain(parked.status);
      parked.workflowDefinition.settings = { run_as: 'initiator' };
      parked.effectiveIdentity = { ...identity, mode: 'initiator' };
      parked.executedBy = owner.profile_uid;
    }
  };
  const approve = () =>
    resumeWaitingWorkflowExecution(
      {
        workflowExecutionRepository: fixture.workflowExecutionRepositoryMock,
        workflowTaskManager: { isResumeInProgress: async () => false },
        internalResumeWorkflowExecution: fixture.internalResumeWorkflowExecutionMock,
        assertLicensed: async () => {},
        assertOwnerCanResume: async (run) => {
          await assertOwnerCanResume(
            run,
            spaceId,
            new WorkflowRepository({
              esClient: fixture.dependencies.coreStart.elasticsearch.client.asInternalUser,
              logger: fixture.loggerMock,
            }),
            fixture.dependencies
          );
        },
        resolveResumedBy: async () => 'bob',
        logger: fixture.loggerMock,
      },
      {
        executionId,
        spaceId,
        input: { approved: true },
        stepExecutionId: [...fixture.stepExecutionRepositoryMock.stepExecutions.values()].find(
          (step) => step.stepId === 'gate'
        )?.id,
        request: httpServerMock.createKibanaRequest(),
      }
    );

  beforeEach(() => {
    fixture = new WorkflowRunFixture({ spaceId });
    Object.assign(fixture.fakeKibanaRequest, {
      spaceId,
      isFakeRequest: true,
      headers: { authorization: 'ApiKey test' },
    });
    const { coreStart } = fixture.dependencies;
    Object.assign(fixture.dependencies, {
      resolveUiamKeyCreator: (request: typeof fixture.fakeKibanaRequest) =>
        getUiamKeyCreator(request, coreStart),
    });
    current();
    const { authz } = securityMock.createStart();
    atSpace.mockResolvedValue({ hasPrivilegeUids: [owner.profile_uid] });
    authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
    Object.assign(fixture.dependencies, { authz });
    coreStart.userProfile.bulkGet.mockResolvedValue([
      { uid: owner.profile_uid, enabled: true, user: { username: owner.username }, data: {} },
    ]);
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue(owner.profile_uid);
    const scoped = elasticsearchServiceMock.createScopedClusterClient();
    authenticate.mockResolvedValue({
      username: owner.username,
      enabled: true,
      api_key: { id: 'key' },
    });
    getApiKey.mockResolvedValue({
      api_keys: [
        {
          id: 'key',
          username: owner.username,
          realm: owner.realm,
          profile_uid: owner.profile_uid,
          invalidated: false,
        },
      ],
    });
    scoped.asCurrentUser.security.getApiKey.mockImplementation(getApiKey);
    scoped.asCurrentUser.security.authenticate.mockImplementation(authenticate);
    jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
    fixture.taskManagerMock.ensureScheduled = jest.fn().mockResolvedValue({});
    mintedOwnerRequests = [];
    ownerCredentials = taskManagerMock.createCredentialClient();
    ownerCredentials.withRequest.mockImplementation(async (_id, _expected, cb) => {
      const minted = httpServerMock.createKibanaRequest();
      mintedOwnerRequests.push(minted);
      return cb(minted);
    });
    Object.assign(fixture.dependencies, { ownerCredentials });
  });

  const approval = `
  - name: gate
    type: waitForApproval
    timeout: 1h
    with:
      message: Continue?
`;
  const wait = `
  - name: pause
    type: wait
    with:
      duration: 2m
`;
  const retry = `
  - name: send
    type: ${FakeConnectors.constantlyFailing.actionTypeId}
    connector-id: ${FakeConnectors.constantlyFailing.name}
    on-failure:
      retry:
        max-attempts: 1
        delay: 1m
    with:
      message: Hello
`;

  it.each(['owner', 'initiator'] as const)(
    'keeps the %s request across approval, a wait and a delayed retry',
    async (mode) => {
      await start(approval + wait + retry, mode);
      expect(execution().status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(getRequest()).toBe(fixture.fakeKibanaRequest);
      expect(execution().effectiveIdentity).toMatchObject({
        ...identity,
        mode,
      });
      await expect(approve()).resolves.toEqual({ resumedBy: 'bob' });
      const waitingGate = [...fixture.stepExecutionRepositoryMock.stepExecutions.values()].find(
        (step) => step.stepId === 'gate'
      );
      expect(waitingGate?.id).toEqual(expect.any(String));
      expect(execution().context?.resumeInputStepExecutionId).toBe(waitingGate?.id);
      expect(execution().context?.resumeInputStepResumedAt).toBe(execution().context?.resumedAt);
      expect(fixture.internalResumeWorkflowExecutionMock).toHaveBeenCalledWith(
        executionId,
        spaceId,
        undefined,
        undefined,
        { isUserInteractive: true }
      );
      const expectedRequest = () =>
        mode === 'owner' ? mintedOwnerRequests.at(-1) : fixture.fakeKibanaRequest;

      await fixture.resumeWorkflow();
      expect(execution().status).toBe(ExecutionStatus.WAITING);
      expect(getRequest()).toBe(expectedRequest());
      const gate = [...fixture.stepExecutionRepositoryMock.stepExecutions.values()].find(
        (step) => step.stepId === 'gate'
      );
      expect(gate?.output).toMatchObject({ respondedBy: 'bob' });
      expect(fixture.taskManagerMock.schedule.mock.calls.at(-1)?.[1]?.request).toBe(getRequest());

      await fixture.resumeWorkflowAtScheduledTime();
      expect(execution().status).toBe(ExecutionStatus.WAITING);
      expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
      expect(getRequest()).toBe(expectedRequest());
      expect(fixture.taskManagerMock.schedule.mock.calls.at(-1)?.[1]?.request).toBe(getRequest());
      await fixture.resumeWorkflowAtScheduledTime();
      expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(2);
      expect(getRequest()).toBe(expectedRequest());
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(mode === 'owner' ? 4 : 0);
      expect(execution().effectiveIdentity).toMatchObject({
        ...identity,
        mode,
      });
      expect(execution().executedBy).toBe(mode === 'owner' ? undefined : owner.profile_uid);
    }
  );

  it.each(['activation', 'revoked', 'privilege'])(
    'fails a timed Owner wait before its next step on %s loss',
    async (reason) => {
      await start(wait + retry);
      expect(execution().status).toBe(ExecutionStatus.WAITING);
      if (reason === 'activation') current({ run_as_activation_id: 'new' });
      if (reason === 'revoked') authenticate.mockRejectedValueOnce({ statusCode: 401 });
      if (reason === 'privilege') atSpace.mockResolvedValueOnce({ hasPrivilegeUids: [] });
      const message =
        reason === 'activation' ? 'activation' : reason === 'revoked' ? 'repair' : 'access';
      await expect(fixture.resumeWorkflowAtScheduledTime()).rejects.toThrow(message);
      expect(execution()).toMatchObject({
        status: ExecutionStatus.FAILED,
        error: { type: 'OwnerExecutionError', message: expect.stringContaining(message) },
      });
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(reason === 'revoked' ? 1 : 0);
      expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
    }
  );

  it('rejects a late approval if a timeout advances to another wait during preflight', async () => {
    await start(approval + approval.replace('gate', 'next'));
    atSpace.mockImplementationOnce(async () => {
      await fixture.workflowExecutionRepositoryMock.updateWorkflowExecution({
        id: executionId,
        currentNodeId: 'next',
        status: ExecutionStatus.WAITING_FOR_INPUT,
      });
      return { hasPrivilegeUids: [owner.profile_uid] };
    });
    await expect(approve()).rejects.toThrow('execution changed');
    expect(execution().currentNodeId).toBe('next');
    expect(execution().context?.resumeInput).toBeFalsy();
    expect(fixture.internalResumeWorkflowExecutionMock).not.toHaveBeenCalled();
  });

  it('keeps the approval while Owner verification is unavailable and continues once on recovery', async () => {
    await start(approval + retry);
    await approve();
    authenticate.mockRejectedValueOnce({ statusCode: 503 });
    await expect(fixture.resumeWorkflow(true)).resolves.toEqual({
      retryIdentityVerification: true,
    });
    expect(execution()).toMatchObject({
      status: ExecutionStatus.WAITING_FOR_INPUT,
      context: { resumedBy: 'bob', resumeInput: { approved: true } },
    });
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
    await fixture.resumeWorkflow(true);
    expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
    expect(getRequest()).toBe(mintedOwnerRequests.at(-1));
  });

  it('stops waiting for profile checks on task cancellation and never starts late work', async () => {
    await start(approval + retry);
    await approve();
    const checked = Promise.withResolvers<void>();
    const profiles = Promise.withResolvers<{ hasPrivilegeUids: string[] }>();
    atSpace.mockImplementationOnce(() => {
      checked.resolve();
      return profiles.promise;
    });
    const result = fixture.resumeWorkflow(false);
    await checked.promise;
    const reason = new Error('cancelled by Task Manager');
    fixture.taskAbortController.abort(reason);
    await expect(result).rejects.toBe(reason);
    profiles.resolve({ hasPrivilegeUids: [owner.profile_uid] });
    await new Promise((resolve) => setImmediate(resolve));
    expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(1);
    expect(execution().status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('finalizes an unavailable Owner once the task has exhausted its deferrals', async () => {
    await start(approval + retry);
    await approve();
    atSpace.mockRejectedValueOnce(new Error('profile backend offline'));
    await expect(fixture.resumeWorkflow(false)).resolves.toEqual({});
    expect(fixture.loggerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining('profile backend offline')
    );
    expect(execution()).toMatchObject({
      status: ExecutionStatus.FAILED,
      error: { type: 'OwnerExecutionError', message: expect.stringContaining('unavailable') },
    });
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('checks again after approval even when preflight passed', async () => {
    await start(approval + retry);
    await approve();
    current({ run_as_activation_id: 'another' });
    await expect(fixture.resumeWorkflow()).rejects.toThrow('activation');
    expect(execution().status).toBe(ExecutionStatus.FAILED);
    expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(1);
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('enforces the approval timeout with a fresh Owner request', async () => {
    await start(approval + retry);
    await fixture.resumeWorkflowAtScheduledTime();
    expect(execution().status).toBe(ExecutionStatus.FAILED);
    expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(1);
    expect(getRequest()).toBe(mintedOwnerRequests[0]);
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it.each(['owner', 'initiator'] as const)(
    'skips %s verification on idle approval and timer polls',
    async (mode) => {
      await start(approval + wait + retry, mode);
      authenticate.mockClear();
      await fixture.resumeWorkflow(true);
      expect(execution().status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(authenticate).not.toHaveBeenCalled();
      await approve();
      await fixture.resumeWorkflow();
      authenticate.mockClear();
      await fixture.resumeWorkflow(true);
      expect(execution().status).toBe(ExecutionStatus.WAITING);
      expect(authenticate).not.toHaveBeenCalled();
    }
  );

  it('parks an Owner poll while all parallel branches are waiting for their timers', async () => {
    await start(
      `
  - name: fanout
    type: parallel
    foreach: '["a","b"]'
    steps:
      - name: pause
        type: wait
        with:
          duration: 2m
${retry}`
    );
    expect(execution().status).toBe(ExecutionStatus.WAITING);
    authenticate.mockClear();
    await expect(fixture.resumeWorkflow(true)).resolves.toEqual({ retryAt: expect.any(Date) });
    expect(authenticate).not.toHaveBeenCalled();
    await fixture.resumeWorkflowAtScheduledTime();
    expect(authenticate).toHaveBeenCalled();
  });

  it('wakes parallel branches when a synchronous child finishes before the branch timeout', async () => {
    current({ valid: true });
    const repository = fixture.workflowExecutionRepositoryMock;
    const statuses = jest.spyOn(repository, 'getWorkflowExecutionStatusesByIds');
    const children = ['child-1', 'child-2'];
    let started = 0;
    jest
      .mocked(fixture.workflowsExecutionEngineMock.executeWorkflow)
      .mockImplementation(async () => {
        const id = children[started++];
        repository.workflowExecutions.set(id, {
          ...execution(),
          id,
          workflowId: 'child',
          status: ExecutionStatus.RUNNING,
          context: { output: { id } },
        });
        return { workflowExecutionId: id };
      });

    await start(`
  - name: fanout
    type: parallel
    foreach: '["a","b"]'
    branch-timeout: 10m
    steps:
      - name: invoke
        type: workflow.execute
        with:
          workflow-id: child
`);
    expect(execution().status).toBe(ExecutionStatus.WAITING);
    expect(started).toBe(2);
    authenticate.mockClear();
    await expect(fixture.resumeWorkflow(true)).resolves.toEqual({ retryAt: expect.any(Date) });
    expect(authenticate).not.toHaveBeenCalled();
    expect(statuses).toHaveBeenCalledTimes(1);
    expect(statuses).toHaveBeenCalledWith(children, spaceId);

    for (const id of children) {
      const child = repository.workflowExecutions.get(id);
      if (!child) throw new Error('Missing child');
      child.status = ExecutionStatus.COMPLETED;
      await fixture.resumeWorkflow(true);
      expect(authenticate).toHaveBeenCalled();
      authenticate.mockClear();
    }
    expect(statuses).toHaveBeenLastCalledWith(['child-2'], spaceId);
    expect(execution().status).toBe(ExecutionStatus.COMPLETED);
    expect(started).toBe(2);
  });

  it('skips Owner checks until a synchronous child finishes', async () => {
    await start(wait + retry);
    const run = execution();
    run.status = ExecutionStatus.WAITING_FOR_CHILD;
    const step = [...fixture.stepExecutionRepositoryMock.stepExecutions.values()].find(
      ({ stepId }) => stepId === 'pause'
    );
    if (!step) throw new Error('Missing parked step');
    step.state = { executionId: 'child' };
    const child = { ...run, id: 'child', status: ExecutionStatus.RUNNING };
    fixture.workflowExecutionRepositoryMock.workflowExecutions.set('child', child);
    authenticate.mockClear();
    await fixture.resumeWorkflow(true);
    expect(authenticate).not.toHaveBeenCalled();
    child.status = ExecutionStatus.COMPLETED;
    authenticate.mockRejectedValueOnce({ statusCode: 503 });
    await expect(fixture.resumeWorkflow(true)).resolves.toEqual({
      retryIdentityVerification: true,
    });
    expect(authenticate).toHaveBeenCalledTimes(1);
  });

  it('continues an existing Owner run after disabling new starts', async () => {
    await start(wait + retry);
    current({ enabled: false });
    await fixture.resumeWorkflowAtScheduledTime();
    expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
  });

  it('defers transient Initiator lookup failures without losing the response', async () => {
    await start(approval + retry, 'initiator');
    await approve();
    getApiKey.mockRejectedValueOnce({ statusCode: 503 });
    await expect(fixture.resumeWorkflow(true)).resolves.toEqual({
      retryIdentityVerification: true,
    });
    expect(execution().context?.resumeInput).toEqual({ approved: true });
    await fixture.resumeWorkflow(true);
    expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
  });

  it('resumes a UIAM Initiator when Security verifies the key creator', async () => {
    await start(wait + retry, 'initiator');
    Object.assign(fixture.fakeKibanaRequest.headers, { authorization: 'ApiKey essu_test' });
    authenticate.mockResolvedValueOnce({ username: owner.username, enabled: true });
    getApiKey.mockClear();
    await fixture.resumeWorkflowAtScheduledTime();
    expect(getApiKey).not.toHaveBeenCalled();
    expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
  });

  it('resolves a UIAM key from the credential without trusting an enriched fake request', async () => {
    await start(wait + retry, 'initiator');
    const authorization = 'ApiKey essu_test';
    Object.assign(fixture.fakeKibanaRequest.headers, { authorization });
    const profile = fixture.dependencies.coreStart.userProfile.getCurrentProfileId;
    profile.mockImplementationOnce(async ({ request }) =>
      request === fixture.fakeKibanaRequest ? owner.profile_uid : 'different'
    );
    await expect(fixture.resumeWorkflowAtScheduledTime()).rejects.toThrow('initiator credential');
    expect(profile).toHaveBeenLastCalledWith({
      request: expect.objectContaining({ headers: expect.objectContaining({ authorization }) }),
    });
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('rejects a different realm when the Initiator has no profile UID', async () => {
    await start(wait + retry, 'initiator');
    execution().effectiveIdentity = {
      type: 'user',
      mode: 'initiator',
      username: owner.username,
      realm: owner.realm,
    };
    getApiKey.mockResolvedValueOnce({
      api_keys: [{ id: 'key', username: owner.username, realm: 'other' }],
    });
    await expect(fixture.resumeWorkflowAtScheduledTime()).rejects.toThrow('initiator credential');
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('never continues an Initiator wait on an approver credential', async () => {
    await start(wait + retry, 'initiator');
    authenticate.mockResolvedValueOnce({ username: 'bob', enabled: true });
    await expect(fixture.resumeWorkflowAtScheduledTime()).rejects.toThrow('initiator credential');
    expect(execution().status).toBe(ExecutionStatus.FAILED);
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('rejects a new Initiator run before the first step until admission is supported', async () => {
    await expect(
      fixture.runWorkflow({
        workflowId: 'workflow',
        executionId,
        workflowYaml: `name: Test\nversion: '1'\nenabled: true\ntriggers: [{ type: manual }]\nsettings: { run_as: initiator }\nsteps:\n${retry}`,
        effectiveIdentity: { ...identity, mode: 'initiator' },
      })
    ).rejects.toThrow("Run as initiator isn't supported");
    expect(execution().status).toBe(ExecutionStatus.FAILED);
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('fails before the next step if the parked task lost Alice’s credential', async () => {
    await start(wait + retry, 'initiator');
    authenticate.mockRejectedValueOnce({ statusCode: 401 });
    await expect(fixture.resumeWorkflowAtScheduledTime()).rejects.toThrow('initiator credential');
    expect(execution()).toMatchObject({
      status: ExecutionStatus.FAILED,
      error: { type: 'InitiatorExecutionError' },
    });
    expect(fixture.scopedActionsClientMock.execute).not.toHaveBeenCalled();
  });

  it('does not continue a delayed retry with a different profile for the same username', async () => {
    await start(retry, 'initiator');
    expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
    getApiKey.mockResolvedValueOnce({
      api_keys: [{ id: 'key', username: owner.username, realm: owner.realm, profile_uid: 'other' }],
    });
    await expect(fixture.resumeWorkflowAtScheduledTime()).rejects.toThrow('initiator credential');
    expect(execution().status).toBe(ExecutionStatus.FAILED);
    expect(fixture.scopedActionsClientMock.execute).toHaveBeenCalledTimes(1);
  });
});
