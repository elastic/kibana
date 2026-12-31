/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import {
  authenticateOwnerCredentialRequest,
  checkOwnerProfilesExecuteAccess,
  getOwnerCredentialId,
  getOwnerCredentialParams,
  verifyStoredOwnerCredential,
  withVerifiedOwnerCredential,
} from './owner_credential';
import { WorkflowsManagementApiActions } from '../../common/privileges';

describe('owner credential', () => {
  const owner = { profile_uid: 'uid1', username: 'alice', realm: 'native' };
  const workflow = {
    workflowUid: 'uid',
    run_as_activation_id: 'activation',
    run_as_owner: owner,
    id: 'reusable-name',
  };
  const params = {
    workflowUid: 'uid',
    activationId: 'activation',
    spaceId: 'space',
    owner,
  };

  it('binds the identity to the space, creator, document and activation', () => {
    expect(getOwnerCredentialParams(workflow, 'space')).toEqual(params);
    expect(getOwnerCredentialId(params)).toBe('uid:activation');
  });

  it.each([
    { workflowUid: undefined },
    { run_as_activation_id: undefined },
    { run_as_owner: undefined },
    { run_as_owner: { ...owner, profile_uid: undefined } },
  ])('refuses incomplete metadata (%j)', (patch) => {
    expect(getOwnerCredentialParams({ ...workflow, ...patch }, 'space')).toBeUndefined();
  });

  describe('checkOwnerProfilesExecuteAccess', () => {
    const createDeps = () => {
      const core = coreMock.createStart();
      const bulkGet = jest.mocked(core.userProfile.bulkGet);
      bulkGet.mockResolvedValue([
        { uid: 'uid1', enabled: true },
        { uid: 'uid2', enabled: false },
      ] as Awaited<ReturnType<typeof core.userProfile.bulkGet>>);
      const atSpace = jest.fn().mockResolvedValue({ hasPrivilegeUids: ['uid1', 'uid2'] });
      const authz = {
        actions: { api: { get: (action: string) => `api:${action}` } },
        checkUserProfilesPrivileges: jest.fn().mockReturnValue({ atSpace }),
      };
      return { authz, atSpace, bulkGet, userProfile: core.userProfile };
    };

    it('returns only enabled profiles with workflow execute privileges', async () => {
      const { authz, atSpace, userProfile } = createDeps();
      const allowed = await checkOwnerProfilesExecuteAccess(
        { authz, userProfile },
        'space',
        new Set(['uid1', 'uid2'])
      );
      expect(allowed).toEqual({ allowed: new Set(['uid1']), unavailable: new Set() });
      expect(atSpace).toHaveBeenCalledWith('space', {
        kibana: [`api:${WorkflowsManagementApiActions.execute}`],
      });
    });

    it('never grants a UID that also has an error and rejects unrelated error details', async () => {
      const { authz, atSpace, userProfile } = createDeps();
      atSpace.mockResolvedValue({
        hasPrivilegeUids: ['uid1'],
        errors: { count: 1, details: { uid1: { type: 'exception', reason: 'unavailable' } } },
      });
      const check = (uid: string) =>
        checkOwnerProfilesExecuteAccess({ authz, userProfile }, 'space', new Set([uid]));
      expect(await check('uid1')).toEqual({ allowed: new Set(), unavailable: new Set(['uid1']) });
      expect(await check('uid2')).toBeNull();
    });

    it('returns null when authz is absent, error details are missing, or a check throws', async () => {
      const { authz, atSpace, bulkGet, userProfile } = createDeps();
      expect(
        await checkOwnerProfilesExecuteAccess({ userProfile }, 'space', new Set(['uid1']))
      ).toBeNull();
      atSpace.mockResolvedValueOnce({ hasPrivilegeUids: [], errors: { count: 1 } });
      expect(
        await checkOwnerProfilesExecuteAccess({ authz, userProfile }, 'space', new Set(['uid1']))
      ).toBeNull();
      bulkGet.mockRejectedValueOnce(new Error('es down'));
      expect(
        await checkOwnerProfilesExecuteAccess({ authz, userProfile }, 'space', new Set(['uid1']))
      ).toBeNull();
    });
  });

  describe('authenticateOwnerCredentialRequest & verifyStoredOwnerCredential', () => {
    const createAuthDeps = () => {
      const core = coreMock.createStart();
      const request = httpServerMock.createKibanaRequest({ spaceId: 'space' });
      const authenticate = jest.fn().mockResolvedValue({ username: owner.username, enabled: true });
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      scoped.asCurrentUser.security.authenticate.mockImplementation(authenticate);
      jest.spyOn(core.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
      const withRequest = jest.fn(async (_id, _expected, cb) => cb(request));
      return { core, request, authenticate, withRequest };
    };

    it('authenticates matching enabled users and maps failures consistently', async () => {
      const { core, request, authenticate } = createAuthDeps();
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'valid', request }
      );

      const otherSpace = httpServerMock.createKibanaRequest({ spaceId: 'other' });
      expect(
        await authenticateOwnerCredentialRequest(otherSpace, params, core.elasticsearch)
      ).toEqual({ status: 'unavailable' });

      authenticate
        .mockRejectedValueOnce({ statusCode: 401 })
        .mockRejectedValueOnce({ meta: { statusCode: 401 } })
        .mockRejectedValueOnce({ statusCode: 403 })
        .mockRejectedValueOnce({ meta: { statusCode: 403 } })
        .mockRejectedValueOnce({ statusCode: 503 })
        .mockResolvedValueOnce({ username: owner.username, enabled: false })
        .mockResolvedValueOnce({ username: 'bob', enabled: true });

      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'needs_repair' }
      );
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'needs_repair' }
      );
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'access_denied' }
      );
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'access_denied' }
      );
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'unavailable' }
      );
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'access_denied' }
      );
      expect(await authenticateOwnerCredentialRequest(request, params, core.elasticsearch)).toEqual(
        { status: 'unavailable' }
      );
    });

    it('distinguishes not-found and decryption failures from mismatches and missing stores', async () => {
      const { core, request, withRequest } = createAuthDeps();
      const isNotFoundError = SavedObjectsErrorHelpers.isNotFoundError;
      class DecryptionError extends Error {}
      const isDecryptionError = (error: Error) => error instanceof DecryptionError;

      expect(
        await verifyStoredOwnerCredential(params, {
          credentials: { withRequest },
          elasticsearch: core.elasticsearch,
          isNotFoundError,
          isDecryptionError,
        })
      ).toEqual({ status: 'valid' });
      expect(withRequest).toHaveBeenCalledWith('uid:activation', { params }, expect.any(Function));

      const callback = jest.fn(async (scopedRequest) => {
        expect(scopedRequest).toBe(request);
        return 'ok';
      });
      expect(
        await withVerifiedOwnerCredential(
          params,
          {
            credentials: { withRequest },
            elasticsearch: core.elasticsearch,
            isNotFoundError,
            isDecryptionError,
          },
          callback
        )
      ).toEqual({ status: 'valid', value: 'ok' });
      expect(callback).toHaveBeenCalledWith(request);

      expect(
        await verifyStoredOwnerCredential(params, {
          elasticsearch: core.elasticsearch,
          isNotFoundError,
          isDecryptionError,
        })
      ).toEqual({ status: 'unavailable' });

      withRequest.mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError());
      expect(
        await verifyStoredOwnerCredential(params, {
          credentials: { withRequest },
          elasticsearch: core.elasticsearch,
          isNotFoundError,
          isDecryptionError,
        })
      ).toEqual({ status: 'needs_repair' });

      withRequest.mockRejectedValueOnce(new DecryptionError('cannot decrypt'));
      expect(
        await verifyStoredOwnerCredential(params, {
          credentials: { withRequest },
          elasticsearch: core.elasticsearch,
          isNotFoundError,
          isDecryptionError,
        })
      ).toEqual({ status: 'needs_repair' });

      withRequest.mockRejectedValueOnce(new Error('mismatch'));
      expect(
        await verifyStoredOwnerCredential(params, {
          credentials: { withRequest },
          elasticsearch: core.elasticsearch,
          isNotFoundError,
          isDecryptionError,
        })
      ).toEqual({ status: 'unavailable' });

      // Errors thrown inside the caller's callback must propagate untouched rather than
      // being reclassified as credential failures.
      await expect(
        withVerifiedOwnerCredential(
          params,
          {
            credentials: { withRequest },
            elasticsearch: core.elasticsearch,
            isNotFoundError,
            isDecryptionError,
          },
          async () => {
            throw SavedObjectsErrorHelpers.createGenericNotFoundError();
          }
        )
      ).rejects.toThrow();
    });
  });
});
