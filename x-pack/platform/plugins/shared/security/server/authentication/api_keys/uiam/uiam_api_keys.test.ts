/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import type { AuthenticatedUser, KibanaRequest } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { CLOUD_SERVICE_ACCOUNT_REALM_TYPE } from '@kbn/core-security-common';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { HTTPAuthorizationHeader, markExternalUiamCredential } from '@kbn/core-security-server';
import type { Logger } from '@kbn/logging';

import { UiamAPIKeys } from './uiam_api_keys';
import type { SecurityLicense } from '../../../../common';
import { licenseMock } from '../../../../common/licensing/index.mock';
import type { UiamServicePublic } from '../../../uiam';
import { authenticatorMock } from '../../authenticator.mock';

describe('UiamAPIKeys', () => {
  let uiamApiKeys: UiamAPIKeys;
  let mockClusterClient: ReturnType<typeof elasticsearchServiceMock.createClusterClient>;
  let mockScopedClusterClient: ReturnType<
    typeof elasticsearchServiceMock.createScopedClusterClient
  >;
  let mockLicense: jest.Mocked<SecurityLicense>;
  let mockUiam: jest.Mocked<UiamServicePublic>;
  let mockGetCurrentUser: jest.Mock<AuthenticatedUser | null, [KibanaRequest]>;
  let logger: Logger;
  let authenticator: ReturnType<typeof authenticatorMock.create>;

  /** Mimics what Elasticsearch reports for a request authenticated with a UIAM API key. */
  const authenticatedWithApiKey = (internal: boolean) =>
    mockGetCurrentUser.mockReturnValue(
      mockAuthenticatedUser({
        authentication_type: 'api_key',
        api_key: { id: 'key-id', name: 'key-name', managed_by: 'cloud', internal },
      }) as AuthenticatedUser
    );

  beforeEach(() => {
    mockClusterClient = elasticsearchServiceMock.createClusterClient();
    mockScopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    mockClusterClient.asScoped.mockReturnValue(mockScopedClusterClient);

    mockLicense = licenseMock.create();
    mockLicense.isEnabled.mockReturnValue(true);

    logger = loggingSystemMock.create().get('uiam-api-keys');

    mockUiam = {
      getAuthenticationHeaders: jest.fn(),
      getClientAuthentication: jest.fn(),
      getInternalCallerAttestationHeaders: jest.fn(),
      refreshSessionTokens: jest.fn(),
      invalidateSessionTokens: jest.fn(),
      grantApiKey: jest.fn(),
      cloneApiKey: jest.fn(),
      revokeApiKey: jest.fn(),
      convertApiKeys: jest.fn(),
      getApiKeyCreator: jest.fn(),
      authenticatesAsServiceAccount: jest.fn().mockResolvedValue(false),
      exchangeOAuthToken: jest.fn(),
      createServiceAccount: jest.fn(),
      listServiceAccounts: jest.fn(),
      getServiceAccount: jest.fn(),
      revokeServiceAccount: jest.fn(),
      exchangeServiceAccountToken: jest.fn(),
      authenticateAsKibana: jest.fn(),
      createOAuthClient: jest.fn(),
      listOAuthClients: jest.fn(),
      updateOAuthClient: jest.fn(),
      revokeOAuthClient: jest.fn(),
      deleteOAuthClient: jest.fn(),
      listOAuthConnections: jest.fn(),
      updateOAuthConnection: jest.fn(),
      revokeOAuthConnection: jest.fn(),
      deleteOAuthConnection: jest.fn(),
      resolveUsers: jest.fn(),
      checkAuthorization: jest.fn(),
    };

    // Defaults to a session-authenticated user, which is not an API key and therefore still needs
    // Kibana's client authentication.
    mockGetCurrentUser = jest.fn().mockReturnValue(mockAuthenticatedUser() as AuthenticatedUser);
    authenticator = authenticatorMock.create();
    authenticator.getCurrentUser = mockGetCurrentUser;

    uiamApiKeys = new UiamAPIKeys({
      logger,
      license: mockLicense,
      uiam: mockUiam,
      authenticator,
    });
  });

  describe('grant()', () => {
    const createMockRequest = (authHeader?: string): KibanaRequest => {
      return httpServerMock.createKibanaRequest({
        headers: authHeader ? { authorization: authHeader } : {},
      });
    };

    const expiredTokenError = () => {
      const error = Boom.unauthorized('UIAM token expired');
      Object.assign(error.output, { payload: { error: { code: '0x7E0116' } } });
      return error;
    };

    it('retries once with reauthenticated credentials and reads published credentials for a later grant', async () => {
      const request = createMockRequest('Bearer essu_old');
      const renewed = authenticatorMock
        .create()
        .getRequestCredentials(createMockRequest('Bearer essu_new'));
      authenticator.reauthenticate.mockImplementation(async () => {
        authenticator.getRequestCredentials.mockReturnValue(renewed);
        return renewed;
      });
      mockUiam.grantApiKey
        .mockRejectedValueOnce(expiredTokenError())
        .mockResolvedValue({ id: 'key', key: 'secret', description: 'test' });

      await uiamApiKeys.grant(request, { name: 'first' });
      await uiamApiKeys.grant(request, { name: 'second' });

      expect(
        mockUiam.grantApiKey.mock.calls.map(([authorization]) => authorization.credentials)
      ).toEqual(['essu_old', 'essu_new', 'essu_new']);
      expect(authenticator.reauthenticate).toHaveBeenCalledTimes(1);
      expect(authenticator.reauthenticate).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ authorization: 'Bearer essu_old' })
      );
      expect(request.headers.authorization).toBe('Bearer essu_old');
    });

    it('preserves the original operation error when Authenticator cannot reauthenticate', async () => {
      const expired = expiredTokenError();
      mockUiam.grantApiKey.mockRejectedValue(expired);
      await expect(
        uiamApiKeys.grant(createMockRequest('Bearer essu_old'), { name: 'test' })
      ).rejects.toBe(expired);
      expect(mockUiam.grantApiKey).toHaveBeenCalledTimes(1);
      expect(authenticator.reauthenticate).toHaveBeenCalledTimes(1);
    });

    it.each(['expired', 'denied'])(
      'does not retry a second %s failure and logs the terminal error',
      async (reason) => {
        const retryError = reason === 'expired' ? expiredTokenError() : new Error('retry denied');
        authenticator.reauthenticate.mockResolvedValue(
          authenticatorMock.create().getRequestCredentials(createMockRequest('Bearer essu_new'))
        );
        mockUiam.grantApiKey
          .mockRejectedValueOnce(expiredTokenError())
          .mockRejectedValue(retryError);

        await expect(
          uiamApiKeys.grant(createMockRequest('Bearer essu_old'), { name: 'test' })
        ).rejects.toBe(retryError);
        expect(mockUiam.grantApiKey).toHaveBeenCalledTimes(2);
        expect(authenticator.reauthenticate).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledTimes(1);
      }
    );

    it('never reauthenticates for an unrelated grant error', async () => {
      const denied = new Error('permission denied');
      mockUiam.grantApiKey.mockRejectedValue(denied);
      await expect(
        uiamApiKeys.grant(createMockRequest('Bearer essu_old'), { name: 'test' })
      ).rejects.toBe(denied);
      expect(authenticator.reauthenticate).not.toHaveBeenCalled();
    });

    it('returns null when license is not enabled', async () => {
      mockLicense.isEnabled.mockReturnValue(false);
      const request = createMockRequest('ApiKey test_key');

      const result = await uiamApiKeys.grant(request, {
        name: 'test-key',
      });

      expect(result).toBeNull();
      expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
    });

    it('throws error when request does not contain authorization header', async () => {
      const request = createMockRequest();

      await expect(uiamApiKeys.grant(request, { name: 'test-key' })).rejects.toThrow(
        'Unable to determine if request has UIAM credentials, request does not contain an authorization header'
      );
    });

    it('throws error when credentials do not start with UIAM prefix', async () => {
      const request = createMockRequest('ApiKey regular_api_key_123');

      await expect(
        uiamApiKeys.grant(request, {
          name: 'test-key',
          expiration: '7d',
        })
      ).rejects.toThrow('Cannot grant API key: provided credential is not compatible with UIAM');

      expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        'Cannot grant API key: provided credential is not compatible with UIAM'
      );
    });

    it('grants a new API key via UIAM when credentials start with UIAM prefix', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      mockUiam.grantApiKey.mockResolvedValue({
        id: 'new_key_id',
        key: 'essu_new_key_value',
        description: 'My Test Key',
      });

      const result = await uiamApiKeys.grant(request, {
        name: 'test-key',
        expiration: '7d',
      });

      expect(result).toEqual({
        id: 'new_key_id',
        name: 'My Test Key',
        api_key: 'essu_new_key_value',
      });
      expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          scheme: 'ApiKey',
          credentials: 'essu_uiam_credential_123',
        }),
        {
          name: 'test-key',
          expiration: '7d',
        },
        undefined
      );

      expect(logger.debug).toHaveBeenCalledWith('Trying to grant an API key');
      expect(logger.debug).toHaveBeenCalledWith('Using authorization scheme: ApiKey');
      expect(logger.debug).toHaveBeenCalledWith('API key was granted successfully');
    });

    it('grants API key without expiration when not provided', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      mockUiam.grantApiKey.mockResolvedValue({
        id: 'new_key_id',
        key: 'essu_new_key_value',
        description: 'My Test Key',
      });

      const result = await uiamApiKeys.grant(request, {
        name: 'test-key',
      });

      expect(result).toEqual({
        id: 'new_key_id',
        name: 'My Test Key',
        api_key: 'essu_new_key_value',
      });
      expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          scheme: 'ApiKey',
          credentials: 'essu_uiam_credential_123',
        }),
        {
          name: 'test-key',
        },
        undefined
      );
    });

    // UIAM requires Kibana's client authentication for everything except external API keys, which
    // it rejects outright when it's present.
    describe('client authentication', () => {
      const grantWith = async (request: KibanaRequest) => {
        mockUiam.grantApiKey.mockResolvedValue({
          id: 'new_key_id',
          key: 'essu_new_key_value',
          description: 'My Test Key',
        });

        await uiamApiKeys.grant(request, { name: 'test-key' });

        return mockUiam.grantApiKey.mock.calls[0][2];
      };

      it('forwards the incoming secret', async () => {
        const request = httpServerMock.createKibanaRequest({
          headers: {
            authorization: 'Bearer essu_ephemeral_token',
            'x-client-authentication': 'upstream-shared-secret',
          },
        });

        expect(await grantWith(request)).toEqual({ sharedSecret: 'upstream-shared-secret' });
      });

      it('is omitted for an external API key', async () => {
        authenticatedWithApiKey(false);

        expect(
          await grantWith(createMockRequest('ApiKey essu_external_credential_123'))
        ).toBeNull();
      });

      it('defers to Kibana client authentication for an internal API key', async () => {
        authenticatedWithApiKey(true);

        expect(
          await grantWith(createMockRequest('ApiKey essu_internal_credential_123'))
        ).toBeUndefined();
      });

      it('defers to Kibana client authentication for an inbound access token carrying none', async () => {
        expect(await grantWith(createMockRequest('Bearer essu_access_token_123'))).toBeUndefined();
      });

      it('defers to Kibana client authentication for an unmarked fake request', async () => {
        mockGetCurrentUser.mockReturnValue(null);

        const request = httpServerMock.createFakeKibanaRequest({
          headers: { authorization: 'ApiKey essu_internal_credential_123' },
        });

        expect(await grantWith(request)).toBeUndefined();
      });

      it('is omitted for a fake request marked as carrying an external API key', async () => {
        mockGetCurrentUser.mockReturnValue(null);

        const request = httpServerMock.createFakeKibanaRequest({
          headers: { authorization: 'ApiKey essu_external_credential_123' },
        });
        markExternalUiamCredential(request);

        expect(await grantWith(request)).toBeNull();
      });
    });

    it('logs and throws error when UIAM API key grant fails', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      const error = new Error('UIAM service error');
      mockUiam.grantApiKey.mockRejectedValue(error);

      await expect(uiamApiKeys.grant(request, { name: 'test-key' })).rejects.toThrow(
        'UIAM service error'
      );

      expect(logger.error).toHaveBeenCalledWith('Failed to grant API key: UIAM service error');
    });

    describe('when the caller is a service account', () => {
      const createUiamError = (statusCode: number, code: string, message: string) => {
        const error = new Boom.Boom(`[${code}] ${message}`, { statusCode });
        Object.assign(error.output.payload, { error: { code, message } });
        return error;
      };

      beforeEach(() => {
        mockGetCurrentUser.mockReturnValue(
          mockAuthenticatedUser({
            username: 'organization-service-account-id',
            authentication_provider: { type: 'http', name: '__http__' },
            authentication_realm: {
              name: CLOUD_SERVICE_ACCOUNT_REALM_TYPE,
              type: CLOUD_SERVICE_ACCOUNT_REALM_TYPE,
            },
            authentication_type: 'token',
          }) as AuthenticatedUser
        );
      });

      it('asks for a referential API key, which cannot be limited', async () => {
        mockUiam.grantApiKey.mockResolvedValue({
          id: 'new_key_id',
          key: 'essu_new_key_value',
          description: 'My Test Key',
        });

        await uiamApiKeys.grant(createMockRequest('Bearer essu_service_account_token'), {
          name: 'test-key',
          expiration: '7d',
        });

        expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
          expect.objectContaining({ scheme: 'Bearer', credentials: 'essu_service_account_token' }),
          { name: 'test-key', expiration: '7d', referential: true },
          undefined
        );
      });

      it('maps a refused grant to an error that names the account', async () => {
        mockUiam.grantApiKey.mockRejectedValue(
          createUiamError(403, '0x8E231F', 'service accounts cannot grant API keys')
        );

        const failure = await uiamApiKeys
          .grant(createMockRequest('Bearer essu_service_account_token'), { name: 'test-key' })
          .catch((error: Boom.Boom) => error);

        expect(Boom.isBoom(failure)).toBe(true);
        expect((failure as Boom.Boom).output.statusCode).toBe(403);
        expect((failure as Boom.Boom).message).toBe(
          'Unable to grant an API key for service account [organization-service-account-id]: ' +
            '[0x8E231F] service accounts cannot grant API keys'
        );
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.error).not.toHaveBeenCalled();
      });

      it('maps a 401 to a 403, since Kibana already authenticated the caller', async () => {
        mockUiam.grantApiKey.mockRejectedValue(createUiamError(401, '0x7E0116', 'token expired'));

        await expect(
          uiamApiKeys.grant(createMockRequest('Bearer essu_service_account_token'), {
            name: 'test-key',
          })
        ).rejects.toMatchObject({ output: { statusCode: 403 } });
      });

      it('keeps the original error for a server error', async () => {
        const error = createUiamError(503, '0x000000', 'unavailable');
        mockUiam.grantApiKey.mockRejectedValue(error);

        await expect(
          uiamApiKeys.grant(createMockRequest('Bearer essu_service_account_token'), {
            name: 'test-key',
          })
        ).rejects.toBe(error);
      });
    });

    describe('when there is no user, as on the request Relay hands to Task Manager', () => {
      // A fake request carries the bearer token of a service account. Nothing authenticated it in
      // Kibana, so no user says who the caller is, and only UIAM can tell.
      const createRelayRequest = () =>
        httpServerMock.createFakeKibanaRequest({
          headers: { authorization: 'Bearer essu_service_account_token' },
        });

      beforeEach(() => {
        mockGetCurrentUser.mockReturnValue(null);
        mockUiam.grantApiKey.mockResolvedValue({
          id: 'new_key_id',
          key: 'essu_new_key_value',
          description: 'My Test Key',
        });
      });

      it('asks for a referential API key when UIAM authenticates the token as a service account', async () => {
        mockUiam.authenticatesAsServiceAccount.mockResolvedValue(true);
        const request = createRelayRequest();

        await uiamApiKeys.grant(request, { name: 'test-key' });

        expect(mockUiam.authenticatesAsServiceAccount).toHaveBeenCalledWith(request);
        expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
          expect.objectContaining({ scheme: 'Bearer', credentials: 'essu_service_account_token' }),
          { name: 'test-key', referential: true },
          undefined
        );
      });

      it('keeps the limit when UIAM does not authenticate the token as a service account', async () => {
        await uiamApiKeys.grant(createRelayRequest(), { name: 'test-key' });

        expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
          expect.anything(),
          { name: 'test-key' },
          undefined
        );
      });

      it('keeps the limit, and warns, when it cannot tell', async () => {
        mockUiam.authenticatesAsServiceAccount.mockRejectedValue(new Error('UIAM is down'));

        await uiamApiKeys.grant(createRelayRequest(), { name: 'test-key' });

        expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
          expect.anything(),
          { name: 'test-key' },
          undefined
        );
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Failed to tell whether UIAM authenticates the credential as a service account'
          )
        );
      });
    });

    it("does not ask UIAM about a person's session or token, which is never a service account", async () => {
      mockUiam.grantApiKey.mockResolvedValue({
        id: 'new_key_id',
        key: 'essu_new_key_value',
        description: 'My Test Key',
      });

      await uiamApiKeys.grant(createMockRequest('Bearer essu_person_token'), { name: 'test-key' });

      expect(mockUiam.authenticatesAsServiceAccount).not.toHaveBeenCalled();
      expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
        expect.anything(),
        { name: 'test-key' },
        undefined
      );
    });

    describe('when the credential is a referential API key', () => {
      beforeEach(() => {
        mockUiam.grantApiKey.mockResolvedValue({
          id: 'new_key_id',
          key: 'essu_new_key_value',
          description: 'My Test Key',
        });
      });

      it('asks for a referential API key, since the key authenticates as a service account', async () => {
        mockUiam.authenticatesAsServiceAccount.mockResolvedValue(true);
        const request = createMockRequest('ApiKey essu_uiam_credential_123');

        await uiamApiKeys.grant(request, { name: 'test-key' });

        expect(mockUiam.authenticatesAsServiceAccount).toHaveBeenCalledWith(request);
        expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
          expect.objectContaining({ scheme: 'ApiKey', credentials: 'essu_uiam_credential_123' }),
          { name: 'test-key', referential: true },
          undefined
        );
      });

      it('keeps the limit, and warns, when it cannot tell whether the key authenticates as a service account', async () => {
        mockUiam.authenticatesAsServiceAccount.mockRejectedValue(new Error('UIAM is down'));

        await uiamApiKeys.grant(createMockRequest('ApiKey essu_uiam_credential_123'), {
          name: 'test-key',
        });

        expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
          expect.anything(),
          { name: 'test-key' },
          undefined
        );
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Failed to tell whether UIAM authenticates the credential as a service account'
          )
        );
      });
    });

    it('throws error when using Bearer scheme without UIAM prefix', async () => {
      const request = createMockRequest('Bearer regular_bearer_token_123');

      await expect(
        uiamApiKeys.grant(request, {
          name: 'test-key',
          expiration: '7d',
        })
      ).rejects.toThrow('Cannot grant API key: provided credential is not compatible with UIAM');

      expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
    });

    it('grants a new API key via UIAM when using Bearer scheme with UIAM prefix', async () => {
      const request = createMockRequest('Bearer essu_uiam_bearer_token_123');
      mockUiam.grantApiKey.mockResolvedValue({
        id: 'new_bearer_key_id',
        key: 'essu_new_bearer_key_value',
        description: 'My Bearer Test Key',
      });

      const result = await uiamApiKeys.grant(request, {
        name: 'test-bearer-key',
        expiration: '30d',
      });

      expect(result).toEqual({
        id: 'new_bearer_key_id',
        name: 'My Bearer Test Key',
        api_key: 'essu_new_bearer_key_value',
      });
      expect(mockUiam.grantApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          scheme: 'Bearer',
          credentials: 'essu_uiam_bearer_token_123',
        }),
        {
          name: 'test-bearer-key',
          expiration: '30d',
        },
        undefined
      );
      expect(logger.debug).toHaveBeenCalledWith('Using authorization scheme: Bearer');
    });
  });

  describe('grantOrClone()', () => {
    const createMockRequest = (authHeader?: string): KibanaRequest =>
      httpServerMock.createKibanaRequest({
        headers: authHeader ? { authorization: authHeader } : {},
      });

    const createUiamError = (statusCode: number, code: string, message: string) => {
      const error = new Boom.Boom(`[${code}] ${message}`, { statusCode });
      Object.assign(error.output.payload, { error: { code, message } });
      return error;
    };

    const cloned = { id: 'cloned_id', key: 'essu_cloned_key', description: 'copy-name' };
    const granted = { id: 'granted_id', key: 'essu_granted_key', description: 'copy-name' };

    beforeEach(() => {
      mockUiam.cloneApiKey.mockResolvedValue(cloned);
      mockUiam.grantApiKey.mockResolvedValue(granted);
    });

    it('returns null when license is not enabled', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      expect(
        await uiamApiKeys.grantOrClone(createMockRequest('ApiKey essu_internal_key'), {
          name: 'copy-name',
        })
      ).toBeNull();
      expect(mockUiam.cloneApiKey).not.toHaveBeenCalled();
      expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
    });

    it('throws when the request does not contain an authorization header', async () => {
      await expect(
        uiamApiKeys.grantOrClone(createMockRequest(), { name: 'copy-name' })
      ).rejects.toThrow(
        'Unable to determine if request has UIAM credentials, request does not contain an authorization header'
      );
    });

    describe('what is cloned and what is granted', () => {
      it.each([
        [
          'an internal UIAM API key',
          () => {
            authenticatedWithApiKey(true);
            return createMockRequest('ApiKey essu_internal_key');
          },
        ],
        [
          'an internal key carried by a fake request that is not marked as external',
          () => {
            mockGetCurrentUser.mockReturnValue(null);
            return httpServerMock.createFakeKibanaRequest({
              headers: { authorization: 'ApiKey essu_internal_key' },
            });
          },
        ],
        [
          'a user-created (external) API key',
          () => {
            authenticatedWithApiKey(false);
            return createMockRequest('ApiKey essu_internal_key');
          },
        ],
        [
          'an external API key that a fake request is marked as carrying',
          () => {
            mockGetCurrentUser.mockReturnValue(null);
            const request = httpServerMock.createFakeKibanaRequest({
              headers: { authorization: 'ApiKey essu_internal_key' },
            });
            markExternalUiamCredential(request);
            return request;
          },
        ],
      ])('clones %s', async (_, buildRequest) => {
        const result = await uiamApiKeys.grantOrClone(buildRequest(), { name: 'copy-name' });

        expect(result).toEqual({ id: 'cloned_id', name: 'copy-name', api_key: 'essu_cloned_key' });
        expect(mockUiam.cloneApiKey).toHaveBeenCalledWith('essu_internal_key', 'copy-name', {
          referential: false,
        });
        expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
      });

      it('clones a referential API key into a referential key, which cannot be limited', async () => {
        mockUiam.authenticatesAsServiceAccount.mockResolvedValue(true);
        authenticatedWithApiKey(true);
        const request = createMockRequest('ApiKey essu_internal_key');

        const result = await uiamApiKeys.grantOrClone(request, { name: 'copy-name' });

        expect(result).toEqual({ id: 'cloned_id', name: 'copy-name', api_key: 'essu_cloned_key' });
        expect(mockUiam.authenticatesAsServiceAccount).toHaveBeenCalledWith(request);
        expect(mockUiam.cloneApiKey).toHaveBeenCalledWith('essu_internal_key', 'copy-name', {
          referential: true,
        });
      });

      it('clones the key with its limit, and warns, when it cannot tell whether the key authenticates as a service account', async () => {
        mockUiam.authenticatesAsServiceAccount.mockRejectedValue(new Error('UIAM is down'));
        authenticatedWithApiKey(true);

        const result = await uiamApiKeys.grantOrClone(
          createMockRequest('ApiKey essu_internal_key'),
          {
            name: 'copy-name',
          }
        );

        expect(result).toEqual({ id: 'cloned_id', name: 'copy-name', api_key: 'essu_cloned_key' });
        expect(mockUiam.cloneApiKey).toHaveBeenCalledWith('essu_internal_key', 'copy-name', {
          referential: false,
        });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Failed to tell whether UIAM authenticates the credential as a service account'
          )
        );
      });

      it('grants from an access token, which is not an API key', async () => {
        const result = await uiamApiKeys.grantOrClone(createMockRequest('Bearer essu_token'), {
          name: 'copy-name',
        });

        expect(result).toEqual({
          id: 'granted_id',
          name: 'copy-name',
          api_key: 'essu_granted_key',
        });
        expect(mockUiam.cloneApiKey).not.toHaveBeenCalled();
      });

      it('does not clone a credential that is not a UIAM credential', async () => {
        await expect(
          uiamApiKeys.grantOrClone(createMockRequest('ApiKey regular_api_key_123'), {
            name: 'copy-name',
          })
        ).rejects.toThrow('Cannot grant API key: provided credential is not compatible with UIAM');

        expect(mockUiam.cloneApiKey).not.toHaveBeenCalled();
        expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
      });
    });

    describe('when UIAM refuses the clone because of Kibana and not the key', () => {
      beforeEach(() => authenticatedWithApiKey(true));

      it.each([
        ['no clone endpoint', createUiamError(404, '0x1C6964', 'not found')],
        [
          'a client it does not authenticate',
          createUiamError(401, '0x1C6964', 'Authentication failed'),
        ],
        ['no authentication found', createUiamError(401, '0xBA477C', 'no authentication found')],
        [
          'a caller that is not a project service account',
          createUiamError(403, '0x9F3B1D', 'Project principal required'),
        ],
        [
          'a source key without access to the project',
          createUiamError(403, '0xDEF39C', 'no access'),
        ],
      ])('throws a server error, and does not grant, on %s', async (_, refusal) => {
        mockUiam.cloneApiKey.mockRejectedValue(refusal);

        const failure = await uiamApiKeys
          .grantOrClone(createMockRequest('ApiKey essu_internal_key'), { name: 'copy-name' })
          .catch((error: Boom.Boom) => error);

        // The caller must not see UIAM's 401 or 403 as if its own credentials were wrong.
        expect(Boom.isBoom(failure)).toBe(true);
        expect(failure).toEqual(
          expect.objectContaining({
            message: expect.stringContaining(
              `UIAM refused to clone an API key (${refusal.output.statusCode})`
            ),
            data: refusal,
          })
        );
        expect((failure as Boom.Boom).output.statusCode).toBe(500);
        expect((failure as Boom.Boom).message).toContain(refusal.message);
        // UIAM's compact `[code] message` is in it, the whole serialized payload is not.
        expect((failure as Boom.Boom).message).not.toContain(
          JSON.stringify(refusal.output.payload)
        );
        expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining('Failed to clone API key')
        );
      });
    });

    describe('when the clone fails for another reason', () => {
      beforeEach(() => authenticatedWithApiKey(true));

      it.each([
        ['a revoked or invalid source key', createUiamError(400, '0x824009', 'invalid source')],
        ['an organization over its key limit', createUiamError(400, '0x3196F8', 'too many keys')],
        ['a UIAM server error', createUiamError(500, '0x1C6964', 'boom')],
        ['a network failure', new Error('socket hang up')],
      ])('throws on %s as it is, without granting', async (_, failure) => {
        mockUiam.cloneApiKey.mockRejectedValue(failure);

        await expect(
          uiamApiKeys.grantOrClone(createMockRequest('ApiKey essu_internal_key'), {
            name: 'copy-name',
          })
        ).rejects.toBe(failure);

        expect(mockUiam.grantApiKey).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(
          expect.stringContaining('Failed to clone API key')
        );
      });
    });
  });

  describe('invalidate()', () => {
    const createMockRequest = (authHeader?: string): KibanaRequest => {
      return httpServerMock.createKibanaRequest({
        headers: authHeader ? { authorization: authHeader } : {},
      });
    };

    it('returns null when license is not enabled', async () => {
      mockLicense.isEnabled.mockReturnValue(false);
      const request = createMockRequest('ApiKey essu_test_key');

      const result = await uiamApiKeys.invalidate(request, {
        id: 'key_id_123',
      });

      expect(result).toBeNull();
      expect(mockUiam.revokeApiKey).not.toHaveBeenCalled();
    });

    it('throws error when request does not contain authorization header', async () => {
      const request = createMockRequest();

      await expect(uiamApiKeys.invalidate(request, { id: 'key_id_123' })).rejects.toThrow(
        'Unable to determine if request has UIAM credentials, request does not contain an authorization header'
      );
    });

    it('throws error when credentials do not start with UIAM prefix', async () => {
      const request = createMockRequest('ApiKey regular_api_key_123');

      await expect(uiamApiKeys.invalidate(request, { id: 'key_id_123' })).rejects.toThrow(
        'Cannot invalidate API key: not a UIAM API key'
      );
    });

    it('successfully invalidates a UIAM API key', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      mockUiam.revokeApiKey.mockResolvedValue();

      const result = await uiamApiKeys.invalidate(request, {
        id: 'key_id_123',
      });

      expect(result).toEqual({
        invalidated_api_keys: ['key_id_123'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
      expect(mockUiam.revokeApiKey).toHaveBeenCalledWith(request, 'key_id_123');
      expect(logger.debug).toHaveBeenCalledWith('Trying to invalidate API key key_id_123');
      expect(logger.debug).toHaveBeenCalledWith('API key key_id_123 was invalidated successfully');
    });

    it('returns error details with type "exception" when a non-Boom error occurs', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      const error = new Error('Revocation failed');
      mockUiam.revokeApiKey.mockRejectedValue(error);

      const result = await uiamApiKeys.invalidate(request, {
        id: 'key_id_123',
      });

      expect(result).toEqual({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [
          {
            type: 'exception',
            reason: 'Failed to invalidate API key key_id_123: Revocation failed',
          },
        ],
      });
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to invalidate API key key_id_123: Revocation failed'
      );
    });

    it('surfaces the UIAM error code in error_details type when a Boom error with payload occurs', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      const boomError = new Boom.Boom('APIKEY_REVOKED');
      boomError.output = {
        statusCode: 404,
        payload: { error: { code: '0xD38358', message: 'APIKEY_REVOKED' } } as any,
        headers: {},
      };
      mockUiam.revokeApiKey.mockRejectedValue(boomError);

      const result = await uiamApiKeys.invalidate(request, {
        id: 'key_id_123',
      });

      expect(result).toEqual({
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [
          {
            type: 'exception',
            reason: expect.stringContaining('Failed to invalidate API key key_id_123'),
            code: '0xD38358',
          },
        ],
      });
    });

    it('does not include code when Boom error has no UIAM error code', async () => {
      const request = createMockRequest('ApiKey essu_uiam_credential_123');
      const boomError = new Boom.Boom('Bad request', { statusCode: 400 });
      mockUiam.revokeApiKey.mockRejectedValue(boomError);

      const result = await uiamApiKeys.invalidate(request, {
        id: 'key_id_123',
      });

      expect(result!.error_details![0].type).toBe('exception');
      expect(result!.error_details![0].code).toBeUndefined();
    });
  });

  describe('convert()', () => {
    it('returns null when license is not enabled', async () => {
      mockLicense.isEnabled.mockReturnValue(false);

      const result = await uiamApiKeys.convert(['es-api-key']);

      expect(result).toBeNull();
      expect(mockUiam.convertApiKeys).not.toHaveBeenCalled();
    });

    it('successfully converts API keys via UIAM', async () => {
      const mockResponse = {
        results: [
          {
            status: 'success' as const,
            id: 'converted-key-id',
            key: 'essu_converted_key',
            description: 'converted key',
            organization_id: 'org-123',
            internal: true,
            role_assignments: {},
            creation_date: '2026-01-01T00:00:00Z',
            expiration_date: null,
          },
        ],
      };
      mockUiam.convertApiKeys.mockResolvedValue(mockResponse);

      const result = await uiamApiKeys.convert(['es-api-key-base64']);

      expect(result).toEqual(mockResponse);
      expect(mockUiam.convertApiKeys).toHaveBeenCalledWith(['es-api-key-base64']);
      expect(logger.debug).toHaveBeenCalledWith('Trying to convert 1 API key(s)');
    });

    it('injects the same elasticsearch URL endpoint for all keys', async () => {
      const mockResponse = {
        results: [
          {
            status: 'success' as const,
            id: 'k1',
            key: 'essu_k1',
            description: 'key 1',
            organization_id: 'org-1',
            internal: true,
            role_assignments: {},
            creation_date: '2026-01-01T00:00:00Z',
            expiration_date: null,
          },
          {
            status: 'failed' as const,
            code: 'ES_API_KEY_AUTHENTICATION_FAILED',
            message: 'Auth failed',
            resource: null,
            type: 'UNKNOWN',
          },
        ],
      };
      mockUiam.convertApiKeys.mockResolvedValue(mockResponse);

      const result = await uiamApiKeys.convert(['valid-key', 'invalid-key']);

      expect(result).toEqual(mockResponse);
      expect(mockUiam.convertApiKeys).toHaveBeenCalledWith(['valid-key', 'invalid-key']);
    });

    it('logs and throws error when UIAM conversion fails', async () => {
      const error = new Error('UIAM service error');
      mockUiam.convertApiKeys.mockRejectedValue(error);

      await expect(uiamApiKeys.convert(['es-api-key'])).rejects.toThrow('UIAM service error');

      expect(logger.error).toHaveBeenCalledWith('Failed to convert API keys: UIAM service error');
    });
  });

  describe('isOwnClientAuthentication()', () => {
    beforeEach(() => {
      mockUiam.getClientAuthentication.mockReturnValue({
        scheme: 'SharedSecret',
        value: 'kibana-shared-secret',
      });
    });

    it("returns true for Kibana's own shared secret", () => {
      expect(uiamApiKeys.isOwnClientAuthentication('kibana-shared-secret')).toBe(true);
      expect(mockUiam.getClientAuthentication).toHaveBeenCalledWith();
    });

    it('returns false for an upstream relay secret', () => {
      expect(uiamApiKeys.isOwnClientAuthentication('upstream-secret')).toBe(false);
    });

    it('returns false when the presented value has a different length', () => {
      expect(uiamApiKeys.isOwnClientAuthentication('short')).toBe(false);
    });
  });

  describe('isExternalApiKey()', () => {
    it('returns true for a user-created UIAM API key', () => {
      authenticatedWithApiKey(false);
      const request = httpServerMock.createKibanaRequest();

      expect(uiamApiKeys.isExternalApiKey(request)).toBe(true);
      expect(mockGetCurrentUser).toHaveBeenCalledWith(request);
    });

    it('returns false for an internally minted UIAM API key', () => {
      authenticatedWithApiKey(true);

      expect(uiamApiKeys.isExternalApiKey(httpServerMock.createKibanaRequest())).toBe(false);
    });

    it('returns false for a session user', () => {
      expect(uiamApiKeys.isExternalApiKey(httpServerMock.createKibanaRequest())).toBe(false);
    });

    it('returns false when there is no current user', () => {
      mockGetCurrentUser.mockReturnValue(null);

      expect(uiamApiKeys.isExternalApiKey(httpServerMock.createKibanaRequest())).toBe(false);
    });

    it('returns true for a fake request marked as carrying an external API key', () => {
      mockGetCurrentUser.mockReturnValue(null);
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey essu_external_credential_123' },
      });
      markExternalUiamCredential(request);

      expect(uiamApiKeys.isExternalApiKey(request)).toBe(true);
    });

    it('returns false for an unmarked fake request', () => {
      mockGetCurrentUser.mockReturnValue(null);
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey essu_internal_credential_123' },
      });

      expect(uiamApiKeys.isExternalApiKey(request)).toBe(false);
    });
  });

  describe('getAuthorizationHeader()', () => {
    it('extracts authorization header from request', () => {
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: 'Bearer test_token_123',
        },
      });

      const result = UiamAPIKeys.getAuthorizationHeader(request);

      expect(result).toBeInstanceOf(HTTPAuthorizationHeader);
      expect(result.scheme).toBe('Bearer');
      expect(result.credentials).toBe('test_token_123');
    });

    it('throws error when authorization header is missing', () => {
      const request = httpServerMock.createKibanaRequest();

      expect(() => UiamAPIKeys.getAuthorizationHeader(request)).toThrow(
        'Unable to determine if request has UIAM credentials, request does not contain an authorization header'
      );
    });

    it('handles ApiKey scheme correctly', () => {
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: 'ApiKey essu_key_value',
        },
      });

      const result = UiamAPIKeys.getAuthorizationHeader(request);

      expect(result.scheme).toBe('ApiKey');
      expect(result.credentials).toBe('essu_key_value');
    });
  });
});
