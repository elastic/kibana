/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../fetch/create_emulator_fetch';
import { resolveTokenUrlAgainstServers } from './token_urls';
import { FORM, spec } from './__fixtures__/oauth_spec';

describe('resolveTokenUrlAgainstServers', () => {
  it('keeps an absolute token URL', () => {
    expect(
      resolveTokenUrlAgainstServers('https://id.example.com/token', ['https://api.example.com/v1'])
    ).toEqual(['https://id.example.com/token']);
  });

  it('resolves a relative token URL against each server', () => {
    expect(
      resolveTokenUrlAgainstServers('/oauth2/v1/token', [
        'https://api.example.com/v1',
        'https://eu.example.com/v1',
      ])
    ).toEqual([
      'https://api.example.com/oauth2/v1/token',
      'https://eu.example.com/oauth2/v1/token',
    ]);
  });

  // `new URL` lowercases `{yourOktaDomain}` and rejects `{protocol}://{name}`, which would leave
  // a token URL that matches nothing. Okta and Datadog declare both shapes.
  it('resolves against templated servers without touching the variables', () => {
    expect(resolveTokenUrlAgainstServers('/oauth2/v1/token', ['https://{yourOktaDomain}'])).toEqual(
      ['https://{yourOktaDomain}/oauth2/v1/token']
    );
    // A server whose scheme is itself a variable has no parseable origin, so its token URL
    // matches on the path alone, as it does for a relative server such as `/v1`.
    expect(
      resolveTokenUrlAgainstServers('/oauth2/v1/token', [
        'https://{subdomain}.{site}',
        '{protocol}://{name}',
      ])
    ).toEqual(['https://{subdomain}.{site}/oauth2/v1/token', '/oauth2/v1/token']);
  });

  it('falls back to the server OpenAPI assumes when a spec declares none', () => {
    expect(resolveTokenUrlAgainstServers('/oauth2/v1/token', [])).toEqual(['/oauth2/v1/token']);
  });

  it('resolves a scheme-relative token URL on each scheme a templated server allows', () => {
    const server = (allowed?: string[]) => ({
      url: '{protocol}://api.example.com/v1',
      variables: { protocol: { default: 'http', ...(allowed ? { enum: allowed } : {}) } },
    });
    expect(resolveTokenUrlAgainstServers('//auth.example.com/token', [server()])).toEqual([
      'http://auth.example.com/token',
    ]);
    expect(
      resolveTokenUrlAgainstServers('//auth.example.com/token', [server(['http', 'https'])])
    ).toEqual(['http://auth.example.com/token', 'https://auth.example.com/token']);
  });

  it('uses https for a scheme-relative token URL when the server has no scheme', () => {
    expect(resolveTokenUrlAgainstServers('//auth.example.com/token', [])).toEqual([
      'https://auth.example.com/token',
    ]);
    expect(resolveTokenUrlAgainstServers('//auth.example.com/token', ['/v1'])).toEqual([
      'https://auth.example.com/token',
    ]);
  });

  it('takes the scheme from the server for a scheme-relative token URL', () => {
    expect(
      resolveTokenUrlAgainstServers('//auth.example.com/token', ['https://api.example.com/v1'])
    ).toEqual(['https://auth.example.com/token']);
  });
});

