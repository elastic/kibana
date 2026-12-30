/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import {
  ExecutionCredentialDecryptionError,
  ExecutionCredentialError,
} from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import { OwnerCredentialProvider, registerOwnerCredentialOwner } from './owner_credential_provider';
import type { WorkflowCrudDeps } from './types';
import type { WorkflowProperties } from '../storage/workflow_storage';

const owner = { username: 'alice', profile_uid: 'u_alice', realm: 'native1' };
const ownerType = 'workflow:owner-identity';
const credentialId = 'uid:first';
const expected = {
  params: { owner, spaceId: 'default', workflowUid: 'uid', activationId: 'first' },
};
const document: WorkflowProperties = {
  name: 'Workflow',
  enabled: false,
  tags: [],
  triggerTypes: [],
  yaml: 'settings:\n  run_as: owner',
  definition: null,
  valid: false,
  createdBy: 'alice',
  lastUpdatedBy: 'bob',
  spaceId: 'default',
  deleted_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  owner_id: owner.profile_uid,
  access_control: { access_mode: 'private', entries: [] },
  workflowUid: 'uid',
  run_as_activation_id: 'first',
  run_as_owner: owner,
};
const serviceAccount = {
  ...document,
  yaml: 'settings:\n  run_as: kibana/test',
  run_as_activation_id: undefined,
};
const result = (...documents: WorkflowProperties[]) => ({
  _shards: { failed: 0 },
  timed_out: false,
  hits: { hits: documents.map((_source) => ({ _source })) },
});

