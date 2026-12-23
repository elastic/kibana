/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';

import type { KibanaRequest } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import type { CheckPrivileges, CheckPrivilegesResponse } from '@kbn/security-plugin-types-server';

import { BINDING_CLOCK_SKEW_TOLERANCE_MS } from './credentials';
import type { ServiceAccountCredentialStore } from './credentials';
import {
  ES_SERVICE_ACCOUNT_MAX_ROLES,
  ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH,
} from './es_role_limits';
import { EsServiceAccounts } from './es_service_accounts';
import { serviceAccountsMetrics } from './metrics';
import { UIAM_SERVICE_ACCOUNT_MAX_ROLES } from './uiam_role_limits';
import { licenseMock } from '../../common/licensing/index.mock';
import { SERVICE_ACCOUNT_NAME_MAX_LENGTH } from '../../common/service_accounts';
import { auditLoggerMock, auditServiceMock } from '../audit/mocks';
import { securityMock } from '../mocks';

jest.mock('./metrics', () => ({
  ...jest.requireActual('./metrics'),
  serviceAccountsMetrics: {
    recordOperation: jest.fn(),
    recordRollbackFailure: jest.fn(),
    measureTokenExchange: jest.fn((_params: unknown, exchange: () => Promise<unknown>) =>
      exchange()
    ),
  },
}));

const ACCOUNT_PATH = '/_security/service/kibana/nightshift-relay';
/** Kibana only ever manages user-managed accounts, so the GET asks for that type explicitly. */
const READ_ACCOUNT = { method: 'GET', path: ACCOUNT_PATH, querystring: { type: 'user_managed' } };
/** A read that reports the account's creator also asks for the creator's user profile. */
const READ_ACCOUNT_WITH_CREATOR = {
  ...READ_ACCOUNT,
  querystring: { type: 'user_managed', with_profile_uid: true },
};
const CREDENTIALS_PATH = `${ACCOUNT_PATH}/credential`;
const TOKEN_PATH = `${CREDENTIALS_PATH}/token/kibana-managed`;
/** The shape Elasticsearch returns for a GET of an account's credentials. */
const accountCredentials = (tokenNames: string[] = []) => ({
  tokens: Object.fromEntries(tokenNames.map((tokenName) => [tokenName, {}])),
});

const clusterPrivilegesResponse = (authorized: boolean) =>
  ({
    hasAllRequested: authorized,
    privileges: { elasticsearch: { cluster: [{ privilege: 'manage_security', authorized }] } },
  }) as unknown as CheckPrivilegesResponse;

/** A credential document left behind by an account that is no longer there. */
const staleCredential = () => ({
  serviceAccountId: 'kibana/nightshift-relay',
  namespace: 'kibana',
  name: 'nightshift-relay',
  tokenName: 'kibana-managed',
  createdAt: '2026-09-21T00:00:00.000Z',
  createdBy: { type: 'user' as const, username: 'user' },
  token: 'AAEAAWtpYmFuYS9...',
});

/** An Elasticsearch error response with the given status. */
const esError = (statusCode: number) =>
  new errors.ResponseError(
    securityMock.createApiResponse({ statusCode, body: { error: 'failed' } })
  );

/** The shape Elasticsearch returns for a scoped GET of a user-managed account. */
const accountEntry = (overrides = {}) => ({
  'kibana/nightshift-relay': {
    type: 'user_managed',
    roles: ['superuser'],
    enabled: true,
    ...overrides,
  },
});

