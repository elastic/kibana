/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { WorkflowExecutionEngineModel } from '@kbn/workflows';
import { type StoredWorkflow, withBulkOwnerRequests } from './resolve_owner_request';
import { withRunRequest } from './resolve_run_request';
import type { ContextDependencies } from '../workflow_context_manager/types';

const resolveRunRequest = (args: Parameters<typeof withRunRequest>[0]) =>
  withRunRequest(args, async (result) => result);

const workflowWith = (runAs?: string): WorkflowExecutionEngineModel => ({
  id: 'workflow-1',
  name: 'Workflow',
  enabled: true,
  definition: {
    name: 'Workflow',
    version: '1',
    enabled: true,
    triggers: [],
    steps: [],
    ...(runAs ? { settings: { run_as: runAs } } : {}),
  },
  yaml: 'name: Workflow',
  isTestRun: false,
});

describe('resolveRunRequest', () => {
  const starterRequest = httpServerMock.createKibanaRequest();

  it('runs a workflow without run_as with the starter, as the starter', async () => {
    const result = await resolveRunRequest({ starterRequest, workflow: workflowWith() });

    expect(result).toEqual({ starterRequest, runRequest: starterRequest });
  });

  it.each(['owner', 'initiator'])('refuses %s even with an inherited account', async (mode) => {
    await expect(
      resolveRunRequest({
        starterRequest,
        workflow: workflowWith(` ${mode.toUpperCase()} `),
        inheritedIdentity: {
          type: 'service_account',
          id: 'kibana/parent',
          inheritedFrom: { workloadId: 'parent-workflow' },
        },
      })
    ).rejects.toThrow(
      mode === 'initiator'
        ? 'Choose Owner or a service account'
        : `Run as ${mode} isn't supported on this path yet.`
    );
  });

  it('starts a service account run with the starter, acting as the service account', async () => {
    const result = await resolveRunRequest({
      starterRequest,
      workflow: workflowWith('kibana/runner'),
    });

    expect(result.starterRequest).toBe(starterRequest);
    expect(result.runRequest).toBe(starterRequest);
    expect(result.effectiveIdentity).toEqual({ type: 'service_account', id: 'kibana/runner' });
  });

  it('prefers the identity inherited from the parent over settings.run_as', async () => {
    const inheritedIdentity = {
      type: 'service_account' as const,
      id: 'kibana/parent',
      inheritedFrom: { workloadId: 'parent-workflow' },
    };

    const result = await resolveRunRequest({
      starterRequest,
      workflow: workflowWith('kibana/runner'),
      inheritedIdentity,
    });

    expect(result.effectiveIdentity).toEqual(inheritedIdentity);
  });

  it.each(['owner', 'initiator', 'OWNER'])(
    'refuses reserved user run_as mode "%s" even when inheritedIdentity is provided',
    async (runAs) => {
      const inheritedIdentity = {
        type: 'service_account' as const,
        id: 'kibana/parent',
        inheritedFrom: { workloadId: 'parent-workflow' },
      };
      await expect(
        resolveRunRequest({ starterRequest, workflow: workflowWith(runAs) })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(
        resolveRunRequest({ starterRequest, workflow: workflowWith(runAs), inheritedIdentity })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
    }
  );

  it('consumes pre-validated bulkOwnerResolved entries without repeating parent privilege checks', async () => {
    const ownerWorkflow = workflowWith('owner');
    const stored: StoredWorkflow = {
      enabled: true,
      definition: ownerWorkflow.definition,
      workflowUid: 'uid-1',
      run_as_activation_id: 'act-1',
      run_as_owner: { profile_uid: 'u_alice', username: 'alice', realm: 'native' },
      owner_id: 'u_alice',
      spaceId: 'default',
    };
    const ownerRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });
    const effectiveIdentity = {
      type: 'user' as const,
      mode: 'owner' as const,
      username: 'alice',
      realm: 'native',
      profileUid: 'u_alice',
      activationId: 'act-1',
    };
    const { authz } = securityMock.createStart();
    const dependencies = {
      coreStart: coreMock.createStart(),
      authz,
    } as unknown as ContextDependencies;

    const result = await resolveRunRequest({
      starterRequest,
      workflow: ownerWorkflow,
      admission: {
        path: 'bulk',
        stored,
        spaceId: 'default',
        dependencies,
        context: { triggeredBy: 'workflow_step' },
        bulkOwnerResolved: new Map([[stored, { runRequest: ownerRequest, effectiveIdentity }]]),
      },
    });

    expect(result).toEqual({
      starterRequest,
      runRequest: ownerRequest,
      effectiveIdentity,
    });
    expect(authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
  });

  it('does not replay the bulk callback when the callback throws an application error', async () => {
    const stored: StoredWorkflow = {
      enabled: true,
      definition: workflowWith('owner').definition,
      workflowUid: 'uid-1',
      run_as_activation_id: 'act-1',
      run_as_owner: { profile_uid: 'u_alice', username: 'alice', realm: 'native' },
      owner_id: 'u_alice',
      spaceId: 'default',
    };
    const coreStart = coreMock.createStart();
    const { authz } = securityMock.createStart();
    const atSpace = jest.fn().mockResolvedValue({ hasPrivilegeUids: ['u_alice'] });
    authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
    coreStart.userProfile.bulkGet.mockResolvedValue([
      { uid: 'u_alice', enabled: true, user: { username: 'alice' }, data: {} },
    ]);
    const scoped = elasticsearchServiceMock.createScopedClusterClient();
    scoped.asCurrentUser.security.authenticate.mockResolvedValue({
      username: 'alice',
      enabled: true,
    } as never);
    jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);

    const ownerCredentials = taskManagerMock.createCredentialClient();
    const ownerRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });
    const closed = jest.fn();
    ownerCredentials.withRequest.mockImplementation(async (id, _expected, cb) => {
      try {
        return await cb(ownerRequest);
      } finally {
        closed(id);
      }
    });

    const callback = jest.fn(async () => {
      expect(closed).not.toHaveBeenCalled();
      throw new Error('bulk schedule boom');
    });

    await expect(
      withBulkOwnerRequests(
        [
          { workflow: stored, spaceId: 'default' },
          { workflow: { ...stored, workflowUid: 'uid-2' }, spaceId: 'default' },
        ],
        { coreStart, authz, ownerCredentials },
        callback
      )
    ).rejects.toThrow('bulk schedule boom');
    expect(callback).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
