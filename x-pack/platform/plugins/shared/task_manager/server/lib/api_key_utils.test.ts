/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isRequestApiKeyType,
  hasApiKeyAuthorizationScheme,
  hasApiKey,
  shouldCloneApiKeyFromRequest,
  getApiKeyFromRequest,
  getUiamApiKeyId,
  getUiamApiKeySecret,
  isUsableUiamApiKey,
  createApiKey,
  getApiKeyAndUserScope,
} from './api_key_utils';
import { coreMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import type { AuthenticatedUser, FakeRawRequest } from '@kbn/core/server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { asSpaceId } from '@kbn/core-spaces-common';

const mockTask = {
  id: 'task',
  params: { hello: 'world' },
  state: { foo: 'bar' },
  taskType: 'report',
};

describe('api_key_utils', () => {
  describe('isRequestApiKeyType', () => {
    test('should return true if the request is made by a API key', () => {
      const mockUser = { authentication_type: 'api_key' } as AuthenticatedUser;
      expect(isRequestApiKeyType(mockUser)).toBeTruthy();
    });

    test('should return false if the request is made by a user', () => {
      const mockUser = { authentication_type: 'basic' } as AuthenticatedUser;
      expect(isRequestApiKeyType(mockUser)).toBeFalsy();
    });
  });

  describe('getUiamApiKeySecret', () => {
    test('returns a raw UIAM credential as-is (grant path format)', () => {
      expect(getUiamApiKeySecret('essu_raw_secret')).toBe('essu_raw_secret');
    });

    test('extracts the secret from the `base64(id:secret)` format (UIAM provisioning path)', () => {
      const stored = Buffer.from('key-id:essu_converted_secret').toString('base64');

      expect(getUiamApiKeySecret(stored)).toBe('essu_converted_secret');
    });

    test('returns the stored value untouched when it decodes to a non-UIAM credential', () => {
      const stored = Buffer.from('key-id:not-a-uiam-secret').toString('base64');

      expect(getUiamApiKeySecret(stored)).toBe(stored);
    });

    test('returns the stored value untouched when it is neither raw nor base64 encoded', () => {
      expect(getUiamApiKeySecret('!!!not-base64!!!')).toBe('!!!not-base64!!!');
    });
  });

  describe('isUsableUiamApiKey', () => {
    test('accepts a raw UIAM credential (grant path format)', () => {
      expect(isUsableUiamApiKey('essu_raw_secret')).toBe(true);
    });

    test('accepts the `base64(id:secret)` format (UIAM provisioning path)', () => {
      expect(isUsableUiamApiKey(Buffer.from('key-id:essu_secret').toString('base64'))).toBe(true);
    });

    test('rejects a value that decodes to a non-UIAM credential', () => {
      expect(isUsableUiamApiKey(Buffer.from('key-id:not-a-uiam-secret').toString('base64'))).toBe(
        false
      );
    });

    test('rejects a value that was not decrypted', () => {
      expect(isUsableUiamApiKey('ZW5jcnlwdGVkLXVpYW0ta2V5')).toBe(false);
    });
  });

  describe('getUiamApiKeyId', () => {
    test('extracts the id from the `base64(id:secret)` format', () => {
      expect(getUiamApiKeyId(Buffer.from('key-id:essu_secret').toString('base64'))).toBe('key-id');
    });

    test('returns undefined for a raw user-created Cloud key, which has no id', () => {
      expect(getUiamApiKeyId('essu_user_created_key')).toBeUndefined();
    });

    test('returns undefined when the decoded secret is not a UIAM credential', () => {
      expect(
        getUiamApiKeyId(Buffer.from('key-id:not-a-uiam-secret').toString('base64'))
      ).toBeUndefined();
    });

    test('returns undefined for a missing key', () => {
      expect(getUiamApiKeyId()).toBeUndefined();
      expect(getUiamApiKeyId(null)).toBeUndefined();
      expect(getUiamApiKeyId('')).toBeUndefined();
    });
  });

  describe('getApiKeyFromRequest', () => {
    test('should return the API key from a request', () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');

      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const result = getApiKeyFromRequest(request);
      expect(result).toEqual({ id: 'apiKeyId', api_key: 'apiKey' });
    });

    test('should return null if request is missing the authorization header', () => {
      const request = httpServerMock.createKibanaRequest();
      const result = getApiKeyFromRequest(request);
      expect(result).toBeNull();
    });

    test('should return a raw user-created UIAM API key without an id', () => {
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey essu_user_created_key`,
        },
      });

      const result = getApiKeyFromRequest(request);
      expect(result).toEqual({ api_key: 'essu_user_created_key' });
    });
  });

  describe('hasApiKeyAuthorizationScheme', () => {
    const requestWith = (authorization?: string) =>
      httpServerMock.createKibanaRequest({ headers: authorization ? { authorization } : {} });

    test.each(['ApiKey', 'apikey', 'APIKEY'])('is true for the %s scheme', (scheme) => {
      expect(hasApiKeyAuthorizationScheme(requestWith(`${scheme} abc`))).toBe(true);
    });

    test.each(['Bearer token', 'Basic dXNlcjpwYXNz'])('is false for "%s"', (authorization) => {
      expect(hasApiKeyAuthorizationScheme(requestWith(authorization))).toBe(false);
    });

    test('is false without an authorization header', () => {
      expect(hasApiKeyAuthorizationScheme(requestWith())).toBe(false);
    });
  });

  describe('hasApiKey', () => {
    const apiKeyUser = { authentication_type: 'api_key' } as AuthenticatedUser;
    const sessionUser = { authentication_type: 'token' } as AuthenticatedUser;
    const apiKeyHeader = { authorization: `ApiKey ${Buffer.from('id:key').toString('base64')}` };

    describe('real request', () => {
      test('follows the authenticated user', () => {
        const request = httpServerMock.createKibanaRequest({ headers: apiKeyHeader });

        expect(hasApiKey(apiKeyUser, request)).toBe(true);
        expect(hasApiKey(sessionUser, request)).toBe(false);
      });

      test('ignores an ApiKey header that Core did not authenticate (route with authc disabled)', () => {
        // Unchanged from before: the schedule goes through the grant, which rejects the `ApiKey`
        // scheme, instead of storing an unverified header as a user-created key that is never
        // invalidated.
        const request = httpServerMock.createKibanaRequest({ headers: apiKeyHeader });

        expect(hasApiKey(null, request)).toBe(false);
      });
    });

    describe('fake request', () => {
      test('follows the authorization scheme', () => {
        expect(
          hasApiKey(null, httpServerMock.createFakeKibanaRequest({ headers: apiKeyHeader }))
        ).toBe(true);
        expect(
          hasApiKey(
            null,
            httpServerMock.createFakeKibanaRequest({ headers: { authorization: 'Bearer token' } })
          )
        ).toBe(false);
        expect(
          hasApiKey(
            null,
            httpServerMock.createFakeKibanaRequest({
              headers: { authorization: 'Basic dXNlcjpwYXNz' },
            })
          )
        ).toBe(false);
      });

      test('does not consult the enriched user, which names who the request acts for', () => {
        const enrichedUser = { username: 'jdoe', profile_uid: 'u_jdoe' } as AuthenticatedUser;
        const bearerRequest = httpServerMock.createFakeKibanaRequest({
          headers: { authorization: 'Bearer token' },
        });

        expect(hasApiKey(enrichedUser, bearerRequest)).toBe(false);
        expect(
          hasApiKey(enrichedUser, httpServerMock.createFakeKibanaRequest({ headers: apiKeyHeader }))
        ).toBe(true);
      });
    });
  });

  describe('shouldCloneApiKeyFromRequest', () => {
    const apiKeyUser = { authentication_type: 'api_key' } as AuthenticatedUser;
    const apiKeyHeader = { authorization: `ApiKey ${Buffer.from('id:key').toString('base64')}` };
    const security = coreMock.createStart().security;

    test('clones a real API key request only when the caller asks for it', () => {
      const request = httpServerMock.createKibanaRequest({ headers: apiKeyHeader });

      expect(
        shouldCloneApiKeyFromRequest(security, request, { cloneApiKey: true }, apiKeyUser)
      ).toBe(true);
      expect(shouldCloneApiKeyFromRequest(security, request, {}, apiKeyUser)).toBe(false);
      expect(shouldCloneApiKeyFromRequest(security, request, undefined, apiKeyUser)).toBe(false);
    });

    test('never clones a request without an API key, even when asked to', () => {
      const sessionUser = { authentication_type: 'token' } as AuthenticatedUser;
      const realBearer = httpServerMock.createKibanaRequest({
        headers: { authorization: 'Bearer token' },
      });
      const fakeBearer = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'Bearer token' },
      });

      expect(
        shouldCloneApiKeyFromRequest(security, realBearer, { cloneApiKey: true }, sessionUser)
      ).toBe(false);
      expect(shouldCloneApiKeyFromRequest(security, fakeBearer, { cloneApiKey: true }, null)).toBe(
        false
      );
    });

    test('always clones a fake request that carries an API key', () => {
      const request = httpServerMock.createFakeKibanaRequest({ headers: apiKeyHeader });

      expect(shouldCloneApiKeyFromRequest(security, request, undefined, null)).toBe(true);
      expect(shouldCloneApiKeyFromRequest(security, request, { cloneApiKey: false }, null)).toBe(
        true
      );
    });

    test('resolves the user from the request when none is given', () => {
      const request = httpServerMock.createKibanaRequest({ headers: apiKeyHeader });
      (security.authc.getCurrentUser as jest.Mock).mockReturnValueOnce(apiKeyUser);

      expect(shouldCloneApiKeyFromRequest(security, request, { cloneApiKey: true })).toBe(true);
      expect(security.authc.getCurrentUser).toHaveBeenCalledWith(request);
    });
  });

  describe('createApiKey', () => {
    test('should create the API key if the request was made by the client', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'basic',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValueOnce(mockUser);

      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: testUser',
        api_key: 'apiKey',
      });

      const result = await createApiKey([mockTask], request, coreStart.security);
      const apiKeyResult = result.get('task');
      const decodedApiKey = Buffer.from(apiKeyResult!.apiKey, 'base64').toString();
      expect(decodedApiKey).toEqual('apiKeyId:apiKey');

      expect(coreStart.security.authc.apiKeys.areAPIKeysEnabled).toHaveBeenCalled();
      expect(coreStart.security.authc.getCurrentUser).toHaveBeenCalledWith(request);
      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).toHaveBeenCalledWith(
        request,
        {
          name: 'TaskManager: report - testUser',
          role_descriptors: {},
          metadata: { managed: true },
        },
        {}
      );
    });

    test('should return the API key if the request was made by API key', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      const result = await createApiKey([mockTask], request, coreStart.security);
      const apiKeyResult = result.get('task');
      const decodedApiKey = Buffer.from(apiKeyResult!.apiKey, 'base64').toString();
      expect(decodedApiKey).toEqual('apiKeyId:apiKey');

      expect(coreStart.security.authc.apiKeys.areAPIKeysEnabled).toHaveBeenCalled();
      expect(coreStart.security.authc.getCurrentUser).toHaveBeenCalledWith(request);
      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).not.toHaveBeenCalled();
    });

    test('should throw if the request was made by a raw user-created UIAM API key', async () => {
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey essu_user_created_key`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      await expect(
        createApiKey([mockTask], request, coreStart.security)
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Cannot use a user-provided Cloud (UIAM) API key to schedule tasks in this environment; an Elasticsearch API key is required."`
      );
    });

    test('should clone the API key if the request is a fake request', async () => {
      const mockApiKey = Buffer.from('apiKeyId:my-fake-apiKey').toString('base64');
      const fakeRawRequest: FakeRawRequest = {
        headers: {
          authorization: `ApiKey ${mockApiKey}`,
        },
      };

      const fakeRequest = kibanaRequestFactory(fakeRawRequest);

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      const result = await createApiKey([mockTask], fakeRequest, coreStart.security);
      const apiKeyResult = result.get('task');
      const decodedApiKey = Buffer.from(apiKeyResult!.apiKey, 'base64').toString();
      expect(decodedApiKey).toEqual('clonedApiKeyId:clonedApiKey');

      expect(coreStart.security.authc.apiKeys.areAPIKeysEnabled).toHaveBeenCalled();
      expect(coreStart.security.authc.getCurrentUser).toHaveBeenCalledWith(fakeRequest);
      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).toHaveBeenCalledWith(
        fakeRequest,
        {
          name: 'TaskManager: report - testUser',
          metadata: { managed: true },
        }
      );
      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).not.toHaveBeenCalled();
    });

    test('should clone the API key when cloneApiKey is true on a user API key request', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      const result = await createApiKey([mockTask], request, coreStart.security, {
        cloneApiKey: true,
      });
      const apiKeyResult = result.get('task');
      const decodedApiKey = Buffer.from(apiKeyResult!.apiKey, 'base64').toString();
      expect(decodedApiKey).toEqual('clonedApiKeyId:clonedApiKey');

      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).toHaveBeenCalledWith(request, {
        name: 'TaskManager: report - testUser',
        metadata: { managed: true },
      });
      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).not.toHaveBeenCalled();
    });

    test('should not pass refresh when cloning without refreshApiKey', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest
        .fn()
        .mockReturnValue({ authentication_type: 'api_key', username: 'testUser' });
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      await createApiKey([mockTask], request, coreStart.security, { cloneApiKey: true });

      const [[, cloneParams]] = jest.mocked(coreStart.security.authc.apiKeys.cloneAsInternalUser)
        .mock.calls;
      expect(cloneParams).not.toHaveProperty('refresh');
    });

    test('should not pass refresh when granting without refreshApiKey', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest
        .fn()
        .mockReturnValueOnce({ authentication_type: 'basic', username: 'testUser' });
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: testUser',
        api_key: 'apiKey',
      });

      await createApiKey([mockTask], request, coreStart.security);

      const [[, , grantOptions]] = jest.mocked(coreStart.security.authc.apiKeys.grantAsInternalUser)
        .mock.calls;
      expect(grantOptions).not.toHaveProperty('refresh');
    });

    test('should skip the refresh when cloning with refreshApiKey false', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest
        .fn()
        .mockReturnValue({ authentication_type: 'api_key', username: 'testUser' });
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      await createApiKey([mockTask], request, coreStart.security, {
        cloneApiKey: true,
        refreshApiKey: false,
      });

      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).toHaveBeenCalledWith(request, {
        name: 'TaskManager: report - testUser',
        metadata: { managed: true },
        refresh: false,
      });
    });

    test('should skip the refresh when granting with refreshApiKey false', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest
        .fn()
        .mockReturnValueOnce({ authentication_type: 'basic', username: 'testUser' });
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: testUser',
        api_key: 'apiKey',
      });

      await createApiKey([mockTask], request, coreStart.security, { refreshApiKey: false });

      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).toHaveBeenCalledWith(
        request,
        {
          name: 'TaskManager: report - testUser',
          role_descriptors: {},
          metadata: { managed: true },
        },
        { refresh: false }
      );
    });

    test('should reuse one cloned API key per task type when cloneApiKey is true in a batch', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      const tasks = [
        { ...mockTask, id: 'task-1' },
        { ...mockTask, id: 'task-2' },
      ];

      const result = await createApiKey(tasks, request, coreStart.security, {
        cloneApiKey: true,
      });

      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).toHaveBeenCalledTimes(1);
      expect(result.get('task-1')?.apiKeyId).toEqual('clonedApiKeyId');
      expect(result.get('task-2')?.apiKeyId).toEqual('clonedApiKeyId');
    });

    test('should throw if API keys are not enabled', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(false);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(null);

      await expect(createApiKey([mockTask], request, coreStart.security)).rejects.toMatchObject({
        message: 'API keys are not enabled, cannot create API key.',
      });
    });

    test('should throw if API key cannot be retrieved from user request', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          bad_authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      await expect(createApiKey([mockTask], request, coreStart.security)).rejects.toMatchObject({
        message: 'Could not extract API key from user request header.',
      });

      expect(coreStart.security.authc.apiKeys.areAPIKeysEnabled).toHaveBeenCalled();
      expect(coreStart.security.authc.getCurrentUser).toHaveBeenCalledWith(request);
      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).not.toHaveBeenCalled();
    });

    test('should grant from a fake request that carries a bearer token instead of an API key', async () => {
      const fakeRequest = kibanaRequestFactory({
        headers: { authorization: 'Bearer some-access-token' },
      });

      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(null);
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'grantedApiKeyId',
        name: 'TaskManager: report',
        api_key: 'grantedApiKey',
      });

      const result = await createApiKey([mockTask], fakeRequest, coreStart.security);
      const decodedApiKey = Buffer.from(result.get('task')!.apiKey, 'base64').toString();
      expect(decodedApiKey).toEqual('grantedApiKeyId:grantedApiKey');

      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).toHaveBeenCalledWith(
        fakeRequest,
        {
          name: 'TaskManager: report',
          role_descriptors: {},
          metadata: { managed: true },
        },
        {}
      );
      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).not.toHaveBeenCalled();
    });

    test('should grant from a fake request that carries basic credentials', async () => {
      const fakeRequest = kibanaRequestFactory({
        headers: { authorization: `Basic ${Buffer.from('elastic:changeme').toString('base64')}` },
      });

      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(null);
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'grantedApiKeyId',
        name: 'TaskManager: report',
        api_key: 'grantedApiKey',
      });

      await createApiKey([mockTask], fakeRequest, coreStart.security);

      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).toHaveBeenCalledTimes(1);
      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).not.toHaveBeenCalled();
    });

    test('should clone a fake request API key regardless of the scheme casing', async () => {
      const mockApiKey = Buffer.from('apiKeyId:my-fake-apiKey').toString('base64');
      const fakeRequest = kibanaRequestFactory({
        headers: { authorization: `APIKEY ${mockApiKey}` },
      });

      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(null);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report',
        api_key: 'clonedApiKey',
      });

      await createApiKey([mockTask], fakeRequest, coreStart.security);

      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).toHaveBeenCalledTimes(1);
      expect(coreStart.security.authc.apiKeys.grantAsInternalUser).not.toHaveBeenCalled();
    });

    test('should throw if a fake request has no authorization header', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const fakeRawRequest: FakeRawRequest = {
        headers: {
          bad_authorization: `ApiKey ${mockApiKey}`,
        },
      };

      const fakeRequest = kibanaRequestFactory(fakeRawRequest);

      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(null);
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest
        .fn()
        .mockRejectedValueOnce(
          new Error('Unable to grant an API Key, request does not contain an authorization header')
        );

      await expect(createApiKey([mockTask], fakeRequest, coreStart.security)).rejects.toMatchObject(
        {
          message: 'Unable to grant an API Key, request does not contain an authorization header',
        }
      );

      expect(coreStart.security.authc.apiKeys.areAPIKeysEnabled).toHaveBeenCalled();
      expect(coreStart.security.authc.getCurrentUser).toHaveBeenCalledWith(fakeRequest);
      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).not.toHaveBeenCalled();
    });

    test('should throw if API key was not created', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'basic',
        username: 'testUser',
      };
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValueOnce(mockUser);
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce(null);
      await expect(createApiKey([mockTask], request, coreStart.security)).rejects.toMatchObject({
        message: 'Could not create API key.',
      });
    });

    test('reports keys created before a later task type grant fails', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();
      const onApiKeyCreated = jest.fn();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockResolvedValue(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue({
        authentication_type: 'basic',
        username: 'testUser',
      });
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest
        .fn()
        .mockResolvedValueOnce({ id: 'first-key-id', api_key: 'first-key-secret' })
        .mockRejectedValueOnce(new Error('second grant failed'));

      await expect(
        createApiKey(
          [mockTask, { ...mockTask, id: 'second-task', taskType: 'second-report' }],
          request,
          coreStart.security,
          { onApiKeyCreated }
        )
      ).rejects.toThrow('second grant failed');

      expect(onApiKeyCreated).toHaveBeenCalledTimes(1);
      expect(onApiKeyCreated).toHaveBeenCalledWith({ apiKeyId: 'first-key-id' });
    });
  });

  describe('getUserScope', () => {
    test('should return the users scope based on their request', async () => {
      const request = httpServerMock.createKibanaRequest({ spaceId: 'test-space' });
      const coreStart = coreMock.createStart();

      const mockUser = {
        authentication_type: 'basic',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: testUser',
        api_key: 'apiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], request, coreStart.security);

      expect(result.get('task')).toEqual({
        apiKey: 'YXBpS2V5SWQ6YXBpS2V5',
        userScope: {
          apiKeyId: 'apiKeyId',
          spaceId: 'test-space',
          apiKeyCreatedByUser: false,
          userName: 'testUser',
        },
      });
    });

    test('should default space to default if space is not found', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();

      const mockUser = {
        authentication_type: 'basic',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: testUser',
        api_key: 'apiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], request, coreStart.security);

      expect(result.get('task')).toEqual({
        apiKey: 'YXBpS2V5SWQ6YXBpS2V5',
        userScope: {
          apiKeyId: 'apiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
          userName: 'testUser',
        },
      });
    });

    test('should set apiKeyCreatedByUser to true if the API key existed prior on user request', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      const result = await getApiKeyAndUserScope([mockTask], request, coreStart.security);

      expect(result.get('task')).toEqual({
        apiKey: 'YXBpS2V5SWQ6YXBpS2V5',
        userScope: {
          apiKeyId: 'apiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: true,
          userName: 'testUser',
        },
      });
    });

    test('should set apiKeyCreatedByUser to false if the API key was cloned from a fake request', async () => {
      const mockApiKey = Buffer.from('apiKeyId:my-fake-apiKey').toString('base64');
      const fakeRawRequest: FakeRawRequest = {
        headers: {
          authorization: `ApiKey ${mockApiKey}`,
        },
      };
      const fakeRequest = kibanaRequestFactory(fakeRawRequest);

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], fakeRequest, coreStart.security);

      expect(result.get('task')).toEqual({
        apiKey: 'Y2xvbmVkQXBpS2V5SWQ6Y2xvbmVkQXBpS2V5',
        userScope: {
          apiKeyId: 'clonedApiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
          userName: 'testUser',
        },
      });
    });

    test('should own the key granted from a fake request that carries a bearer token', async () => {
      const fakeRequest = kibanaRequestFactory({
        headers: { authorization: 'Bearer some-access-token' },
        spaceId: asSpaceId('marketing'),
      });

      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(null);
      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'grantedApiKeyId',
        name: 'TaskManager: report',
        api_key: 'grantedApiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], fakeRequest, coreStart.security);

      // The task owns the granted key, so it is invalidated with the task.
      expect(result.get('task')).toEqual({
        apiKey: Buffer.from('grantedApiKeyId:grantedApiKey').toString('base64'),
        userScope: {
          apiKeyId: 'grantedApiKeyId',
          spaceId: asSpaceId('marketing'),
          apiKeyCreatedByUser: false,
        },
      });
      expect(coreStart.security.authc.apiKeys.cloneAsInternalUser).not.toHaveBeenCalled();
    });

    test('should set apiKeyCreatedByUser to false when cloneApiKey is true', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report - testUser',
        api_key: 'clonedApiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], request, coreStart.security, {
        cloneApiKey: true,
      });

      expect(result.get('task')).toEqual({
        apiKey: 'Y2xvbmVkQXBpS2V5SWQ6Y2xvbmVkQXBpS2V5',
        userScope: {
          apiKeyId: 'clonedApiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
          userName: 'testUser',
        },
      });
    });

    test('should not throw when scheduling a fake request whose enriched user blocks identity fields', async () => {
      const mockApiKey = Buffer.from('apiKeyId:my-fake-apiKey').toString('base64');
      const fakeRawRequest: FakeRawRequest = {
        headers: {
          authorization: `ApiKey ${mockApiKey}`,
        },
        path: '/',
      };
      const fakeRequest = kibanaRequestFactory(fakeRawRequest);

      // Mirror the production proxy: only `profile_uid` is readable.
      const blockedFields = new Set([
        'username',
        'email',
        'full_name',
        'roles',
        'enabled',
        'metadata',
        'authentication_realm',
        'lookup_realm',
        'authentication_provider',
        'authentication_type',
        'elastic_cloud_user',
        'operator',
        'api_key',
      ]);
      const enrichedUser = new Proxy({ profile_uid: 'u_profile_enriched' } as AuthenticatedUser, {
        get: (target, prop, receiver) => {
          if (typeof prop === 'string' && blockedFields.has(prop)) {
            return undefined;
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      const coreStart = coreMock.createStart();
      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(enrichedUser);
      coreStart.security.authc.apiKeys.cloneAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'clonedApiKeyId',
        name: 'TaskManager: report',
        api_key: 'clonedApiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], fakeRequest, coreStart.security);

      // Fake requests clone the caller's key; reading blocked identity fields must not throw.
      expect(result.get('task')).toEqual({
        apiKey: 'Y2xvbmVkQXBpS2V5SWQ6Y2xvbmVkQXBpS2V5',
        userScope: {
          apiKeyId: 'clonedApiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
          userProfileId: 'u_profile_enriched',
        },
      });
    });

    test('should capture userProfileId from the current user profile_uid', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();

      const mockUser = {
        authentication_type: 'basic',
        username: 'testUser',
        profile_uid: 'u_profile_12345',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: testUser',
        api_key: 'apiKey',
      });

      const result = await getApiKeyAndUserScope([mockTask], request, coreStart.security);

      expect(result.get('task')).toEqual({
        apiKey: 'YXBpS2V5SWQ6YXBpS2V5',
        userScope: {
          apiKeyId: 'apiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: false,
          userProfileId: 'u_profile_12345',
          userName: 'testUser',
        },
      });
    });

    test('should still capture userProfileId when apiKeyCreatedByUser is true', async () => {
      const mockApiKey = Buffer.from('apiKeyId:apiKey').toString('base64');
      const request = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `ApiKey: ${mockApiKey}`,
        },
      });

      const coreStart = coreMock.createStart();
      const mockUser = {
        authentication_type: 'api_key',
        username: 'testUser',
        profile_uid: 'u_profile_12345',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      const result = await getApiKeyAndUserScope([mockTask], request, coreStart.security);

      expect(result.get('task')).toEqual({
        apiKey: 'YXBpS2V5SWQ6YXBpS2V5',
        userScope: {
          apiKeyId: 'apiKeyId',
          spaceId: asSpaceId('default'),
          apiKeyCreatedByUser: true,
          userProfileId: 'u_profile_12345',
          userName: 'testUser',
        },
      });
    });

    test('should only call getCurrentUser once when processing multiple tasks', async () => {
      const request = httpServerMock.createKibanaRequest();
      const coreStart = coreMock.createStart();

      const mockUser = {
        authentication_type: 'basic',
        username: 'testUser',
        profile_uid: 'u_profile_12345',
      };

      coreStart.security.authc.apiKeys.areAPIKeysEnabled = jest.fn().mockReturnValueOnce(true);
      coreStart.security.authc.getCurrentUser = jest.fn().mockReturnValue(mockUser);

      coreStart.security.authc.apiKeys.grantAsInternalUser = jest.fn().mockResolvedValueOnce({
        id: 'apiKeyId',
        name: 'TaskManager: report',
        api_key: 'apiKey',
      });

      await getApiKeyAndUserScope(
        [
          { ...mockTask, id: 'task-1' },
          { ...mockTask, id: 'task-2' },
          { ...mockTask, id: 'task-3' },
        ],
        request,
        coreStart.security
      );

      expect(coreStart.security.authc.getCurrentUser).toHaveBeenCalledTimes(1);
    });
  });
});