describe('EsServiceAccounts', () => {
  const createParams = { name: 'nightshift-relay', roles: ['viewer', 'editor'] };

  const createdAccount = {
    id: 'kibana/nightshift-relay',
    name: 'nightshift-relay',
    roles: ['viewer', 'editor'],
  };

  let serviceAccounts: EsServiceAccounts;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;
  let clusterClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>;
  let credentialStore: jest.Mocked<ServiceAccountCredentialStore>;
  let license: ReturnType<typeof licenseMock.create>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let request: KibanaRequest;
  let getCurrentUser: jest.Mock;
  let getCurrentUserProfileId: jest.Mock;
  let getUserProfiles: jest.Mock;
  let mockCheckPrivileges: jest.Mocked<CheckPrivileges>;
  let audit: ReturnType<typeof auditServiceMock.create>;
  let auditLogger: ReturnType<typeof auditLoggerMock.create>;

  /** Queues the transport responses for the happy path: pre-flight miss, PUT, token. */
  const mockHappyPath = () => {
    esClient.asCurrentUser.transport.request
      .mockResolvedValueOnce({}) // pre-flight GET: no such account
      .mockResolvedValueOnce({ created: true }) // PUT
      .mockResolvedValueOnce({ created: true, token: { value: 'AAEAAWtpYmFuYS9...' } });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    logger = loggingSystemMock.createLogger();
    license = licenseMock.create();
    license.isEnabled.mockReturnValue(true);

    esClient = elasticsearchServiceMock.createScopedClusterClient();
    clusterClient = elasticsearchServiceMock.createClusterClient();
    clusterClient.asScoped.mockReturnValue(esClient);

    credentialStore = {
      set: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(true),
      getDecrypted: jest.fn().mockResolvedValue(null),
      findExisting: jest.fn().mockResolvedValue(new Set()),
      getCreatedAt: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<ServiceAccountCredentialStore>;

    mockCheckPrivileges = { globally: jest.fn() } as unknown as jest.Mocked<CheckPrivileges>;
    mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(true));

    request = httpServerMock.createKibanaRequest();
    getCurrentUser = jest.fn().mockReturnValue(mockAuthenticatedUser({ roles: ['superuser'] }));
    getCurrentUserProfileId = jest.fn().mockResolvedValue(null);
    getUserProfiles = jest.fn().mockResolvedValue([]);
    auditLogger = auditLoggerMock.create();
    audit = auditServiceMock.create();
    audit.asScoped.mockReturnValue(auditLogger);

    serviceAccounts = new EsServiceAccounts({
      requestLifetimeMs: 600_000,
      logger,
      license,
      clusterClient,
      checkPrivilegesWithRequest: jest.fn().mockReturnValue(mockCheckPrivileges),
      audit,
      credentialStore,
      canEncrypt: true,
      getCurrentUser,
      getCurrentUserProfileId,
      getUserProfiles,
    });
  });

  describe('#create', () => {
    it('persists the description in Elasticsearch and returns it to callers', async () => {
      mockHappyPath();
      const description = 'Reads events for investigation workflows.';
      await expect(
        serviceAccounts.create(request, { ...createParams, description })
      ).resolves.toEqual({
        ...createdAccount,
        description,
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'PUT', body: { roles: createParams.roles, description } })
      );
    });

    it('sends the initials and color with the account and reports them back', async () => {
      mockHappyPath();

      await expect(
        serviceAccounts.create(request, { ...createParams, initials: ' NR ', color: '#1a2b3c' })
      ).resolves.toEqual({ ...createdAccount, initials: 'NR', color: '#1a2b3c' });

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[1][0]).toEqual({
        method: 'PUT',
        path: ACCOUNT_PATH,
        body: { roles: ['viewer', 'editor'], initials: 'NR', color: '#1a2b3c' },
        querystring: { refresh: 'wait_for' },
      });
    });

    it('sends one of the initials and the color without the other', async () => {
      mockHappyPath();

      await expect(
        serviceAccounts.create(request, { ...createParams, initials: '🙂' })
      ).resolves.toEqual({ ...createdAccount, initials: '🙂' });

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[1][0].body).toStrictEqual({ roles: ['viewer', 'editor'], initials: '🙂' });
    });

    it('sends neither the initials nor the color when there are none', async () => {
      mockHappyPath();

      const created = await serviceAccounts.create(request, {
        ...createParams,
        initials: '  ',
      });

      expect(Object.keys(created).sort()).toEqual(['id', 'name', 'roles']);
      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[1][0].body).toStrictEqual({ roles: ['viewer', 'editor'] });
    });

    it.each([
      ['initials of more than two characters', { initials: 'NRX' }],
      ['a color that is not a hex color', { color: 'red' }],
    ])('rejects %s before creating an account', async (_, avatar) => {
      await expect(
        serviceAccounts.create(request, { ...createParams, ...avatar })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects platform assumers, which only UIAM supports', async () => {
      await expect(
        serviceAccounts.create(request, { ...createParams, platformAssumers: ['relay'] })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('creates the account when the list of platform assumers is empty', async () => {
      mockHappyPath();
      await expect(
        serviceAccounts.create(request, { ...createParams, platformAssumers: [] })
      ).resolves.toEqual(createdAccount);
    });

    it('rejects an oversized description before creating an account', async () => {
      await expect(
        serviceAccounts.create(request, { ...createParams, description: 'x'.repeat(1001) })
      ).rejects.toThrow();
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('creates the account, mints its token and stores the credential', async () => {
      mockHappyPath();

      await expect(serviceAccounts.create(request, createParams)).resolves.toEqual(createdAccount);

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[0][0]).toEqual(READ_ACCOUNT);
      expect(calls[1][0]).toEqual({
        method: 'PUT',
        path: ACCOUNT_PATH,
        body: { roles: ['viewer', 'editor'] },
        querystring: { refresh: 'wait_for' },
      });
      expect(calls[2][0]).toEqual({ method: 'POST', path: TOKEN_PATH });
      // No read-back: the principal and the name are the ones just written, so a completed
      // creation has no remaining way to fail.
      expect(calls).toHaveLength(3);

      expect(serviceAccountsMetrics.recordOperation).toHaveBeenCalledWith({
        operation: 'create',
        backend: 'stack',
      });

      expect(credentialStore.set).toHaveBeenCalledWith(
        expect.objectContaining({
          serviceAccountId: 'kibana/nightshift-relay',
          namespace: 'kibana',
          name: 'nightshift-relay',
          tokenName: 'kibana-managed',
          token: 'AAEAAWtpYmFuYS9...',
        })
      );
    });

    it('never reports the token to the caller', async () => {
      mockHappyPath();

      const created = await serviceAccounts.create(request, createParams);

      expect(Object.keys(created).sort()).toEqual(['id', 'name', 'roles']);
      expect(JSON.stringify(created)).not.toContain('AAEAAW');
    });

    // The creator's own roles never reach the account: Elasticsearch reports none at all for an
    // API key, and copying a user's would recreate the borrowed identity the feature replaces.
    it("assigns the requested roles regardless of the creator's", async () => {
      getCurrentUser.mockReturnValue(
        mockAuthenticatedUser({
          authentication_type: 'api_key',
          roles: [],
          api_key: { id: 'key-id', name: 'key-name', managed_by: 'elasticsearch' },
        })
      );
      mockHappyPath();

      await expect(serviceAccounts.create(request, createParams)).resolves.toEqual(createdAccount);

      expect(esClient.asCurrentUser.transport.request.mock.calls[1][0]).toEqual(
        expect.objectContaining({ body: { roles: ['viewer', 'editor'] } })
      );
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('drops duplicate roles, keeping first occurrences in order', async () => {
      mockHappyPath();

      await expect(
        serviceAccounts.create(request, { ...createParams, roles: ['viewer', 'editor', 'viewer'] })
      ).resolves.toEqual(createdAccount);

      expect(esClient.asCurrentUser.transport.request.mock.calls[1][0]).toEqual(
        expect.objectContaining({ body: { roles: ['viewer', 'editor'] } })
      );
    });

    // Elasticsearch role names are case-sensitive, so these are two different roles.
    it('keeps roles that differ only in case', async () => {
      mockHappyPath();
      const roles = ['Viewer', 'viewer'];

      await expect(serviceAccounts.create(request, { ...createParams, roles })).resolves.toEqual({
        ...createdAccount,
        roles,
      });

      expect(esClient.asCurrentUser.transport.request.mock.calls[1][0]).toEqual(
        expect.objectContaining({ body: { roles } })
      );
    });

    // The two backends cap roles differently, so UIAM's lower cap must not leak into this one.
    it(`accepts more roles than UIAM allows, up to ${ES_SERVICE_ACCOUNT_MAX_ROLES}`, async () => {
      mockHappyPath();
      const roles = Array.from({ length: ES_SERVICE_ACCOUNT_MAX_ROLES }, (_, i) => `role-${i}`);
      expect(roles.length).toBeGreaterThan(UIAM_SERVICE_ACCOUNT_MAX_ROLES);

      await expect(
        serviceAccounts.create(request, { ...createParams, roles })
      ).resolves.toMatchObject({ roles });

      expect(esClient.asCurrentUser.transport.request.mock.calls[1][0]).toEqual(
        expect.objectContaining({ body: { roles } })
      );
    });

    it(`rejects more than ${ES_SERVICE_ACCOUNT_MAX_ROLES} distinct roles with a 400 before writing anything`, async () => {
      const roles = Array.from({ length: ES_SERVICE_ACCOUNT_MAX_ROLES + 1 }, (_, i) => `role-${i}`);

      await expect(
        serviceAccounts.create(request, { ...createParams, roles })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining('`roles`'),
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it(`accepts a role name of ${ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH} characters, the most Elasticsearch allows`, async () => {
      mockHappyPath();
      const roles = ['a'.repeat(ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH)];

      await expect(
        serviceAccounts.create(request, { ...createParams, roles })
      ).resolves.toMatchObject({ roles });
    });

    it(`rejects a role name longer than ${ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH} characters with a 400 before writing anything`, async () => {
      const roles = ['a'.repeat(ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH + 1)];

      await expect(
        serviceAccounts.create(request, { ...createParams, roles })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining('`roles.0`'),
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it("rejects an omitted `roles` with a 400 rather than granting the creator's privileges", async () => {
      await expect(
        serviceAccounts.create(request, { name: 'nightshift-relay' } as never)
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        message: expect.stringContaining('`roles`'),
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 409 when the name is taken, without writing anything', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry());

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 409 },
      });

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
      expect(credentialStore.set).not.toHaveBeenCalled();
    });

    // Accounts can be written to this namespace without Kibana, so an account as wide as
    // Elasticsearch allows still has to read as "taken".
    it.each([
      [
        'as many roles as Elasticsearch allows',
        { roles: new Array(ES_SERVICE_ACCOUNT_MAX_ROLES).fill('viewer') },
      ],
      [
        'as long a role name as Elasticsearch allows',
        { roles: ['a'.repeat(ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH)] },
      ],
    ])('rejects with a 409 when the taken account holds %s', async (_, entry) => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry(entry));

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 409 },
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'more roles than Elasticsearch itself allows',
        { roles: new Array(ES_SERVICE_ACCOUNT_MAX_ROLES + 1).fill('viewer') },
      ],
      [
        'a longer role name than Elasticsearch itself allows',
        { roles: ['a'.repeat(ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH + 1)] },
      ],
    ])('refuses an account with %s', async (_, entry) => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry(entry));

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });
    });

    // A third account type, a renamed field, or a role list outside Elasticsearch's own limits
    // would otherwise read as "the name is free", and the PUT that follows is a full replacement.
    it('refuses rather than overwriting an account it cannot read', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        'kibana/nightshift-relay': { type: 'user_managed', roles: 'superuser', enabled: true },
      });

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
      expect(credentialStore.set).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('in an unrecognized shape')
      );
    });

    it('treats a built-in account at the same principal as absent', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({
          'kibana/nightshift-relay': { type: 'built_in', role_descriptor: {} },
        })
        .mockResolvedValueOnce({ created: true })
        .mockResolvedValueOnce({ created: true, token: { value: 'token' } });

      await expect(serviceAccounts.create(request, createParams)).resolves.toEqual(createdAccount);
    });

    it('rejects with a 403 when security features are disabled', async () => {
      license.isEnabled.mockReturnValue(false);

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 424 when saved object encryption is unavailable', async () => {
      serviceAccounts = new EsServiceAccounts({
        requestLifetimeMs: 600_000,
        logger,
        license,
        clusterClient,
        checkPrivilegesWithRequest: jest.fn().mockReturnValue(mockCheckPrivileges),
        audit,
        credentialStore,
        canEncrypt: false,
        getCurrentUser,
        getCurrentUserProfileId: jest.fn().mockResolvedValue(null),
        getUserProfiles: jest.fn().mockResolvedValue([]),
      });

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 424 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects a name that could escape the Elasticsearch path', async () => {
      await expect(
        serviceAccounts.create(request, { ...createParams, name: '../_cluster/settings' })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects an empty `roles` rather than writing an account with none', async () => {
      await expect(
        serviceAccounts.create(request, { ...createParams, roles: [] })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('rolls back the token and the account when the credential cannot be stored', async () => {
      mockHappyPath();
      credentialStore.set.mockRejectedValue(new Error('encryption key rotated'));

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
        'encryption key rotated'
      );

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[3][0]).toEqual({ method: 'DELETE', path: TOKEN_PATH });
      expect(calls[4][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
      // A rejected `set` does not prove Elasticsearch never committed the document.
      expect(credentialStore.delete).toHaveBeenCalledWith('kibana/nightshift-relay');
    });

    it('still rolls back Elasticsearch when the credential delete fails', async () => {
      mockHappyPath();
      credentialStore.set.mockRejectedValue(new Error('encryption key rotated'));
      credentialStore.delete.mockRejectedValue(new Error('saved objects index read-only'));

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
        'encryption key rotated'
      );

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[3][0]).toEqual({ method: 'DELETE', path: TOKEN_PATH });
      expect(calls[4][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(
          'Failed to delete the credential of partially created service account'
        )
      );
      expect(serviceAccountsMetrics.recordRollbackFailure).toHaveBeenCalledWith('credential');
    });

    it('leaves the account in place when a concurrent create already minted its token', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({}) // pre-flight GET: no such account
        .mockResolvedValueOnce({ created: true }) // PUT
        .mockRejectedValueOnce(
          Object.assign(new Error('version_conflict_engine_exception'), { statusCode: 409 })
        );

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 409 },
      });

      // Only the pre-flight, the PUT and the token attempt: nothing the winner made is deleted.
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(3);
      expect(credentialStore.set).not.toHaveBeenCalled();
      expect(credentialStore.delete).not.toHaveBeenCalled();
    });

    // The forced account delete exists for exactly this case: Elasticsearch refuses an unforced
    // delete while a token remains, so a token Kibana could not delete must not also stop the
    // account from going away.
    it('still deletes the account when the token delete fails', async () => {
      mockHappyPath();
      esClient.asCurrentUser.transport.request.mockRejectedValueOnce(
        new Error('cluster unreachable')
      );
      credentialStore.set.mockRejectedValue(new Error('encryption key rotated'));

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
        'encryption key rotated'
      );

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[3][0]).toEqual({ method: 'DELETE', path: TOKEN_PATH });
      expect(calls[4][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to delete the token of partially created service account')
      );
    });

    it('surfaces the original failure even when the rollback itself fails', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({ created: true })
        .mockResolvedValueOnce({ created: true, token: { value: 'token' } })
        .mockRejectedValue(new Error('cluster unreachable'));
      credentialStore.set.mockRejectedValue(new Error('encryption key rotated'));

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
        'encryption key rotated'
      );

      // Both deletes were attempted, and neither failure replaced the error the caller needs.
      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[4][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to roll back partially created service account')
      );
      // The account may still be alive, and this credential is the only record of the token it
      // holds, so it outlives a rollback that could not remove the account.
      expect(credentialStore.delete).not.toHaveBeenCalled();

      // Counted separately, since one rollback can strand more than one resource.
      expect(serviceAccountsMetrics.recordRollbackFailure).toHaveBeenCalledWith('token');
      expect(serviceAccountsMetrics.recordRollbackFailure).toHaveBeenCalledWith('account');
      // The credential store's failure carries no status.
      expect(serviceAccountsMetrics.recordOperation).toHaveBeenCalledWith({
        operation: 'create',
        backend: 'stack',
        errorType: '_OTHER',
      });
    });

    // Attribution is worth an extra lookup, but never worth throwing away an account
    // Elasticsearch already created. The lookup reaches Elasticsearch on most of its paths.
    it('creates the account even when the user profile lookup rejects', async () => {
      mockHappyPath();
      getCurrentUser.mockReturnValue(
        mockAuthenticatedUser({ roles: ['superuser'], profile_uid: undefined })
      );
      getCurrentUserProfileId.mockRejectedValue(new Error('profile index unavailable'));

      await expect(serviceAccounts.create(request, createParams)).resolves.toEqual(createdAccount);

      // Recorded without the profile id rather than not recorded at all.
      expect(credentialStore.set).toHaveBeenCalledWith(
        expect.objectContaining({
          createdBy: { type: 'user', username: 'user' },
        })
      );
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(3);
    });

    it('logs and rethrows an Elasticsearch failure on the account write', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('illegal_argument_exception'))
        .mockResolvedValueOnce({}); // reconciliation read-back: nothing was committed

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
        'illegal_argument_exception'
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create service account [kibana/nightshift-relay]')
      );
      expect(credentialStore.set).not.toHaveBeenCalled();
    });

    it('counts a failed account write by the status Elasticsearch answered with', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(esError(400))
        .mockResolvedValueOnce({}); // reconciliation read-back: nothing was committed

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow();

      expect(serviceAccountsMetrics.recordOperation).toHaveBeenCalledWith({
        operation: 'create',
        backend: 'stack',
        errorType: '400',
      });
    });

    // A rejected PUT does not prove Elasticsearch never committed it. Without the read-back the
    // account would survive with no token and no credential, and the pre-flight check would then
    // refuse that name on every retry.
    it('removes the account when an ambiguous account write turns out to have committed', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce(accountEntry())
        .mockResolvedValueOnce(accountCredentials()) // no token, so the account is this call's
        .mockResolvedValue({});

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[2][0]).toEqual(READ_ACCOUNT);
      expect(calls[3][0]).toEqual({ method: 'GET', path: CREDENTIALS_PATH });
      expect(calls[4][0]).toEqual({ method: 'DELETE', path: TOKEN_PATH });
      expect(calls[5][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
      expect(credentialStore.set).not.toHaveBeenCalled();
    });

    // The one case that makes the token the discriminator rather than the stored credential: a
    // credential can outlive its account, and reading that leftover as ownership would strand
    // the account this call just wrote.
    it('removes the account when a credential is stored but the account holds no token', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce(accountEntry())
        .mockResolvedValueOnce(accountCredentials())
        .mockResolvedValue({});
      credentialStore.getDecrypted.mockResolvedValue(staleCredential());

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[5][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
      // The leftover goes with it: its token belonged to an account that is gone.
      expect(credentialStore.delete).toHaveBeenCalledWith('kibana/nightshift-relay');
    });

    it('deletes nothing when the failed account write never committed', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce({});

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(3);
      expect(credentialStore.delete).not.toHaveBeenCalled();
    });

    // This call failed before minting anything, so a token on the account means a concurrent
    // create put it there. That account is not this call's to remove.
    it('leaves the account alone when it already holds the managed token', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce(accountEntry())
        .mockResolvedValueOnce(accountCredentials(['kibana-managed']));

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(4);
      expect(credentialStore.delete).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('it already holds a [kibana-managed] token')
      );
    });

    // A token an operator minted under another name says nothing about who owns the account.
    it('removes the account when its only token is not the one Kibana mints', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce(accountEntry())
        .mockResolvedValueOnce(accountCredentials(['operator-token']))
        .mockResolvedValue({});

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[5][0]).toEqual({
        method: 'DELETE',
        path: ACCOUNT_PATH,
        querystring: { force: 'true' },
      });
    });

    it('surfaces the original failure when the reconciliation read itself fails', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockRejectedValueOnce(new Error('cluster unreachable'));

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(3);
      expect(credentialStore.delete).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Could not determine whether the failed create')
      );
      expect(serviceAccountsMetrics.recordRollbackFailure).toHaveBeenCalledWith('account');
    });

    // The response is not validated, so this pins the behavior that keeps that safe: a shape
    // without `tokens` raises, and "I cannot tell" must not read as "no token". The alternative
    // is force-deleting an account a concurrent create owns.
    it('leaves the account alone when the token read comes back unreadable', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce(accountEntry())
        .mockResolvedValueOnce({ count: 1 }); // no `tokens`

      await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('socket hang up');

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(4);
      expect(credentialStore.delete).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Could not determine whether the failed create')
      );
    });

    it('sends the trimmed description with the account and reports it back', async () => {
      mockHappyPath();

      await expect(
        serviceAccounts.create(request, {
          ...createParams,
          description: ' Relays the nightshift alerts. ',
        })
      ).resolves.toEqual({ ...createdAccount, description: 'Relays the nightshift alerts.' });

      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[1][0]).toEqual({
        method: 'PUT',
        path: ACCOUNT_PATH,
        body: { roles: ['viewer', 'editor'], description: 'Relays the nightshift alerts.' },
        querystring: { refresh: 'wait_for' },
      });
    });

    it('leaves a blank description out of the account write', async () => {
      mockHappyPath();

      const created = await serviceAccounts.create(request, {
        ...createParams,
        description: '   ',
      });

      expect(Object.keys(created).sort()).toEqual(['id', 'name', 'roles']);
      const calls = esClient.asCurrentUser.transport.request.mock.calls;
      expect(calls[1][0].body).toStrictEqual({ roles: ['viewer', 'editor'] });
    });

    it('refuses rather than overwriting an account whose description it cannot read', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ description: 42 })
      );

      await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
    });

    describe('audit', () => {
      const createEvent = (outcome: 'success' | 'failure') =>
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'service_account_create',
            category: ['iam'],
            type: ['user', 'creation'],
            outcome,
          }),
        });

      it('logs a `success` event naming the created account, scoped to the request', async () => {
        mockHappyPath();

        await serviceAccounts.create(request, createParams);

        expect(audit.asScoped).toHaveBeenCalledWith(request);
        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(createEvent('success'));
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            user: { target: { id: 'kibana/nightshift-relay', name: 'nightshift-relay' } },
            message:
              'User has created service account [id=kibana/nightshift-relay, name=nightshift-relay]',
          })
        );
      });

      it('logs a `failure` event with the name when the caller is not authorized', async () => {
        mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow();

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(createEvent('failure'));
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            user: { target: { name: 'nightshift-relay' } },
            error: {
              code: 'Error',
              message:
                'Cannot create a service account: missing `manage_security` cluster privilege',
            },
          })
        );
      });

      it('logs a `failure` event without a target when the refused name did not validate', async () => {
        mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

        await expect(
          serviceAccounts.create(request, { ...createParams, name: '../_cluster/settings' })
        ).rejects.toMatchObject({ output: { statusCode: 403 } });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(createEvent('failure'));
        expect(auditLogger.log.mock.calls[0][0]).not.toHaveProperty('user');
      });

      it('logs nothing when security features are disabled', async () => {
        license.isEnabled.mockReturnValue(false);

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow();

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when the name is taken', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry());

        await expect(serviceAccounts.create(request, createParams)).rejects.toMatchObject({
          output: { statusCode: 409 },
        });

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when the name did not validate', async () => {
        await expect(
          serviceAccounts.create(request, { ...createParams, name: '../_cluster/settings' })
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when the credential cannot be stored and the account is rolled back', async () => {
        mockHappyPath();
        credentialStore.set.mockRejectedValueOnce(new Error('encryption failed'));

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
          'encryption failed'
        );

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      const leftBehindEvent = expect.objectContaining({
        event: expect.objectContaining({ action: 'service_account_create', outcome: 'unknown' }),
        user: { target: { id: 'kibana/nightshift-relay', name: 'nightshift-relay' } },
        error: { code: 'Error', message: 'encryption failed' },
        message:
          'Failed attempt to create service account [id=kibana/nightshift-relay, name=nightshift-relay], which might have been left behind',
      });

      it('logs `unknown` naming the account when the rollback cannot delete it', async () => {
        mockHappyPath();
        credentialStore.set.mockRejectedValueOnce(new Error('encryption failed'));
        esClient.asCurrentUser.transport.request
          .mockResolvedValueOnce({}) // token delete
          .mockRejectedValueOnce(new Error('account delete failed'));

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
          'encryption failed'
        );

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(leftBehindEvent);
      });

      it('logs nothing when only the token delete of the rollback fails', async () => {
        mockHappyPath();
        credentialStore.set.mockRejectedValueOnce(new Error('encryption failed'));
        esClient.asCurrentUser.transport.request
          .mockRejectedValueOnce(new Error('token delete failed'))
          .mockResolvedValueOnce({}); // forced account delete

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
          'encryption failed'
        );

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when only the credential delete of the rollback fails', async () => {
        mockHappyPath();
        credentialStore.set.mockRejectedValueOnce(new Error('encryption failed'));
        credentialStore.delete.mockRejectedValueOnce(new Error('credential delete failed'));

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
          'encryption failed'
        );

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs `unknown` when a failed account write cannot be reconciled', async () => {
        esClient.asCurrentUser.transport.request
          .mockResolvedValueOnce({}) // pre-flight GET: no such account
          .mockRejectedValueOnce(new Error('encryption failed')) // PUT
          .mockRejectedValueOnce(new Error('read failed')); // reconciliation GET

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
          'encryption failed'
        );

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(leftBehindEvent);
      });

      it('logs nothing when a failed account write is confirmed never to have committed', async () => {
        esClient.asCurrentUser.transport.request
          .mockResolvedValueOnce({}) // pre-flight GET
          .mockRejectedValueOnce(new Error('write failed')) // PUT
          .mockResolvedValueOnce({}); // reconciliation GET: still absent

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('write failed');

        expect(auditLogger.log).not.toHaveBeenCalled();
      });

      it('logs nothing when the account left after a failed write is removed', async () => {
        esClient.asCurrentUser.transport.request
          .mockResolvedValueOnce({}) // pre-flight GET
          .mockRejectedValueOnce(new Error('write failed')) // PUT
          .mockResolvedValueOnce(accountEntry()) // reconciliation GET: present
          .mockResolvedValueOnce(accountCredentials()) // no token: ours
          .mockResolvedValueOnce({}) // token delete
          .mockResolvedValueOnce({}); // forced account delete

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('write failed');

        expect(auditLogger.log).not.toHaveBeenCalled();
        expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(6);
      });

      it('logs `unknown` when the account left after a failed write cannot be removed', async () => {
        esClient.asCurrentUser.transport.request
          .mockResolvedValueOnce({}) // pre-flight GET
          .mockRejectedValueOnce(new Error('encryption failed')) // PUT
          .mockResolvedValueOnce(accountEntry()) // reconciliation GET: present
          .mockResolvedValueOnce(accountCredentials()) // no token: ours
          .mockResolvedValueOnce({}) // token delete
          .mockRejectedValueOnce(new Error('account delete failed'));

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow(
          'encryption failed'
        );

        expect(auditLogger.log).toHaveBeenCalledWith(leftBehindEvent);
      });

      it("logs nothing when the account left after a failed write is a concurrent create's", async () => {
        esClient.asCurrentUser.transport.request
          .mockResolvedValueOnce({}) // pre-flight GET
          .mockRejectedValueOnce(new Error('write failed')) // PUT
          .mockResolvedValueOnce(accountEntry()) // reconciliation GET: present
          .mockResolvedValueOnce(accountCredentials(['kibana-managed'])); // holds a token: not ours

        await expect(serviceAccounts.create(request, createParams)).rejects.toThrow('write failed');

        expect(auditLogger.log).not.toHaveBeenCalled();
        expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(4);
      });
    });
  });

  describe('#list', () => {
    const QUERY_PATH = '/_security/_query/service';
    /** One item as the query API reports it. */
    const queried = (username: string, overrides = {}) => ({
      username,
      type: 'user_managed',
      roles: ['viewer'],
      enabled: true,
      ...overrides,
    });

    it('queries one page of user-managed accounts sorted by principal and joins the credentials', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        total: 2,
        count: 2,
        service_accounts: [
          queried('acme/billing', { enabled: false, roles: ['billing_read'] }),
          queried('kibana/nightshift-relay', { description: 'Runs investigation workflows.' }),
        ],
      });
      credentialStore.findExisting.mockResolvedValue(new Set(['kibana/nightshift-relay']));

      const result = await serviceAccounts.list(request);

      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: QUERY_PATH,
        querystring: { with_profile_uid: true },
        body: { size: 101, sort: ['username'] },
      });
      expect(credentialStore.findExisting).toHaveBeenCalledWith([
        'acme/billing',
        'kibana/nightshift-relay',
      ]);
      expect(result).toEqual({
        serviceAccounts: [
          {
            id: 'acme/billing',
            name: 'billing',
            roles: ['billing_read'],
            enabled: false,
            assumable: false,
          },
          {
            id: 'kibana/nightshift-relay',
            name: 'nightshift-relay',
            description: 'Runs investigation workflows.',
            roles: ['viewer'],
            enabled: true,
            assumable: true,
          },
        ],
      });
      expect(result).not.toHaveProperty('nextPage');
    });

    describe('creator', () => {
      const user = { username: 'ada', realm: 'saml1', realm_type: 'saml' };

      it('names a user by the full name on their profile', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a', { created_by: user, created_by_profile_uid: 'u_ada' }),
            queried('kibana/b', { created_by: user, created_by_profile_uid: 'u_ada' }),
          ],
        });
        getUserProfiles.mockResolvedValueOnce([
          { uid: 'u_ada', user: { username: 'ada', full_name: 'Ada Lovelace' } },
        ]);

        const { serviceAccounts: entries } = await serviceAccounts.list(request);

        // One lookup per page, and one uid per person however many accounts they created.
        expect(getUserProfiles).toHaveBeenCalledTimes(1);
        expect(getUserProfiles).toHaveBeenCalledWith(new Set(['u_ada']));
        expect(entries.map(({ createdBy }) => createdBy)).toEqual([
          { type: 'user', username: 'ada', userProfileId: 'u_ada', displayName: 'Ada Lovelace' },
          { type: 'user', username: 'ada', userProfileId: 'u_ada', displayName: 'Ada Lovelace' },
        ]);
      });

      it('names a user by username when they have no profile or no full name', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a', { created_by: user }),
            queried('kibana/b', {
              created_by: { ...user, username: 'bob' },
              created_by_profile_uid: 'u_bob',
            }),
          ],
        });
        getUserProfiles.mockResolvedValueOnce([{ uid: 'u_bob', user: { username: 'bob' } }]);

        const { serviceAccounts: entries } = await serviceAccounts.list(request);

        expect(entries.map(({ createdBy }) => createdBy)).toEqual([
          { type: 'user', username: 'ada' },
          { type: 'user', username: 'bob', userProfileId: 'u_bob' },
        ]);
      });

      it('names an API key and the person who owns it', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a', {
              created_by: { ...user, api_key: { id: 'key-1', name: 'deploy' } },
              created_by_profile_uid: 'u_ada',
            }),
            // No profile and no key name: the owner's username still names the person.
            queried('kibana/b', { created_by: { ...user, api_key: { id: 'key-2' } } }),
          ],
        });
        getUserProfiles.mockResolvedValueOnce([
          { uid: 'u_ada', user: { username: 'ada', full_name: 'Ada Lovelace' } },
        ]);

        const { serviceAccounts: entries } = await serviceAccounts.list(request);

        expect(entries.map(({ createdBy }) => createdBy)).toEqual([
          {
            type: 'api_key',
            variant: 'stack',
            apiKeyId: 'key-1',
            apiKeyName: 'deploy',
            userProfileId: 'u_ada',
            displayName: 'Ada Lovelace',
          },
          { type: 'api_key', variant: 'stack', apiKeyId: 'key-2', displayName: 'ada' },
        ]);
      });

      it('reports an API key that a service account owns as the key, named by the account', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a', {
              created_by: {
                username: 'kibana/automation',
                realm: '_service_account',
                realm_type: '_service_account',
                api_key: { id: 'key-1', name: 'automation-key' },
              },
            }),
          ],
        });

        const [entry] = (await serviceAccounts.list(request)).serviceAccounts;

        // A write made with an API key is that key, as a workload binder records it, so the key
        // is kept rather than collapsed into the service account behind it.
        expect(entry.createdBy).toEqual({
          type: 'api_key',
          variant: 'stack',
          apiKeyId: 'key-1',
          apiKeyName: 'automation-key',
          displayName: 'kibana/automation',
        });
      });

      it('names a service account by its principal', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a', {
              created_by: {
                username: 'kibana/automation',
                realm: '_service_account',
                realm_type: '_service_account',
              },
            }),
          ],
        });

        const [entry] = (await serviceAccounts.list(request)).serviceAccounts;

        expect(entry.createdBy).toEqual({
          type: 'service_account',
          serviceAccountId: 'kibana/automation',
        });
        expect(getUserProfiles).not.toHaveBeenCalled();
      });

      it('falls back to usernames when the profiles cannot be read', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a', { created_by: user, created_by_profile_uid: 'u_ada' }),
          ],
        });
        getUserProfiles.mockRejectedValueOnce(new Error('profile index unavailable'));

        const [entry] = (await serviceAccounts.list(request)).serviceAccounts;

        expect(entry.createdBy).toEqual({ type: 'user', username: 'ada', userProfileId: 'u_ada' });
        // The profile service logs the failure itself, so the fallback adds no second warning.
        expect(logger.warn).not.toHaveBeenCalled();
        expect(logger.debug).toHaveBeenCalledWith(
          expect.stringContaining('Naming 1 service account creator(s) by username')
        );
      });

      it('lists again without profile uids when Elasticsearch cannot look up the profiles', async () => {
        esClient.asCurrentUser.transport.request
          .mockRejectedValueOnce(esError(500))
          .mockResolvedValueOnce({ service_accounts: [queried('kibana/a', { created_by: user })] });

        const [entry] = (await serviceAccounts.list(request)).serviceAccounts;

        expect(esClient.asCurrentUser.transport.request).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({ querystring: { with_profile_uid: true } })
        );
        expect(esClient.asCurrentUser.transport.request).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({ querystring: { with_profile_uid: false } })
        );
        expect(entry.createdBy).toEqual({ type: 'user', username: 'ada' });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Failed to list service accounts with creator profiles, so retrying without them'
          )
        );
      });

      it.each([403, 400])('does not list again after a %d', async (statusCode) => {
        esClient.asCurrentUser.transport.request.mockRejectedValueOnce(esError(statusCode));

        await expect(serviceAccounts.list(request)).rejects.toMatchObject({ statusCode });
        expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
      });

      it('omits a creator Elasticsearch did not record, or reported in an unrecognized shape', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: [
            queried('kibana/a'),
            queried('kibana/b', { created_by: { realm: 'x' } }),
          ],
        });
        // The credential names whoever asked Kibana to create the account. That is not what
        // Elasticsearch recorded, so it never stands in for a missing creator.
        credentialStore.findExisting.mockResolvedValue(new Set(['kibana/a', 'kibana/b']));

        const { serviceAccounts: entries } = await serviceAccounts.list(request);

        // An unreadable creator costs the creator, not the account.
        expect(entries.map(({ id }) => id)).toEqual(['kibana/a', 'kibana/b']);
        expect(entries[0]).not.toHaveProperty('createdBy');
        expect(entries[1]).not.toHaveProperty('createdBy');
        expect(getUserProfiles).not.toHaveBeenCalled();
        // Only the unreadable one is worth a warning. A missing creator is expected.
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Elasticsearch reported the creator of 1 service account(s) in an unrecognized shape, so they are reported without one: [kibana/b]. First error:'
          )
        );
      });

      it('warns once per page about unreadable creators, naming only the first ten', async () => {
        esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
          service_accounts: Array.from({ length: 12 }, (_, i) =>
            queried(`kibana/a${String(i).padStart(2, '0')}`, { created_by: 'not an object' })
          ),
        });

        await serviceAccounts.list(request);

        expect(logger.warn).toHaveBeenCalledTimes(1);
        const [[message]] = logger.warn.mock.calls;
        expect(message).toContain('creator of 12 service account(s)');
        expect(message).toContain('kibana/a09] and 2 more.');
        expect(message).not.toContain('kibana/a10');
      });
    });

    it('asks for one more than the page and reports the last principal as the cursor when it arrives', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        total: 3,
        count: 3,
        service_accounts: [queried('kibana/a'), queried('kibana/b'), queried('kibana/c')],
      });

      const result = await serviceAccounts.list(request, { limit: 2 });

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: QUERY_PATH,
        querystring: { with_profile_uid: true },
        body: { size: 3, sort: ['username'] },
      });
      expect(result.serviceAccounts.map(({ id }) => id)).toEqual(['kibana/a', 'kibana/b']);
      expect(result.nextPage).toBe('kibana/b');
      // The extra row is never reported, so its credential is never looked up either.
      expect(credentialStore.findExisting).toHaveBeenCalledWith(['kibana/a', 'kibana/b']);
    });

    it('resumes from the cursor with search_after', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        total: 3,
        count: 1,
        service_accounts: [queried('kibana/c')],
      });

      await serviceAccounts.list(request, { limit: 2, after: 'kibana/b' });

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
        method: 'POST',
        path: QUERY_PATH,
        querystring: { with_profile_uid: true },
        body: { size: 3, sort: ['username'], search_after: ['kibana/b'] },
      });
    });

    it('returns an empty page without consulting the credential store', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        total: 0,
        count: 0,
        service_accounts: [],
      });

      await expect(serviceAccounts.list(request)).resolves.toEqual({ serviceAccounts: [] });

      expect(credentialStore.findExisting).toHaveBeenCalledWith([]);
    });

    it('skips an account whose principal it cannot split and still reports the rest of the page', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        service_accounts: [queried('no-namespace'), queried('kibana/nightshift-relay')],
      });

      const result = await serviceAccounts.list(request);

      // One unreadable account costs that account, not the directory.
      expect(result.serviceAccounts.map(({ id }) => id)).toEqual(['kibana/nightshift-relay']);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Skipping service account [no-namespace]')
      );
      // The credential join only ever sees the accounts that survived.
      expect(credentialStore.findExisting).toHaveBeenCalledWith(['kibana/nightshift-relay']);
    });

    it('takes the cursor from the raw page, so a skipped entry does not rewind paging', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        service_accounts: [
          queried('kibana/a'),
          // Unreadable, and the last account of the page: the cursor still has to step over it.
          queried('no-namespace'),
          queried('kibana/c'),
        ],
      });

      const result = await serviceAccounts.list(request, { limit: 2 });

      expect(result.serviceAccounts.map(({ id }) => id)).toEqual(['kibana/a']);
      expect(result.nextPage).toBe('no-namespace');
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      license.isEnabled.mockReturnValue(false);

      await expect(serviceAccounts.list(request)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(serviceAccounts.list(request)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rethrows Elasticsearch failures', async () => {
      esClient.asCurrentUser.transport.request.mockRejectedValueOnce(new Error('socket hang up'));

      await expect(serviceAccounts.list(request)).rejects.toThrow('socket hang up');
    });

    it('reports the description of each account that has one', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        service_accounts: [
          queried('kibana/a', { description: 'Relays the nightshift alerts.' }),
          queried('kibana/b'),
        ],
      });

      const {
        serviceAccounts: [described, undescribed],
      } = await serviceAccounts.list(request);

      expect(described.description).toBe('Relays the nightshift alerts.');
      expect(undescribed).not.toHaveProperty('description');
    });

    it('omits an empty or null description', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        service_accounts: [
          queried('kibana/a', { description: '' }),
          queried('kibana/b', { description: null }),
        ],
      });

      const { serviceAccounts: entries } = await serviceAccounts.list(request);

      expect(entries[0]).not.toHaveProperty('description');
      expect(entries[1]).not.toHaveProperty('description');
    });

    it('reports the initials and color of each account that has them', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        service_accounts: [
          queried('kibana/a', { initials: 'NR', color: '#1a2b3c' }),
          queried('kibana/b', { initials: '🙂' }),
          queried('kibana/c', { color: '#abc' }),
          queried('kibana/d'),
        ],
      });

      const { serviceAccounts: entries } = await serviceAccounts.list(request);

      expect(entries[0]).toMatchObject({ initials: 'NR', color: '#1a2b3c' });
      expect(entries[1]).toMatchObject({ initials: '🙂' });
      expect(entries[1]).not.toHaveProperty('color');
      expect(entries[2]).toMatchObject({ color: '#abc' });
      expect(entries[2]).not.toHaveProperty('initials');
      expect(entries[3]).not.toHaveProperty('initials');
      expect(entries[3]).not.toHaveProperty('color');
    });

    it.each(['', null, 42, ['NR']])('omits initials and a color of %j', async (value) => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        service_accounts: [queried('kibana/a', { initials: value, color: value })],
      });

      const {
        serviceAccounts: [entry],
      } = await serviceAccounts.list(request);

      expect(entry).not.toHaveProperty('initials');
      expect(entry).not.toHaveProperty('color');
    });
  });

  describe('#lookupAccountAsInternalUser', () => {
    const ACCOUNT_ID = 'kibana/nightshift-relay';
    const signal = new AbortController().signal;

    it('reads the account with Kibana’s own access, and reports when its credential was created', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
      credentialStore.getDecrypted.mockResolvedValue(staleCredential());

      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal })
      ).resolves.toEqual({ status: 'present', credentialCreatedAt: '2026-09-21T00:00:00.000Z' });

      expect(clusterClient.asInternalUser.transport.request).toHaveBeenCalledWith(READ_ACCOUNT, {
        signal,
      });
      expect(clusterClient.asScoped).not.toHaveBeenCalled();
      expect(credentialStore.getDecrypted).toHaveBeenCalledWith(ACCOUNT_ID);
    });

    it('reports an account without a stored credential as present', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());

      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal })
      ).resolves.toEqual({ status: 'present' });
    });

    it('reports a missing account', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce({});

      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal })
      ).resolves.toEqual({ status: 'missing' });
      expect(credentialStore.getDecrypted).not.toHaveBeenCalled();
    });

    it.each([
      [
        'the lookup fails',
        () =>
          clusterClient.asInternalUser.transport.request.mockRejectedValue(
            new Error('unavailable')
          ),
      ],
      [
        'Elasticsearch, or a proxy in front of it, answers 404',
        () => clusterClient.asInternalUser.transport.request.mockRejectedValue(esError(404)),
      ],
      [
        'the answer is not an object',
        () =>
          clusterClient.asInternalUser.transport.request.mockResolvedValueOnce('Unknown resource.'),
      ],
      [
        'the answer is an array',
        () => clusterClient.asInternalUser.transport.request.mockResolvedValueOnce([]),
      ],
      [
        'the answer is an object that is not empty and leaves the account out',
        () =>
          clusterClient.asInternalUser.transport.request.mockResolvedValueOnce({
            message: 'Unknown resource.',
          }),
      ],
      [
        'the answer names only a different account',
        () =>
          clusterClient.asInternalUser.transport.request.mockResolvedValueOnce({
            'kibana/other': accountEntry()[ACCOUNT_ID],
          }),
      ],
      [
        'the account is not reported as user-managed',
        () =>
          clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(
            accountEntry({ type: 'something_new' })
          ),
      ],
      [
        'the lookup is aborted',
        () =>
          clusterClient.asInternalUser.transport.request.mockRejectedValue(
            new errors.RequestAbortedError('Request aborted')
          ),
      ],
      [
        'the credential fails integrity verification',
        () => {
          clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
          credentialStore.getDecrypted.mockRejectedValue(
            new Error('failed integrity verification')
          );
        },
      ],
      [
        'the credential names another account',
        () => {
          clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
          credentialStore.getDecrypted.mockResolvedValue({
            ...staleCredential(),
            serviceAccountId: 'kibana/other',
          });
        },
      ],
    ])('reports unknown when %s', async (_, arrange) => {
      arrange();

      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal })
      ).resolves.toEqual({ status: 'unknown' });
    });

    it('starts no credential read after the account lookup is cancelled', async () => {
      const controller = new AbortController();
      clusterClient.asInternalUser.transport.request.mockImplementationOnce(async () => {
        controller.abort();
        return accountEntry();
      });
      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal: controller.signal })
      ).resolves.toEqual({ status: 'unknown' });
      expect(credentialStore.getDecrypted).not.toHaveBeenCalled();
    });

    it('reports unknown when the signal aborts while the credential is being read', async () => {
      const controller = new AbortController();
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
      credentialStore.getDecrypted.mockImplementation(async () => {
        controller.abort();
        return staleCredential();
      });

      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal: controller.signal })
      ).resolves.toEqual({ status: 'unknown' });
    });

    it.each(['not-an-id', 'elastic/fleet-server'])(
      'reports [%s] as missing, because no workload can run as it',
      async (id) => {
        await expect(serviceAccounts.lookupAccountAsInternalUser(id, { signal })).resolves.toEqual({
          status: 'missing',
        });
        expect(clusterClient.asInternalUser.transport.request).not.toHaveBeenCalled();
      }
    );

    it('reports unknown when security features are disabled', async () => {
      license.isEnabled.mockReturnValue(false);

      await expect(
        serviceAccounts.lookupAccountAsInternalUser(ACCOUNT_ID, { signal })
      ).resolves.toEqual({ status: 'unknown' });
      expect(clusterClient.asInternalUser.transport.request).not.toHaveBeenCalled();
    });
  });

  describe('#get', () => {
    const ACCOUNT_ID = 'kibana/nightshift-relay';

    it('reads the user-managed account and confirms it is assumable', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce(
          accountEntry({ roles: ['viewer'], description: 'Runs investigation workflows.' })
        )
        // The account still holds Kibana's token, so the stored credential describes it.
        .mockResolvedValueOnce(accountCredentials(['kibana-managed']));
      credentialStore.findExisting.mockResolvedValue(new Set([ACCOUNT_ID]));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toEqual({
        id: ACCOUNT_ID,
        name: 'nightshift-relay',
        description: 'Runs investigation workflows.',
        roles: ['viewer'],
        enabled: true,
        assumable: true,
      });

      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith(
        READ_ACCOUNT_WITH_CREATOR,
        { ignore: [404] }
      );
      expect(credentialStore.findExisting).toHaveBeenCalledWith([ACCOUNT_ID]);
    });

    it('reports the creator Elasticsearch recorded, named by their profile', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({
          created_by: { username: 'ada', realm: 'saml1', realm_type: 'saml' },
          created_by_profile_uid: 'u_ada',
        })
      );
      getUserProfiles.mockResolvedValueOnce([
        { uid: 'u_ada', user: { username: 'ada', full_name: 'Ada Lovelace' } },
      ]);

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        createdBy: {
          type: 'user',
          username: 'ada',
          userProfileId: 'u_ada',
          displayName: 'Ada Lovelace',
        },
      });
      expect(getUserProfiles).toHaveBeenCalledWith(new Set(['u_ada']));
    });

    it('reads the account again without a profile uid when Elasticsearch cannot look up the profile', async () => {
      esClient.asCurrentUser.transport.request
        .mockRejectedValueOnce(esError(500))
        .mockResolvedValueOnce(
          accountEntry({ created_by: { username: 'ada', realm: 'saml1', realm_type: 'saml' } })
        );

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        createdBy: { type: 'user', username: 'ada' },
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenNthCalledWith(
        1,
        READ_ACCOUNT_WITH_CREATOR,
        { ignore: [404] }
      );
      expect(esClient.asCurrentUser.transport.request).toHaveBeenNthCalledWith(2, READ_ACCOUNT, {
        ignore: [404],
      });
      expect(getUserProfiles).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Failed to read service account [kibana/nightshift-relay] with creator profiles, so retrying without them'
        )
      );
    });

    it('does not read the account again after a 403', async () => {
      esClient.asCurrentUser.transport.request.mockRejectedValueOnce(esError(403));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).rejects.toMatchObject({
        statusCode: 403,
      });
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
    });

    it('reads an account whose creator it cannot read, and warns about the creator', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ created_by: { username: 42 } })
      );

      const entry = await serviceAccounts.get(request, ACCOUNT_ID);

      expect(entry).not.toHaveProperty('createdBy');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('so they are reported without one: [kibana/nightshift-relay]')
      );
    });

    it('reports an account Kibana cannot assume without asking for its tokens', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry());

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toEqual({
        id: ACCOUNT_ID,
        name: 'nightshift-relay',
        roles: ['superuser'],
        enabled: true,
        assumable: false,
      });

      // An account Kibana never created costs no extra round trip.
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledTimes(1);
    });

    it("stops reporting assumable once the account no longer holds Kibana's token", async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce(accountEntry({ roles: ['viewer'] }))
        // Deleted and recreated through Elasticsearch: the account is back, Kibana's token is
        // not, and the credential document outlived both.
        .mockResolvedValueOnce(accountCredentials([]));
      credentialStore.findExisting.mockResolvedValue(new Set([ACCOUNT_ID]));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toEqual({
        id: ACCOUNT_ID,
        name: 'nightshift-relay',
        roles: ['viewer'],
        enabled: true,
        assumable: false,
      });
    });

    it('ignores tokens an operator deployed under another name', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce(accountEntry({ roles: ['viewer'] }))
        .mockResolvedValueOnce(accountCredentials(['operator-minted']));
      credentialStore.findExisting.mockResolvedValue(new Set([ACCOUNT_ID]));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        assumable: false,
      });
    });

    it('stays assumable when the token check cannot be completed', async () => {
      esClient.asCurrentUser.transport.request
        .mockResolvedValueOnce(accountEntry({ roles: ['viewer'] }))
        // A reader must not be told an account is unmanaged because one call did not land.
        .mockRejectedValueOnce(Boom.forbidden('insufficient privileges'));
      credentialStore.findExisting.mockResolvedValue(new Set([ACCOUNT_ID]));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        assumable: true,
      });
    });

    it('rejects with a 404 when there is no such account', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({});

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(credentialStore.findExisting).not.toHaveBeenCalled();
    });

    it('rejects with a 404 for a built-in account, which is not Kibana to list', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce({
        'elastic/kibana': { type: 'built_in', role_descriptor: {} },
      });

      await expect(serviceAccounts.get(request, 'elastic/kibana')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('reports an id that is not namespace/service as missing, without reaching Elasticsearch', async () => {
      for (const id of ['nightshift-relay', 'kibana/../_cluster', 'a/b/c', '']) {
        await expect(serviceAccounts.get(request, id)).rejects.toMatchObject({
          output: { statusCode: 404 },
        });
      }
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    // An account created outside Kibana is still held to Elasticsearch's own limits, so one at
    // those limits lists fine, and must open fine too.
    it('reads an account with as many roles, and as long a role name, as Elasticsearch allows', async () => {
      const roles = Array.from({ length: ES_SERVICE_ACCOUNT_MAX_ROLES - 1 }, (_, i) => `role-${i}`);
      roles.push('a'.repeat(ES_SERVICE_ACCOUNT_ROLE_NAME_MAX_LENGTH));
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry({ roles }));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        id: ACCOUNT_ID,
        roles,
      });
    });

    it('rejects with a 502 when the account is reported in an unrecognized shape', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ roles: 'viewer' })
      );

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      license.isEnabled.mockReturnValue(false);

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('reports the description Elasticsearch holds for the account', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ description: 'Relays the nightshift alerts.' })
      );

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        description: 'Relays the nightshift alerts.',
      });
    });

    // Elasticsearch caps a description at 1,000 characters on write, so Kibana does not bound it
    // again on read.
    it('reports a description longer than Kibana accepts on create', async () => {
      const description = 'a'.repeat(1001);
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry({ description }));

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        description,
      });
    });

    it('omits the description when Elasticsearch reports none', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry());

      expect(await serviceAccounts.get(request, ACCOUNT_ID)).not.toHaveProperty('description');
    });

    it('answers 502 for a description that is not a string', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ description: 42 })
      );

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });
    });

    it('omits an empty description', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ description: '' })
      );

      expect(await serviceAccounts.get(request, ACCOUNT_ID)).not.toHaveProperty('description');
    });

    it('reports the initials and color Elasticsearch holds for the account', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ initials: 'NR', color: '#1a2b3c' })
      );

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        initials: 'NR',
        color: '#1a2b3c',
      });
    });

    // Elasticsearch does not check a stored value again on read, so Kibana reports what it holds.
    it('reports initials and a color that Kibana would refuse on create', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ initials: 'NRX', color: 'red' })
      );

      await expect(serviceAccounts.get(request, ACCOUNT_ID)).resolves.toMatchObject({
        initials: 'NRX',
        color: 'red',
      });
    });

    it('omits the initials and color when Elasticsearch reports none', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(accountEntry());

      const account = await serviceAccounts.get(request, ACCOUNT_ID);

      expect(account).not.toHaveProperty('initials');
      expect(account).not.toHaveProperty('color');
    });

    it('omits empty initials and an empty color', async () => {
      esClient.asCurrentUser.transport.request.mockResolvedValueOnce(
        accountEntry({ initials: '', color: '' })
      );

      const account = await serviceAccounts.get(request, ACCOUNT_ID);

      expect(account).not.toHaveProperty('initials');
      expect(account).not.toHaveProperty('color');
    });
  });

  describe('#getSummary', () => {
    const ACCOUNT_ID = 'kibana/nightshift-relay';
    const BOUND_AT = '2026-08-21T12:00:00.000Z';
    const BINDING = { boundAt: BOUND_AT };

    it('reads the account as Kibana and reports only its name and status', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(
        accountEntry({ roles: ['viewer'], description: 'Runs investigation workflows.' })
      );
      credentialStore.getCreatedAt.mockResolvedValue('2026-08-21T00:00:00.000Z');

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toEqual({
        id: ACCOUNT_ID,
        name: 'nightshift-relay',
        enabled: true,
        assumable: true,
      });
      expect(clusterClient.asInternalUser.transport.request).toHaveBeenCalledTimes(1);
      expect(clusterClient.asInternalUser.transport.request).toHaveBeenCalledWith(READ_ACCOUNT, {});
      expect(credentialStore.getCreatedAt).toHaveBeenCalledWith(ACCOUNT_ID);
      expect(credentialStore.getDecrypted).not.toHaveBeenCalled();
    });

    // The token exchange refuses a binding made to an earlier account with the same id, so a
    // caller that showed this account as usable would let the run fail.
    it('reports an account created again after the workload was bound as not assumable', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
      credentialStore.getCreatedAt.mockResolvedValue('2026-08-22T00:00:00.000Z');

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toMatchObject({
        enabled: true,
        assumable: false,
      });
    });

    it('takes `assumable` from the stored credential alone when there is no binding to compare', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
      credentialStore.getCreatedAt.mockResolvedValue('2026-08-22T00:00:00.000Z');

      await expect(serviceAccounts.getSummary(ACCOUNT_ID)).resolves.toMatchObject({
        enabled: true,
        assumable: true,
      });
    });

    it('allows the same clock skew between the create and the bind as the exchange', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValue(accountEntry());

      credentialStore.getCreatedAt.mockResolvedValue(
        new Date(Date.parse(BOUND_AT) + BINDING_CLOCK_SKEW_TOLERANCE_MS).toISOString()
      );
      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toMatchObject({
        assumable: true,
      });

      credentialStore.getCreatedAt.mockResolvedValue(
        new Date(Date.parse(BOUND_AT) + BINDING_CLOCK_SKEW_TOLERANCE_MS + 1).toISOString()
      );
      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toMatchObject({
        assumable: false,
      });
    });

    // kibana_system can read service accounts but not their tokens, so the token check that #get
    // makes as the user is not made here.
    it('takes `assumable` from the stored credential without reading the account tokens', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(
        accountEntry({ enabled: false })
      );

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toEqual({
        id: ACCOUNT_ID,
        name: 'nightshift-relay',
        enabled: false,
        assumable: false,
      });
      expect(clusterClient.asInternalUser.transport.request).not.toHaveBeenCalledWith(
        expect.objectContaining({ path: CREDENTIALS_PATH }),
        expect.anything()
      );
    });

    it('reports the account as not assumable when Kibana cannot decrypt stored credentials', async () => {
      serviceAccounts = new EsServiceAccounts({
        requestLifetimeMs: 600_000,
        logger,
        license,
        clusterClient,
        checkPrivilegesWithRequest: jest.fn().mockReturnValue(mockCheckPrivileges),
        audit,
        credentialStore,
        canEncrypt: false,
        getCurrentUser,
        getCurrentUserProfileId,
        getUserProfiles: jest.fn().mockResolvedValue([]),
      });
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());
      credentialStore.getCreatedAt.mockResolvedValue('2026-08-21T00:00:00.000Z');

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toMatchObject({
        assumable: false,
      });
    });

    it('authorizes no user and makes no call as one', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(accountEntry());

      await serviceAccounts.getSummary(ACCOUNT_ID, BINDING);

      expect(mockCheckPrivileges.globally).not.toHaveBeenCalled();
      expect(clusterClient.asScoped).not.toHaveBeenCalled();
    });

    it('resolves `null` when there is no such account', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce({});

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).resolves.toBeNull();
      expect(credentialStore.getCreatedAt).not.toHaveBeenCalled();
    });

    it('rejects with a 502 for an account Elasticsearch reports as not user-managed', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce({
        [ACCOUNT_ID]: { type: 'built_in', role_descriptor: {} },
      });

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });
    });

    it('rejects on a 404, which may not come from Elasticsearch', async () => {
      clusterClient.asInternalUser.transport.request.mockRejectedValueOnce(esError(404));

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).rejects.toMatchObject({
        meta: { statusCode: 404 },
      });
    });

    it('resolves `null` for an id Kibana could never run as, without reaching Elasticsearch', async () => {
      for (const id of [
        'nightshift-relay',
        'kibana/../_cluster',
        'a/b/c',
        '',
        'kibana/',
        '/nightshift-relay',
        'elastic/kibana',
        'other/nightshift-relay',
        `kibana/${'a'.repeat(SERVICE_ACCOUNT_NAME_MAX_LENGTH + 1)}`,
      ]) {
        await expect(serviceAccounts.getSummary(id, BINDING)).resolves.toBeNull();
      }
      expect(clusterClient.asInternalUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 502 when the account is reported in an unrecognized shape', async () => {
      clusterClient.asInternalUser.transport.request.mockResolvedValueOnce(
        accountEntry({ roles: 'viewer' })
      );

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).rejects.toMatchObject({
        output: { statusCode: 502 },
      });
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      license.isEnabled.mockReturnValue(false);

      await expect(serviceAccounts.getSummary(ACCOUNT_ID, BINDING)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(clusterClient.asInternalUser.transport.request).not.toHaveBeenCalled();
    });
  });

  describe('#delete', () => {
    const ACCOUNT_ID = 'kibana/nightshift-relay';
    const DELETE_ACCOUNT = { method: 'DELETE', path: ACCOUNT_PATH };
    const deleteToken = (tokenName: string) => ({
      method: 'DELETE',
      path: `${CREDENTIALS_PATH}/token/${tokenName}`,
    });
    const undeletedTokensWarning = (tokenNames: string) =>
      `Service account [${ACCOUNT_ID}] was deleted, but its tokens [${tokenNames}] could not be. ` +
      'They can no longer authenticate, but an account named [nightshift-relay] cannot be ' +
      'created again until they are deleted.';

    /**
     * Answers the account read, the token read and the deletes from one table, so a test can make
     * any one of them fail without caring about the order they arrive in.
     */
    const mockElasticsearch = ({
      account = accountEntry() as object,
      tokenNames = ['kibana-managed'],
      failingPaths = [] as string[],
    } = {}) => {
      esClient.asCurrentUser.transport.request.mockImplementation(async (params) => {
        const { method, path } = params as { method: string; path: string };
        if (failingPaths.includes(path)) {
          throw new Error(`${method} ${path} failed`);
        }
        if (method === 'GET' && path === ACCOUNT_PATH) return account;
        if (method === 'GET' && path === CREDENTIALS_PATH) return accountCredentials(tokenNames);
        return { found: true };
      });
    };

    beforeEach(() => {
      esClient.asCurrentUser.security.invalidateToken.mockResolvedValue({
        invalidated_tokens: 1,
        previously_invalidated_tokens: 0,
        error_count: 0,
      });
    });

    it('deletes every token, then the credential, then the account without `force`', async () => {
      const order: string[] = [];
      credentialStore.delete.mockImplementation(async () => {
        order.push('credential');
        return true;
      });
      esClient.asCurrentUser.transport.request.mockImplementation(async (params) => {
        const { method, path } = params as { method: string; path: string };
        order.push(`${method} ${path}`);
        if (method === 'GET' && path === ACCOUNT_PATH) return accountEntry();
        if (method === 'GET') return accountCredentials(['kibana-managed', 'operator-token']);
        return { found: true };
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({ warnings: [] });

      expect(mockCheckPrivileges.globally).toHaveBeenCalledWith({
        elasticsearch: { cluster: ['manage_security'], index: {} },
      });
      expect(order).toEqual([
        `GET ${ACCOUNT_PATH}`,
        `GET ${CREDENTIALS_PATH}`,
        `DELETE ${CREDENTIALS_PATH}/token/kibana-managed`,
        `DELETE ${CREDENTIALS_PATH}/token/operator-token`,
        'credential',
        `DELETE ${ACCOUNT_PATH}`,
      ]);
      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith(DELETE_ACCOUNT, {
        ignore: [404],
      });
      expect(credentialStore.delete).toHaveBeenCalledWith(ACCOUNT_ID);
    });

    it('invalidates the access tokens the account was issued', async () => {
      mockElasticsearch();

      await serviceAccounts.delete(request, ACCOUNT_ID);

      expect(esClient.asCurrentUser.security.invalidateToken).toHaveBeenCalledWith(
        { username: ACCOUNT_ID, realm_name: '_service_account' },
        { ignore: [404] }
      );
    });

    it('warns when the access tokens cannot be invalidated', async () => {
      mockElasticsearch();
      esClient.asCurrentUser.security.invalidateToken.mockRejectedValue(new Error('unavailable'));

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({
        warnings: [
          `Service account [${ACCOUNT_ID}] was deleted, but the access tokens it was issued could ` +
            'not be invalidated.',
        ],
      });
      expect(credentialStore.delete).toHaveBeenCalledWith(ACCOUNT_ID);
    });

    it('forces the account delete past a token it could not delete, and warns about it', async () => {
      mockElasticsearch({
        tokenNames: ['kibana-managed', 'operator-token'],
        failingPaths: [`${CREDENTIALS_PATH}/token/operator-token`],
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({
        warnings: [undeletedTokensWarning('operator-token')],
      });

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith(
        { ...DELETE_ACCOUNT, querystring: { force: 'true' } },
        { ignore: [404] }
      );
      expect(credentialStore.delete).toHaveBeenCalledWith(ACCOUNT_ID);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to delete token [operator-token]')
      );
    });

    it('deletes the credential after the account when Kibana’s own token was left behind', async () => {
      mockElasticsearch({ failingPaths: [`${CREDENTIALS_PATH}/token/kibana-managed`] });
      const order: string[] = [];
      credentialStore.delete.mockImplementation(async () => {
        order.push('credential');
        return true;
      });
      const answer = esClient.asCurrentUser.transport.request.getMockImplementation()!;
      esClient.asCurrentUser.transport.request.mockImplementation(async (params, options) => {
        const { method, path } = params as { method: string; path: string };
        if (method === 'DELETE' && path === ACCOUNT_PATH) order.push('account');
        return answer(params, options);
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({
        warnings: [undeletedTokensWarning('kibana-managed')],
      });
      expect(order).toEqual(['account', 'credential']);
    });

    it('still reports the leftover tokens when the late credential delete fails', async () => {
      mockElasticsearch({ failingPaths: [`${CREDENTIALS_PATH}/token/kibana-managed`] });
      credentialStore.delete.mockRejectedValue(new Error('saved objects unavailable'));

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({
        warnings: [undeletedTokensWarning('kibana-managed')],
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('failed to delete its credential')
      );
    });

    it('keeps the account when the credential delete fails, so a retry can finish', async () => {
      mockElasticsearch();
      const error = new Error('saved objects unavailable');
      credentialStore.delete.mockRejectedValue(error);

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).rejects.toBe(error);

      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalledWith(
        DELETE_ACCOUNT,
        expect.anything()
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining(`Failed to delete service account [${ACCOUNT_ID}]`)
      );
    });

    it('surfaces an account delete that Elasticsearch refuses', async () => {
      esClient.asCurrentUser.transport.request.mockImplementation(async (params) => {
        const { method, path } = params as { method: string; path: string };
        if (method === 'GET' && path === ACCOUNT_PATH) return accountEntry();
        if (method === 'GET') return accountCredentials(['kibana-managed']);
        if (path === ACCOUNT_PATH) throw new Error('cannot delete service account');
        return { found: true };
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).rejects.toThrow(
        'cannot delete service account'
      );
      expect(esClient.asCurrentUser.security.invalidateToken).not.toHaveBeenCalled();
    });

    it('deletes tokens left over from an account that is already gone', async () => {
      mockElasticsearch({ account: {}, tokenNames: ['operator-token'] });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({ warnings: [] });

      expect(esClient.asCurrentUser.transport.request).toHaveBeenCalledWith(
        deleteToken('operator-token'),
        { ignore: [404] }
      );
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalledWith(
        DELETE_ACCOUNT,
        expect.anything()
      );
      // A concurrent create may already have written a credential under this id.
      expect(credentialStore.delete).not.toHaveBeenCalled();
      expect(esClient.asCurrentUser.security.invalidateToken).toHaveBeenCalledWith(
        { username: ACCOUNT_ID, realm_name: '_service_account' },
        { ignore: [404] }
      );
    });

    it('reads the account again before deleting tokens left over from it', async () => {
      const order: string[] = [];
      esClient.asCurrentUser.transport.request.mockImplementation(async (params) => {
        const { method, path } = params as { method: string; path: string };
        order.push(`${method} ${path}`);
        if (method === 'GET' && path === ACCOUNT_PATH) return {};
        if (method === 'GET') return accountCredentials(['operator-token']);
        return { found: true };
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({ warnings: [] });

      expect(order).toEqual([
        `GET ${ACCOUNT_PATH}`,
        `GET ${CREDENTIALS_PATH}`,
        `GET ${ACCOUNT_PATH}`,
        `DELETE ${CREDENTIALS_PATH}/token/operator-token`,
      ]);
    });

    it('deletes an account created again while its leftover tokens were read, as a whole', async () => {
      const order: string[] = [];
      credentialStore.delete.mockImplementation(async () => {
        order.push('credential');
        return true;
      });
      let accountReads = 0;
      esClient.asCurrentUser.transport.request.mockImplementation(async (params) => {
        const { method, path } = params as { method: string; path: string };
        order.push(`${method} ${path}`);
        if (method === 'GET' && path === ACCOUNT_PATH) {
          accountReads++;
          return accountReads === 1 ? {} : accountEntry();
        }
        if (method === 'GET') return accountCredentials(['kibana-managed']);
        return { found: true };
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({ warnings: [] });

      expect(order).toEqual([
        `GET ${ACCOUNT_PATH}`,
        `GET ${CREDENTIALS_PATH}`,
        `GET ${ACCOUNT_PATH}`,
        `GET ${CREDENTIALS_PATH}`,
        `DELETE ${CREDENTIALS_PATH}/token/kibana-managed`,
        'credential',
        `DELETE ${ACCOUNT_PATH}`,
      ]);
    });

    it('invalidates access tokens left over from an account that is already gone', async () => {
      mockElasticsearch({ account: {}, tokenNames: [] });
      esClient.asCurrentUser.security.invalidateToken.mockResolvedValue({
        invalidated_tokens: 2,
        previously_invalidated_tokens: 0,
        error_count: 0,
      });

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({ warnings: [] });
      expect(credentialStore.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['with leftover tokens', ['operator-token']],
      ['without leftover tokens', []],
    ])(
      'warns when an account that is already gone keeps its access tokens, %s',
      async (_, tokenNames) => {
        mockElasticsearch({ account: {}, tokenNames });
        esClient.asCurrentUser.security.invalidateToken.mockRejectedValue(new Error('unavailable'));

        await expect(serviceAccounts.delete(request, ACCOUNT_ID)).resolves.toEqual({
          warnings: [
            `Service account [${ACCOUNT_ID}] was deleted, but the access tokens it was issued ` +
              'could not be invalidated.',
          ],
        });
      }
    );

    it('rejects with a 404 when the account is gone and left nothing behind', async () => {
      mockElasticsearch({ account: {}, tokenNames: [] });
      esClient.asCurrentUser.security.invalidateToken.mockResolvedValue({
        invalidated_tokens: 0,
        previously_invalidated_tokens: 0,
        error_count: 0,
      });
      credentialStore.findExisting.mockResolvedValue(new Set([ACCOUNT_ID]));

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(credentialStore.delete).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('rejects with a 404 for a built-in account without touching its tokens', async () => {
      await expect(serviceAccounts.delete(request, 'elastic/fleet-server')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 404 for an id that is not `{namespace}/{service}`', async () => {
      await expect(serviceAccounts.delete(request, 'not-a-principal')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when security features are disabled in Elasticsearch', async () => {
      license.isEnabled.mockReturnValue(false);

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
    });

    it('rejects with a 403 when the caller lacks the `manage_security` cluster privilege', async () => {
      mockCheckPrivileges.globally.mockResolvedValue(clusterPrivilegesResponse(false));

      await expect(serviceAccounts.delete(request, ACCOUNT_ID)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.asCurrentUser.transport.request).not.toHaveBeenCalled();
      expect(credentialStore.delete).not.toHaveBeenCalled();
    });
  });
});
