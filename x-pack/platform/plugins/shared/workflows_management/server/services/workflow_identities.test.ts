/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, securityServiceMock } from '@kbn/core/server/mocks';
import { WorkflowIdentities } from './workflow_identities';

describe('WorkflowIdentities', () => {
  const setup = () => {
    const core = coreMock.createStart();
    const authc = jest.mocked(core.security.authc);
    authc.getPrincipal.mockReturnValue({
      type: 'user',
      username: 'alice',
      userProfileId: 'u_alice',
    });
    authc.getCurrentUser.mockReturnValue(
      securityServiceMock.createMockAuthenticatedUser({ username: 'alice' })
    );
    return {
      core,
      authc,
      request: httpServerMock.createKibanaRequest(),
      identities: new WorkflowIdentities(() => core, true),
    };
  };

  it('shares the session principal across a copy read, creation, and the response', async () => {
    const { request, core, authc, identities } = setup();
    expect(await identities.getProfileId(request)).toBe('u_alice');
    const fields = await identities.getCreationFields(request);
    expect(fields).toMatchObject({
      owner_id: 'u_alice',
      run_as_owner: { username: 'alice', realm: 'native1', profile_uid: 'u_alice' },
    });
    expect(await identities.resolveCreatorIdentity(request)).toEqual(fields.run_as_owner);
    expect(authc.getPrincipal).toHaveBeenCalledTimes(1);
    expect(core.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
  });

  it('uses the credential-scoped OLS principal when available', async () => {
    const { request, core, authc, identities } = setup();
    const ols = securityServiceMock.createOls();
    const scoped = securityServiceMock.createScopedOls();
    ols.asScoped.mockReturnValue(scoped);
    core.security.authz.ols = ols;
    authc.getPrincipal.mockReturnValue({ type: 'api_key', variant: 'stack', apiKeyId: 'key' });
    scoped.getPrincipal.mockResolvedValue({ type: 'user', id: 'key-creator' });
    const [profile, fields] = await Promise.all([
      identities.getProfileId(request),
      identities.getCreationFields(request),
    ]);
    expect(profile).toBe('key-creator');
    expect(fields.run_as_owner?.profile_uid).toBe(profile);
    expect(scoped.getPrincipal).toHaveBeenCalledTimes(1);
    expect(core.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
  });

  it('does not promote an anonymous provider to the user behind it', async () => {
    const { identities, request, authc } = setup();
    authc.getPrincipal.mockReturnValue({ type: 'anonymous', username: 'anonymous' });
    expect(await identities.getCreationFields(request)).toEqual({});
  });

  it('does not use a proxy credential to identify an impersonated user', async () => {
    const { identities } = setup();
    const request = httpServerMock.createKibanaRequest({
      headers: { 'es-security-runas-user': 'bob' },
    });
    await expect(identities.getCreationFields(request)).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
  });

  it('never substitutes a session profile or the username for an unknown principal', async () => {
    const { identities, request, authc, core } = setup();
    authc.getPrincipal.mockReturnValue(null);
    core.userProfile.getCurrentProfileId.mockResolvedValue('wrong-user');
    expect(await identities.getProfileId(request)).toBeUndefined();
    await expect(identities.getCreationFields(request)).rejects.toMatchObject({
      output: { statusCode: 503 },
    });
    expect(authc.getPrincipal).toHaveBeenCalledTimes(1);
    expect(core.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
  });
});