describe('servers', () => {
  const withServers = (servers: unknown[], tokenUrl: string) => ({
    ...spec,
    servers,
    components: {
      securitySchemes: {
        oauth: { type: 'oauth2', flows: { clientCredentials: { tokenUrl, scopes: {} } } },
      },
    },
  });
  const statusOf = async (emulatorFetch: typeof fetch, url: string) =>
    (
      await emulatorFetch(url, {
        method: 'POST',
        headers: FORM,
        body: 'grant_type=client_credentials&client_id=id',
      })
    ).status;

  it('resolves relative token URLs against templated servers', async () => {
    const zendesk = withServers(
      [
        {
          url: 'https://{subdomain}.zendesk.com/api/v2',
          variables: { subdomain: { default: 'example' } },
        },
      ],
      '/oauth/tokens'
    );
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [zendesk] });

    expect(await statusOf(emulatorFetch, 'https://acme.zendesk.com/oauth/tokens')).toBe(200);
    expect(await statusOf(emulatorFetch, 'https://acme.zendesk.com/api/v2/oauth/tokens')).toBe(404);
  });

  it('resolves relative token URLs against every server', async () => {
    const staged = withServers(
      [{ url: 'https://api.example.com/v1' }, { url: 'https://staging.example.com/v1' }],
      '/oauth/token'
    );
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [staged] });

    expect(await statusOf(emulatorFetch, 'https://api.example.com/oauth/token')).toBe(200);
    expect(await statusOf(emulatorFetch, 'https://staging.example.com/oauth/token')).toBe(200);
  });

  it('keeps absolute token URLs of specs with relative servers', async () => {
    const relative = withServers([{ url: '/v1' }], 'https://auth.example.com/oauth/token');
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [relative] });

    expect(await statusOf(emulatorFetch, 'https://auth.example.com/oauth/token')).toBe(200);
  });

  it('matches relative token URLs of relative servers on any host', async () => {
    const relative = withServers([{ url: '/v1' }], 'oauth/token');
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [relative] });

    expect(await statusOf(emulatorFetch, 'https://anywhere.example.com/oauth/token')).toBe(200);
  });

  it('resolves token URLs against servers with a port variable', async () => {
    const ported = withServers(
      [{ url: 'https://api.example.com:{port}/v1', variables: { port: { default: '8443' } } }],
      '/oauth/token'
    );
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [ported] });

    expect(await statusOf(emulatorFetch, 'https://api.example.com:8443/oauth/token')).toBe(200);
  });

  it('matches hosts but not paths case-insensitively', async () => {
    const mixedCase = withServers(
      [{ url: 'https://API.example.com/v1' }],
      'https://Auth.example.com/OAuth/Token'
    );
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [mixedCase] });

    expect(await statusOf(emulatorFetch, 'https://auth.example.com/OAuth/Token')).toBe(200);
    expect(await statusOf(emulatorFetch, 'https://auth.example.com/oauth/token')).toBe(404);
  });

  it('throws on token URLs that cannot be parsed', () => {
    const invalid = withServers([{ url: 'https://api.example.com' }], 'https://exa mple.com/t');

    expect(() => createEmulatorFetch({ specs: [invalid] })).toThrow(
      'The tokenUrl of the clientCredentials flow of security scheme oauth "https://exa mple.com/t" is not a valid URL'
    );
  });
});

