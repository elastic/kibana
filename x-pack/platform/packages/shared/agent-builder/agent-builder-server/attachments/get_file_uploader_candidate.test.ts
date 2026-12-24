/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import { getFileUploaderCandidate } from './get_file_uploader_candidate';

type CurrentUser = NonNullable<ReturnType<SecurityServiceStart['authc']['getCurrentUser']>>;
type Principal = ReturnType<SecurityServiceStart['authc']['getPrincipal']>;

const API_KEY_ID = 'key-1';
const request = { headers: {} } as unknown as KibanaRequest;
const keyUser: Partial<CurrentUser> = { username: 'alice' };
const stackKey: Principal = { type: 'api_key', apiKeyId: API_KEY_ID, variant: 'stack' };

const createSecurity = (user: Partial<CurrentUser> | null, principal: Principal = null) =>
  ({
    authc: { getCurrentUser: () => user, getPrincipal: () => principal },
  }) as unknown as SecurityServiceStart;

const createEsClient = (getApiKey: jest.Mock) =>
  ({ security: { getApiKey } }) as unknown as ElasticsearchClient;

const ownerFound = () =>
  jest.fn().mockResolvedValue({ api_keys: [{ id: API_KEY_ID, profile_uid: 'u_alice' }] });

const responseError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { status: statusCode },
    headers: {},
    warnings: [],
    meta: {} as never,
  });

describe('getFileUploaderCandidate', () => {
  it('returns the profile of a session user without an ES call', async () => {
    const getApiKey = jest.fn();

    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity(
        { username: 'alice', profile_uid: 'u_alice' },
        { type: 'user', username: 'alice', userProfileId: 'u_alice' }
      ),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice', profile_uid: 'u_alice' });
    expect(getApiKey).not.toHaveBeenCalled();
  });

  it("returns the key owner's profile for an Elasticsearch API key", async () => {
    const getApiKey = ownerFound();

    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity(keyUser, stackKey),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice', profile_uid: 'u_alice' });
    expect(getApiKey).toHaveBeenCalledWith({ with_profile_uid: true, id: API_KEY_ID });
  });

  it('keeps a profile the request already has, without an ES call', async () => {
    const getApiKey = jest.fn();

    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity({ ...keyUser, profile_uid: 'u_alice' }, stackKey),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice', profile_uid: 'u_alice' });
    expect(getApiKey).not.toHaveBeenCalled();
  });

  it.each<[string, Principal]>([
    [
      'anonymous access, even when it signs in with an API key',
      { type: 'anonymous', username: 'guest' },
    ],
    [
      'a service account',
      { type: 'service_account', serviceAccountId: 'elastic/kibana', variant: 'stack' },
    ],
    ['a Cloud API key', { type: 'api_key', apiKeyId: API_KEY_ID, variant: 'uiam' }],
    ['a user without a profile', { type: 'user', username: 'alice' }],
  ])('does not look up a key owner for %s', async (_, principal) => {
    const getApiKey = ownerFound();

    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity(keyUser, principal),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice' });
    expect(getApiKey).not.toHaveBeenCalled();
  });

  it('does not look up the key owner when a proxy runs as another user', async () => {
    const getApiKey = ownerFound();

    const candidate = await getFileUploaderCandidate({
      request: { headers: { 'es-security-runas-user': 'alice' } } as unknown as KibanaRequest,
      security: createSecurity(keyUser, stackKey),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice' });
    expect(getApiKey).not.toHaveBeenCalled();
  });

  it('returns no profile when the key owner has none', async () => {
    const getApiKey = jest.fn().mockResolvedValue({ api_keys: [{ id: API_KEY_ID }] });

    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity(keyUser, stackKey),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice', profile_uid: undefined });
  });

  it.each([403, 404])('returns no profile when the key lookup answers %s', async (statusCode) => {
    const getApiKey = jest.fn().mockRejectedValue(responseError(statusCode));

    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity(keyUser, stackKey),
      esClient: createEsClient(getApiKey),
    });

    expect(candidate).toEqual({ username: 'alice', profile_uid: undefined });
  });

  it('throws other lookup errors', async () => {
    const getApiKey = jest.fn().mockRejectedValue(responseError(500));

    await expect(
      getFileUploaderCandidate({
        request,
        security: createSecurity(keyUser, stackKey),
        esClient: createEsClient(getApiKey),
      })
    ).rejects.toThrow();
  });

  it('returns null without a current user', async () => {
    const candidate = await getFileUploaderCandidate({
      request,
      security: createSecurity(null),
      esClient: createEsClient(jest.fn()),
    });

    expect(candidate).toBeNull();
  });
});