const setup = (overrides?: Partial<WorkflowCrudDeps>) => {
  const request = httpServerMock.createKibanaRequest();
  const taskRequest = httpServerMock.createKibanaRequest();
  const core = coreMock.createStart();
  const authc = jest.mocked(core.security.authc);
  authc.getPrincipal.mockReturnValue({
    type: 'user',
    username: owner.username,
    userProfileId: owner.profile_uid,
  });
  authc.getCurrentUser.mockReturnValue(
    securityServiceMock.createMockAuthenticatedUser({ username: owner.username })
  );
  const authenticate = jest.fn().mockResolvedValue({ username: owner.username, enabled: true });
  const scoped = elasticsearchServiceMock.createScopedClusterClient();
  scoped.asCurrentUser.security.authenticate.mockImplementation(authenticate);
  jest.spyOn(core.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
  const bulkGet = jest.mocked(core.userProfile.bulkGet);
  bulkGet.mockResolvedValue([{ uid: owner.profile_uid, enabled: true }] as Awaited<
    ReturnType<typeof core.userProfile.bulkGet>
  >);
  const authz = securityMock.createStart().authz;
  const atSpace = jest.fn().mockResolvedValue({ hasPrivilegeUids: [owner.profile_uid] });
  authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
  const ownerCredentials = taskManagerMock.createCredentialClient();
  ownerCredentials.withRequest.mockImplementation(async (_id, _expected, cb) => cb(taskRequest));
  const search = jest.fn().mockResolvedValue(result(document));
  const logger = loggerMock.create();
  const provider = new OwnerCredentialProvider({
    logger,
    authz,
    ownerCredentials,
    getCoreStart: () => core,
    runAsModesEnabled: true,
    workflowStorage: { getClient: jest.fn().mockReturnValue({ search }) },
    ...overrides,
  } as WorkflowCrudDeps);
  return {
    provider,
    request,
    authc,
    authz,
    atSpace,
    bulkGet,
    credentials: ownerCredentials,
    taskRequest,
    authenticate,
    client: core.elasticsearch.client,
    search,
    logger,
  };
};

describe('OwnerCredentialProvider', () => {
  it('registers the workflow owner identity credential owner type', () => {
    const setupContract = taskManagerMock.createSetup();
    const client = registerOwnerCredentialOwner(setupContract);
    expect(setupContract.registerCredentialOwner).toHaveBeenCalledWith(ownerType);
    expect(client).toBeDefined();
  });

  it('activates only on entry, including a draft without a definition', async () => {
    const { provider, credentials, request, search } = setup();
    await provider.afterWrite(serviceAccount, document, request);
    expect(credentials.create).toHaveBeenCalledWith(credentialId, expected, {
      request,
      cloneApiKey: true,
    });
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: { filter: [{ term: { workflowUid: 'uid' } }, { term: { spaceId: 'default' } }] },
        },
        allow_partial_search_results: false,
      })
    );
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it('never replaces the credential on an ordinary save or a soft delete', async () => {
    const { provider, request, credentials, authc } = setup();
    await provider.afterWrite(document, { ...document, lastUpdatedBy: 'bob' }, request);
    await provider.afterWrite(document, { ...document, deleted_at: new Date() }, request);
    await provider.afterWrite(null, serviceAccount, request);
    expect(authc.getPrincipal).not.toHaveBeenCalled();
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it('keeps reads and cleanup available when disabled but never provisions', async () => {
    const { provider, credentials, request } = setup({ runAsModesEnabled: false });
    await provider.afterWrite(undefined, document, request);
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
    expect(await provider.status(document)).toEqual({ run_as_needs_repair: false });
    await provider.afterWrite(document, serviceAccount, request);
    expect(credentials.removeIfExists).toHaveBeenCalledWith(credentialId);
  });

  it('uses only the original UID and activation for delayed cleanup', async () => {
    const { provider, credentials } = setup();
    await provider.invalidate(document);
    await provider.invalidate({
      ...document,
      workflowUid: 'recreated',
      run_as_activation_id: 'second',
    });
    await provider.invalidate(serviceAccount);
    expect(credentials.removeIfExists.mock.calls).toEqual([[credentialId], ['recreated:second']]);
  });

  it('logs Task Manager causes server-side without disclosing them in thrown errors', async () => {
    const { provider, request, credentials, logger } = setup();
    credentials.create.mockRejectedValue(new Error(credentialId));
    credentials.replace.mockRejectedValue(new Error(credentialId));
    await expect(provider.afterWrite(null, document, request)).rejects.toThrow(
      'The workflow owner credential is unavailable.'
    );
    expect(logger.warn).toHaveBeenCalledWith(
      `Failed to store workflow owner credential: ${credentialId}`,
      {
        labels: {
          workflow_uid: document.workflowUid,
          space_id: document.spaceId,
          activation_id: document.run_as_activation_id,
        },
      }
    );
    credentials.withRequest.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    expect(await provider.status(document)).toEqual({ run_as_needs_repair: true });
    await expect(provider.repair(document, request)).rejects.toThrow(
      'The workflow owner credential is unavailable.'
    );
    credentials.removeIfExists.mockRejectedValue(new Error(credentialId));
    await expect(provider.invalidate(document)).rejects.toThrow(
      'The workflow owner credential is unavailable.'
    );
    expect(logger.warn).toHaveBeenCalledWith(
      `Failed to remove workflow owner credential: ${credentialId}`,
      {
        labels: {
          workflow_uid: document.workflowUid,
          activation_id: document.run_as_activation_id,
        },
      }
    );
  });

  it('authenticates only the request verified against the complete credential expectation', async () => {
    const { provider, credentials, taskRequest, client, authz, atSpace } = setup();
    expect(await provider.status(serviceAccount)).toEqual({});
    expect(credentials.withRequest).not.toHaveBeenCalled();
    expect(await provider.status(document)).toEqual({ run_as_needs_repair: false });
    expect(authz.checkUserProfilesPrivileges).toHaveBeenCalledWith(new Set(['u_alice']));
    expect(atSpace).toHaveBeenCalledWith('default', {
      kibana: [authz.actions.api.get(WorkflowsManagementApiActions.execute)],
    });
    expect(credentials.withRequest).toHaveBeenCalledWith(
      credentialId,
      expected,
      expect.any(Function)
    );
    expect(client.asScoped).toHaveBeenCalledWith(taskRequest);
  });

  it.each([
    { workflowUid: undefined },
    { run_as_activation_id: undefined },
    { run_as_owner: undefined },
    { run_as_owner: { ...owner, profile_uid: undefined } },
    { run_as_owner: { ...owner, realm: '' } },
    { managed: true },
    { owner_id: 'other' },
  ])('cannot recover missing or unsupported metadata from other fields (%#)', async (patch) => {
    const { provider, credentials, request } = setup();
    const invalid = { ...document, ...patch };
    expect(await provider.status(invalid)).toEqual({ run_as_error: 'missing_metadata' });
    await provider.afterWrite(null, invalid, request);
    await expect(provider.repair(invalid, request)).rejects.toThrow(
      'Cannot repair Run as: missing or inconsistent owner metadata.'
    );
    expect(credentials.withRequest).not.toHaveBeenCalled();
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('refuses another profile even with the same name and realm', async () => {
    const { provider, request, authc, credentials } = setup();
    authc.getPrincipal.mockReturnValue({ type: 'user', username: 'alice', userProfileId: 'other' });
    await expect(provider.afterWrite(null, document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(credentials.withRequest).not.toHaveBeenCalled();
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('refuses absent, inconclusive and cross-space callers', async () => {
    const { provider, request, authc, credentials } = setup();
    const otherSpace = httpServerMock.createKibanaRequest({ spaceId: 'other' });
    await provider.afterWrite(null, document);
    await expect(provider.afterWrite(null, document, otherSpace)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    await expect(provider.repair(document, otherSpace)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    authc.getPrincipal.mockReturnValue(null);
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('checks live space access before testing or replacing the credential', async () => {
    const { provider, request, credentials, atSpace } = setup();
    atSpace.mockResolvedValue({ hasPrivilegeUids: [] });
    expect(await provider.status(document)).toEqual({ run_as_error: 'access_denied' });
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    await expect(provider.afterWrite(null, document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    atSpace.mockResolvedValue({ hasPrivilegeUids: [], errors: { count: 1 } });
    expect(await provider.status(document)).toEqual({ run_as_error: 'unavailable' });
    expect(credentials.withRequest).not.toHaveBeenCalled();
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('treats undecryptable credentials as repairable while keeping mismatches unavailable', async () => {
    const { provider, request, credentials } = setup();
    credentials.withRequest.mockRejectedValueOnce(
      new ExecutionCredentialDecryptionError(credentialId, 'decrypt failed')
    );
    expect(await provider.status(document)).toEqual({ run_as_needs_repair: true });

    credentials.withRequest.mockRejectedValueOnce(
      new ExecutionCredentialDecryptionError(credentialId, 'decrypt failed')
    );
    await provider.repair(document, request);
    expect(credentials.replace).toHaveBeenCalledWith(credentialId, expected, {
      request,
      cloneApiKey: true,
    });
    expect(credentials.create).not.toHaveBeenCalled();
  });

  it('never treats mismatched or inconclusive credential metadata as a missing credential', async () => {
    const { provider, request, credentials } = setup();
    credentials.withRequest.mockRejectedValue(
      new ExecutionCredentialError(credentialId, 'mismatch')
    );
    expect(await provider.status(document)).toEqual({ run_as_error: 'unavailable' });
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('denies access when the owner user profile is disabled', async () => {
    const { provider, request, credentials, bulkGet } = setup();
    bulkGet.mockResolvedValue([{ uid: owner.profile_uid, enabled: false }] as Awaited<
      ReturnType<typeof bulkGet>
    >);
    expect(await provider.status(document)).toEqual({ run_as_error: 'access_denied' });
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    await expect(provider.afterWrite(null, document, request)).rejects.toMatchObject({
      output: { statusCode: 403 },
    });
    expect(credentials.withRequest).not.toHaveBeenCalled();
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('distinguishes failed authentication, denial, disabled user, outages and a different authenticated user', async () => {
    const { provider, authenticate } = setup();
    authenticate
      .mockRejectedValueOnce({ statusCode: 401 })
      .mockRejectedValueOnce({ statusCode: 403 })
      .mockRejectedValueOnce({ statusCode: 503 })
      .mockResolvedValueOnce({ username: owner.username, enabled: false })
      .mockResolvedValueOnce({ username: 'bob', enabled: true });
    expect(await provider.status(document)).toEqual({ run_as_needs_repair: true });
    expect(await provider.status(document)).toEqual({ run_as_error: 'access_denied' });
    expect(await provider.status(document)).toEqual({ run_as_error: 'unavailable' });
    expect(await provider.status(document)).toEqual({ run_as_error: 'access_denied' });
    expect(await provider.status(document)).toEqual({ run_as_error: 'unavailable' });
  });

  it('leaves a usable credential alone on repair', async () => {
    const { provider, request, credentials } = setup();
    await provider.repair(document, request);
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
  });

  it('falls back to creating the credential on repair when it was never stored', async () => {
    const { provider, request, credentials } = setup();
    credentials.withRequest.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    credentials.replace.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    await provider.repair(document, request);
    expect(credentials.replace).toHaveBeenCalledWith(credentialId, expected, {
      request,
      cloneApiKey: true,
    });
    expect(credentials.create).toHaveBeenCalledWith(credentialId, expected, {
      request,
      cloneApiKey: true,
    });
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it('verifies that a repair actually restored a usable credential', async () => {
    const { provider, request, credentials } = setup();
    credentials.withRequest.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    await provider.repair(document, request);
    expect(credentials.withRequest).toHaveBeenCalledTimes(2);
    credentials.withRequest.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it('repairs in place under concurrency without removing the other repair', async () => {
    const { provider, request, credentials, authenticate } = setup();
    authenticate
      .mockRejectedValueOnce({ statusCode: 401 })
      .mockRejectedValueOnce({ statusCode: 401 });
    await Promise.all([provider.repair(document, request), provider.repair(document, request)]);
    expect(credentials.replace).toHaveBeenCalledTimes(2);
    expect(credentials.replace).toHaveBeenCalledWith(credentialId, expected, {
      request,
      cloneApiKey: true,
    });
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it('treats a concurrent create conflict during repair as success when the credential is now healthy', async () => {
    const { provider, request, credentials } = setup();
    credentials.withRequest.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    credentials.replace.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    credentials.create.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createConflictError('so', credentialId)
    );

    await expect(provider.repair(document, request)).resolves.toBeUndefined();
    expect(credentials.withRequest).toHaveBeenCalledTimes(2);
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it('still fails with 503 on a repair conflict if the credential remains unusable', async () => {
    const { provider, request, credentials } = setup();
    credentials.withRequest.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    credentials.replace.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    credentials.create.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createConflictError('so', credentialId)
    );

    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });

  it.each([
    result(),
    result(serviceAccount),
    result({ ...document, run_as_activation_id: 'second' }),
    result({ ...document, workflowUid: 'recreated' }),
  ])('removes only the stale activation after a racing write or purge (%#)', async (after) => {
    const { provider, request, credentials, search } = setup();
    search.mockResolvedValueOnce(after);
    await expect(provider.afterWrite(null, document, request)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(credentials.removeIfExists.mock.calls).toEqual([[credentialId]]);
    credentials.withRequest.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError()
    );
    search.mockResolvedValueOnce(result(document)).mockResolvedValueOnce(after);
    await expect(provider.repair(document, request)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(credentials.removeIfExists.mock.calls).toEqual([[credentialId], [credentialId]]);
    expect(credentials.create).toHaveBeenCalledTimes(1);
    expect(credentials.replace).toHaveBeenCalledTimes(1);
  });

  it('rejects stale, deleted and inconclusive reads before repair without guessing at cleanup', async () => {
    const { provider, request, credentials, search } = setup();
    for (const response of [
      result(),
      result({ ...document, deleted_at: new Date() }),
      result({ ...document, run_as_owner: undefined }),
      result({ ...document, run_as_activation_id: 'second' }),
      result(document, document),
      { ...result(), timed_out: true },
      { ...result(), _shards: { failed: 1 } },
    ]) {
      search.mockResolvedValueOnce(response);
      await expect(provider.repair(document, request)).rejects.toThrow();
    }
    expect(credentials.create).not.toHaveBeenCalled();
    expect(credentials.replace).not.toHaveBeenCalled();
    expect(credentials.removeIfExists).not.toHaveBeenCalled();
  });
});
