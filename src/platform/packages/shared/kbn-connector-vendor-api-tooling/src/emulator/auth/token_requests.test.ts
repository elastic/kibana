/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../fetch/create_emulator_fetch';
import { grantedScopes } from '../contract/access_tokens';
import { FORM, spec } from './__fixtures__/oauth_spec';

describe('token requests', () => {
  const { fetch, calls } = createEmulatorFetch({ specs: [spec] });
  const requestToken = async (url: string, init: RequestInit) => {
    const response = await fetch(url, { method: 'POST', headers: FORM, ...init });
    return { status: response.status, body: await response.json() };
  };

  afterEach(() => {
    calls.length = 0;
  });

  it('issues a bearer token the emulator then accepts', async () => {
    const token = await requestToken('https://auth.example.com/oauth/token', {
      body: 'grant_type=client_credentials&client_id=id&client_secret=secret&scope=read',
    });

    expect(token).toEqual({
      status: 200,
      body: {
        access_token: expect.stringMatching(/^contract-emulator-access-token\./),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'read',
      },
    });
    expect(grantedScopes(token.body.access_token)).toEqual(['read']);

    const items = await fetch('https://api.example.com/v1/items', {
      headers: { authorization: `Bearer ${token.body.access_token}` },
    });
    expect(items.status).toBe(200);
    expect(calls.map(({ operation, status }) => [operation, status])).toEqual([
      ['OAuth token', 200],
      ['GET /items', 200],
    ]);
  });

  it('serves a scheme-relative token URL on its host when the server has no scheme', async () => {
    const schemeRelative = {
      ...spec,
      servers: [{ url: '/v1' }],
      components: {
        securitySchemes: {
          oauth: {
            type: 'oauth2',
            flows: { clientCredentials: { tokenUrl: '//auth.example.com/token', scopes: {} } },
          },
        },
      },
    };
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [schemeRelative] });
    const post = (url: string) =>
      emulatorFetch(url, {
        method: 'POST',
        headers: FORM,
        body: 'grant_type=client_credentials&client_id=id',
      });

    const served = await post('https://auth.example.com/token');
    const otherHost = await post('https://other.example.com/token');
    const asPath = await post('https://other.example.com//auth.example.com/token');

    expect([served.status, otherHost.status, asPath.status]).toEqual([200, 404, 404]);
  });

  it('serves a scheme-relative token URL on each scheme a templated server allows', async () => {
    // The token request's status at http and at https, with `protocol` restricted to `allowed`
    const statuses = (allowed: string[]) => {
      const { fetch: emulatorFetch } = createEmulatorFetch({
        specs: [
          {
            ...spec,
            servers: [
              {
                url: '{protocol}://api.example.com/v1',
                variables: { protocol: { default: 'http', enum: allowed } },
              },
            ],
            components: {
              securitySchemes: {
                oauth: {
                  type: 'oauth2',
                  flows: {
                    clientCredentials: { tokenUrl: '//auth.example.com/token', scopes: {} },
                  },
                },
              },
            },
          },
        ],
      });
      return Promise.all(
        ['http', 'https'].map(
          async (scheme) =>
            (
              await emulatorFetch(`${scheme}://auth.example.com/token`, {
                method: 'POST',
                headers: FORM,
                body: 'grant_type=client_credentials&client_id=id',
              })
            ).status
        )
      );
    };

    expect(await statuses(['http', 'https'])).toEqual([200, 200]);
    expect(await statuses(['http'])).toEqual([200, 404]);
  });

  it('resolves relative token and refresh URLs against the server', async () => {
    const password = await requestToken('https://api.example.com/oauth/token', {
      body: 'grant_type=password&username=user&password=pass',
    });
    const refresh = await requestToken('https://api.example.com/oauth/refresh', {
      body: 'grant_type=refresh_token&refresh_token=contract-emulator-refresh-token',
    });

    expect(password.body.refresh_token).toBe('contract-emulator-refresh-token');
    expect(refresh.status).toBe(200);
  });

  it.each([
    ['a JSON body', { headers: { 'content-type': 'application/json' }, body: '{}' }, 400],
    ['an undeclared grant', { body: 'grant_type=authorization_code&code=c' }, 400],
    ['a missing grant parameter', { body: 'grant_type=password&username=user' }, 400],
    ['missing client credentials', { body: 'grant_type=client_credentials' }, 401],
  ])('rejects %s like an authorization server', async (_, init, status) => {
    const { status: actual, body } = await requestToken(
      'https://auth.example.com/oauth/token',
      init
    );

    expect(actual).toBe(status);
    expect(body.error).toEqual(expect.any(String));
    expect(calls[0].requestViolations).toEqual([
      expect.objectContaining({ code: body.error, message: body.error_description }),
    ]);
  });

  it('keeps the original scopes on refresh unless fewer are requested', async () => {
    const password = await requestToken('https://api.example.com/oauth/token', {
      body: 'grant_type=password&username=user&password=pass&scope=read%20write',
    });
    const refresh = (scope?: string) =>
      requestToken('https://api.example.com/oauth/refresh', {
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: password.body.refresh_token,
          ...(scope ? { scope } : {}),
        }).toString(),
      });

    expect(grantedScopes((await refresh()).body.access_token)).toEqual(['read', 'write']);
    expect(grantedScopes((await refresh('read')).body.access_token)).toEqual(['read']);
  });

  it('keeps the original grant in refresh tokens, and refuses to widen it (RFC 6749 §6)', async () => {
    const password = await requestToken('https://api.example.com/oauth/token', {
      body: 'grant_type=password&username=user&password=pass&scope=read%20write',
    });
    const refresh = (refreshToken: string, scope?: string) =>
      requestToken('https://api.example.com/oauth/refresh', {
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          ...(scope ? { scope } : {}),
        }).toString(),
      });

    const narrowed = await refresh(password.body.refresh_token, 'read');
    const again = await refresh(narrowed.body.refresh_token);
    const widened = await refresh(password.body.refresh_token, 'read delete');

    expect(grantedScopes(again.body.access_token)).toEqual(['read', 'write']);
    expect(widened).toEqual({
      status: 400,
      body: expect.objectContaining({ error: 'invalid_scope' }),
    });
  });

  it('reads no scopes from tokens issued without a scope or not issued by the emulator', async () => {
    const { body } = await requestToken('https://auth.example.com/oauth/token', {
      body: 'grant_type=client_credentials&client_id=id',
    });

    expect(body.access_token).toBe('contract-emulator-access-token');
    expect(grantedScopes(body.access_token)).toBeUndefined();
    expect(grantedScopes('a-static-token-from-connector-config')).toBeUndefined();
    expect(grantedScopes('contract-emulator-access-token.not-base64-json')).toBeUndefined();
  });

  it('accepts client credentials in a Basic header', async () => {
    const { status } = await requestToken('https://auth.example.com/oauth/token', {
      headers: { ...FORM, authorization: 'Basic aWQ6c2VjcmV0' },
      body: 'grant_type=client_credentials',
    });

    expect(status).toBe(200);
  });

  describe('JWT bearer assertions', () => {
    const assertion = (claims: Record<string, unknown>) =>
      `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
    const exchange = (jwt: string, scope?: string) =>
      requestToken('https://auth.example.com/oauth/token', {
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: jwt,
          ...(scope ? { scope } : {}),
        }).toString(),
      });

    it('issues an access token for the scopes the assertion claims', async () => {
      const { status, body } = await exchange(assertion({ scope: 'read write' }));

      expect({ status, body }).toEqual({
        status: 200,
        body: {
          access_token: expect.stringMatching(/^contract-emulator-access-token\./),
          token_type: 'Bearer',
          expires_in: 3600,
        },
      });
      expect(grantedScopes(body.access_token)).toEqual(['read', 'write']);
    });

    it('reads the scopes from the request when the assertion claims none (RFC 7523)', async () => {
      const { body } = await exchange(assertion({ iss: 'service-account' }), 'read');

      expect(grantedScopes(body.access_token)).toEqual(['read']);
    });

    it('issues an ID token for a target audience', async () => {
      expect(await exchange(assertion({ target_audience: 'https://fn.example.com' }))).toEqual({
        status: 200,
        body: { id_token: 'contract-emulator-id-token', expires_in: 3600 },
      });
    });

    it('rejects an assertion that is not a JWT', async () => {
      expect((await exchange('not-a-jwt')).body.error).toBe('invalid_grant');
    });
  });
});
