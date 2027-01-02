/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { API, httpError, makeCtx, UNAUTHORIZED } from './test_helpers';
import { WithSecureElements } from './withsecure_elements';

describe('WithSecure Elements connector spec', () => {
  it('declares its identity', () => {
    expect(WithSecureElements.metadata).toMatchObject({
      id: '.withsecure_elements',
      displayName: 'WithSecure Elements',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  // The scope says what an action changes. An agent can call the actions with isTool.
  it('has the expected actions, scopes and tools', () => {
    expect(
      Object.entries(WithSecureElements.actions).map(([name, { scope, isTool }]) => [
        name,
        scope,
        isTool,
      ])
    ).toEqual([
      ['listIncidents', 'read', true],
      ['listDetections', 'read', true],
      ['listIncidentUpdates', 'read', true],
      ['updateIncidentStatus', 'destroy', true],
      ['addIncidentComment', 'write', true],
      ['listDevices', 'read', true],
      ['listDeviceOperations', 'read', true],
      ['isolateDevice', 'destroy', false],
      ['releaseDevice', 'destroy', false],
      ['scanDevice', 'write', true],
      ['terminateProcess', 'destroy', false],
      ['listResponseActions', 'read', true],
    ]);
  });

  it('names no action in the skill that agents cannot call', () => {
    const hidden = Object.entries(WithSecureElements.actions).filter(([, { isTool }]) => !isTool);
    expect(hidden.filter(([name]) => WithSecureElements.skill?.includes(name))).toEqual([]);
  });

  it.each([
    ['listDevices', 'WithSecure ignores every other filter'],
    ['listDeviceOperations', 'An empty list does not mean'],
    ['updateIncidentStatus', 'Call it only when the user or your instructions ask for it.'],
    ['addIncidentComment', 'read listIncidentUpdates before you send it again'],
    ['listResponseActions', 'finished does not mean that it succeeded'],
  ])('warns in the description of %s', (name, warning) => {
    // An agent can get this description without the skill.
    expect(WithSecureElements.actions[name].description).toContain(warning);
  });

  describe('authentication', () => {
    const [authType] = WithSecureElements.auth?.types ?? [];
    const { schema } = getSchemaForAuthType(authType);
    const secrets = {
      authType: 'oauth_client_credentials',
      clientId: 'id',
      clientSecret: 'secret',
    };

    it('sends the client ID and secret to the fixed token URL with HTTP Basic', () => {
      expect(schema.parse({ ...secrets, scope: ' connect.api.read ' })).toMatchObject({
        tokenUrl: `${API}/as/token.oauth2`,
        tokenEndpointAuthMethod: 'client_secret_basic',
        scope: 'connect.api.read',
      });
      expect(WithSecureElements.auth?.headers).toEqual({ 'User-Agent': 'ElasticKibana' });
    });

    it.each([{}, { scope: '' }, { scope: ' ' }])('asks for the scope with %j', (scope) => {
      expect(schema.safeParse({ ...secrets, ...scope }).success).toBe(false);
    });
  });

  it('tests the connection with one read', async () => {
    const { ctx, calls } = makeCtx(() => ({ clientId: 'some-client-id' }));
    await expect(WithSecureElements.test?.handler(ctx)).resolves.toEqual({});
    expect(calls).toEqual([
      expect.objectContaining({ method: 'GET', url: `${API}/whoami/v1/whoami` }),
    ]);
  });

  it('fails the connection test when WithSecure refuses it', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(401, UNAUTHORIZED);
    });
    await expect(WithSecureElements.test?.handler(ctx)).rejects.toThrow('Unauthorized.');
  });
});