describe('OAuth endpoints the specs do not declare', () => {
  const JSON_HEADERS = { 'content-type': 'application/json' };
  const post = (
    emulatorFetch: typeof fetch,
    url: string,
    body: string,
    headers: Record<string, string> = FORM
  ) => emulatorFetch(url, { method: 'POST', headers, body });

  it('serves listed token URLs, with any value for a variable, ahead of the operations there', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({
      specs: [spec],
      oauth: {
        tokenUrls: [
          {
            url: 'https://login.example.com/{tenant}/token',
            grants: [{ grantType: 'client_credentials' }],
          },
          {
            url: 'https://api.example.com/v1/items',
            grants: [{ grantType: 'client_credentials' }],
          },
        ],
      },
    });

    const tenant = await post(
      emulatorFetch,
      'https://login.example.com/tenant-1/token',
      'grant_type=client_credentials&client_id=id'
    );
    const shadowed = await post(
      emulatorFetch,
      'https://api.example.com/v1/items',
      'grant_type=client_credentials&client_id=id'
    );
    const otherGrant = await post(
      emulatorFetch,
      'https://login.example.com/tenant-1/token',
      'grant_type=password&username=u&password=p'
    );

    expect([tenant.status, shadowed.status, otherGrant.status]).toEqual([200, 200, 400]);
    expect(calls.map(({ operation }) => operation)).toEqual([
      'OAuth token',
      'OAuth token',
      'OAuth token',
    ]);
  });

  it('takes a grant sent as JSON with its own username field', async () => {
    const { fetch: emulatorFetch } = createEmulatorFetch({
      specs: [spec],
      oauth: {
        tokenUrls: [
          {
            url: 'https://tq.example.com/api/token',
            grants: [{ grantType: 'password', bodyFormat: 'json', usernameField: 'email' }],
          },
        ],
      },
    });
    const url = 'https://tq.example.com/api/token';

    const json = await post(
      emulatorFetch,
      url,
      JSON.stringify({ grant_type: 'password', email: 'a@b.c', password: 'p' }),
      JSON_HEADERS
    );
    const noEmail = await post(
      emulatorFetch,
      url,
      JSON.stringify({ grant_type: 'password', username: 'u', password: 'p' }),
      JSON_HEADERS
    );
    const form = await post(emulatorFetch, url, 'grant_type=password&email=a%40b.c&password=p');

    expect(json.status).toBe(200);
    expect(await noEmail.json()).toEqual(
      expect.objectContaining({ error: 'invalid_request', error_description: 'Missing email' })
    );
    expect(await form.json()).toEqual(
      expect.objectContaining({
        error: 'invalid_request',
        error_description: 'Token requests must be sent as application/json',
      })
    );
  });

  it('puts the access token where the client reads it', async () => {
    const { fetch: emulatorFetch } = createEmulatorFetch({
      specs: [spec],
      oauth: {
        tokenUrls: [
          {
            url: 'https://slack.example.com/api/oauth.v2.access',
            grants: [
              { grantType: 'client_credentials', accessTokenPath: 'authed_user.access_token' },
            ],
          },
        ],
      },
    });

    const response = await post(
      emulatorFetch,
      'https://slack.example.com/api/oauth.v2.access',
      'grant_type=client_credentials&client_id=id'
    );

    expect(await response.json()).toEqual({
      authed_user: {
        access_token: 'contract-emulator-access-token',
        token_type: 'Bearer',
        expires_in: 3600,
      },
    });
  });

  it('answers token and authorization requests to URLs no operation matches, when asked to', async () => {
    const unlisted = createEmulatorFetch({
      specs: [spec],
      oauth: { unlisted: { grants: [{ grantType: 'client_credentials' }], authorization: true } },
    });
    const without = createEmulatorFetch({ specs: [spec] });
    const authorizeUrl =
      'https://entered.example.com/authorize?response_type=code&client_id=id&redirect_uri=https%3A%2F%2Fkibana%2Fcb';
    const statuses = async (emulatorFetch: typeof fetch) => [
      (
        await post(
          emulatorFetch,
          'https://entered.example.com/token',
          'grant_type=client_credentials&client_id=id'
        )
      ).status,
      (await post(emulatorFetch, 'https://entered.example.com/token', 'client_id=id')).status,
      (await emulatorFetch(authorizeUrl, { redirect: 'manual' })).status,
    ];

    expect(await statuses(unlisted.fetch)).toEqual([200, 404, 302]);
    expect(await statuses(without.fetch)).toEqual([404, 404, 404]);
    // Only listed URLs are the emulator's own; unlisted ones are any URL.
    expect(unlisted.answers('POST', new URL('https://entered.example.com/token'))).toBe(false);
  });

  it('answers unlisted grants at a token URL the spec declares for other flows', async () => {
    // The user can enter the vendor's own token URL, as an Okta org's is.
    const specTokenUrl = 'https://api.example.com/oauth/token';
    const unlisted = createEmulatorFetch({
      specs: [spec],
      oauth: { unlisted: { grants: [{ grantType: 'client_credentials' }] } },
    });
    const without = createEmulatorFetch({ specs: [spec] });
    const clientCredentials = 'grant_type=client_credentials&client_id=id';

    expect((await post(unlisted.fetch, specTokenUrl, clientCredentials)).status).toBe(200);
    expect(
      (await post(unlisted.fetch, specTokenUrl, 'grant_type=password&username=u&password=p')).status
    ).toBe(200);
    expect(await (await post(without.fetch, specTokenUrl, clientCredentials)).json()).toEqual(
      expect.objectContaining({ error: 'unsupported_grant_type' })
    );
  });

  it('counts listed URLs as answered, and as naming their hosts', () => {
    const { answers, namesHost } = createEmulatorFetch({
      specs: [spec],
      oauth: {
        tokenUrls: [
          { url: 'https://login.example.com/token', grants: [{ grantType: 'client_credentials' }] },
        ],
        authorizationUrls: ['https://login.example.com/authorize'],
      },
    });

    expect(answers('POST', new URL('https://login.example.com/token'))).toBe(true);
    expect(namesHost('POST', new URL('https://login.example.com/token'))).toBe(true);
    expect(namesHost('GET', new URL('https://login.example.com/authorize'))).toBe(true);
    expect(answers('POST', new URL('https://login.example.com/authorize'))).toBe(false);
  });

  it('throws on listed URLs that are not absolute', () => {
    expect(() =>
      createEmulatorFetch({
        specs: [spec],
        oauth: { tokenUrls: [{ url: '/token', grants: [{ grantType: 'client_credentials' }] }] },
      })
    ).toThrow('The token URL "/token" must be an absolute URL');
  });
});
