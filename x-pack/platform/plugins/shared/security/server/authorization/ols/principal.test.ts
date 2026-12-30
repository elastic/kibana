/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import type { AuthenticatedPrincipal } from '@kbn/core-security-common';

import { resolvePrincipal } from './principal';

const API_KEY_HEADER = `ApiKey ${Buffer.from('key-id:key-secret').toString('base64')}`;
const UIAM_API_KEY_HEADER = 'ApiKey essu_uiam_key';
const BASIC_HEADER = `Basic ${Buffer.from('alice:password').toString('base64')}`;

const createFakeRequest = (headers: Record<string, string> = {}) =>
  kibanaRequestFactory({ headers, auth: { isAuthenticated: true } });

describe('resolvePrincipal', () => {
  let getAuthenticatedPrincipal: jest.Mock<AuthenticatedPrincipal | null, [KibanaRequest]>;
  let getCredentialProfileId: jest.Mock<Promise<string | undefined>, [KibanaRequest]>;

  beforeEach(() => {
    getAuthenticatedPrincipal = jest.fn().mockReturnValue({ type: 'user', username: 'alice' });
    getCredentialProfileId = jest.fn().mockResolvedValue('u_alice');
  });

  const resolve = (request: KibanaRequest) =>
    resolvePrincipal({
      request,
      getAuthenticatedPrincipal,
      getCredentialProfileId,
      logger: loggingSystemMock.createLogger(),
    });

  it('returns nothing for an unauthenticated request without any lookup', async () => {
    await expect(
      resolve(httpServerMock.createKibanaRequest({ auth: { isAuthenticated: false } }))
    ).resolves.toBeUndefined();

    expect(getAuthenticatedPrincipal).not.toHaveBeenCalled();
    expect(getCredentialProfileId).not.toHaveBeenCalled();
  });

  it('returns nothing for an anonymous user', async () => {
    getAuthenticatedPrincipal.mockReturnValue({ type: 'anonymous', username: 'anon' });

    await expect(resolve(httpServerMock.createKibanaRequest())).resolves.toBeUndefined();
    expect(getCredentialProfileId).not.toHaveBeenCalled();
  });

  it('returns nothing for a run-as request without any lookup', async () => {
    const request = httpServerMock.createKibanaRequest({
      headers: { authorization: API_KEY_HEADER, 'es-security-runas-user': 'alice' },
    });

    await expect(resolve(request)).resolves.toBeUndefined();
    expect(getAuthenticatedPrincipal).not.toHaveBeenCalled();
    expect(getCredentialProfileId).not.toHaveBeenCalled();
  });

  it('returns the service account behind a service account token', async () => {
    getAuthenticatedPrincipal.mockReturnValue({
      type: 'service_account',
      serviceAccountId: 'elastic/kibana',
      variant: 'stack',
    });

    await expect(resolve(httpServerMock.createKibanaRequest())).resolves.toEqual({
      type: 'service_account',
      id: 'elastic/kibana',
    });
    expect(getCredentialProfileId).not.toHaveBeenCalled();
  });

  it('returns the UIAM service account a request or a workload runs as', async () => {
    getAuthenticatedPrincipal.mockReturnValue({
      type: 'service_account',
      serviceAccountId: 'uiam-account-id',
      variant: 'uiam',
    });

    await expect(resolve(httpServerMock.createKibanaRequest())).resolves.toEqual({
      type: 'service_account',
      id: 'uiam-account-id',
    });
    await expect(resolve(createFakeRequest())).resolves.toEqual({
      type: 'service_account',
      id: 'uiam-account-id',
    });
    expect(getCredentialProfileId).not.toHaveBeenCalled();
  });

  it('returns the profile of a session user without any lookup', async () => {
    getAuthenticatedPrincipal.mockReturnValue({
      type: 'user',
      username: 'cloud-user',
      userProfileId: 'u_cloud',
    });

    await expect(resolve(httpServerMock.createKibanaRequest())).resolves.toEqual({
      type: 'user',
      id: 'u_cloud',
    });
    expect(getCredentialProfileId).not.toHaveBeenCalled();
  });

  describe('credentials', () => {
    it.each([
      ['a Stack API key', API_KEY_HEADER],
      ['a UIAM API key', UIAM_API_KEY_HEADER],
      ['Basic credentials', BASIC_HEADER],
    ])('returns the profile of the user that %s act for', async (_, authorization) => {
      const request = httpServerMock.createKibanaRequest({ headers: { authorization } });

      await expect(resolve(request)).resolves.toEqual({ type: 'user', id: 'u_alice' });
      expect(getCredentialProfileId).toHaveBeenCalledWith(request);
    });

    it.each([
      ['an API key', API_KEY_HEADER],
      ['Basic credentials', BASIC_HEADER],
    ])(
      'returns the user that %s act for on a fake request, ignoring the user it carries',
      async (_, authorization) => {
        // The user attached to a background task request only describes who initiated it.
        getAuthenticatedPrincipal.mockReturnValue({
          type: 'user',
          username: 'initiator',
          userProfileId: 'u_initiator',
        });

        await expect(resolve(createFakeRequest({ authorization }))).resolves.toEqual({
          type: 'user',
          id: 'u_alice',
        });
      }
    );

    it('returns nothing for a fake request without credentials, ignoring the user it carries', async () => {
      getAuthenticatedPrincipal.mockReturnValue({
        type: 'user',
        username: 'initiator',
        userProfileId: 'u_initiator',
      });
      getCredentialProfileId.mockResolvedValue(undefined);

      await expect(resolve(createFakeRequest())).resolves.toBeUndefined();
    });

    it('returns nothing when the credentials act for no user or the user has no profile', async () => {
      getCredentialProfileId.mockResolvedValue(undefined);

      await expect(
        resolve(httpServerMock.createKibanaRequest({ headers: { authorization: API_KEY_HEADER } }))
      ).resolves.toBeUndefined();
    });

    it('throws when the credential lookup fails', async () => {
      const failure = new Error('Elasticsearch is unavailable');
      getCredentialProfileId.mockRejectedValue(failure);

      await expect(
        resolve(httpServerMock.createKibanaRequest({ headers: { authorization: API_KEY_HEADER } }))
      ).rejects.toBe(failure);
    });
  });
});
