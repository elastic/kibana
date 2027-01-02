/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseManifest } from '../common/manifest';
import { HttpStatusError } from './http_status_error';
import {
  credentialVariable,
  fetchTextForSources,
  secretsOf,
  SourceCredentialError,
  withSourceCredentials,
} from './source_credentials';
import type { PostForm, PostJson } from './live_protocol_sources';

const credentials = (
  manifest: ReturnType<typeof parseManifest>,
  fetchWith: (url: string, headers: Record<string, string>) => Promise<string>,
  env: Record<string, string | undefined>,
  post?: PostJson,
  postForm?: PostForm
) => withSourceCredentials({ manifest, fetchWith, env, post, postForm });

const source = {
  format: 'openapi',
  url: 'https://api.vendor.example.com/openapi.json',
  authenticated: { secret: 'vendor' },
  fetchedAt: '2026-12-01T00:00:00.000Z',
};
const manifest = parseManifest(JSON.stringify({ sources: { v1: source }, operations: {} }));

describe('withSourceCredentials', () => {
  const env = { [credentialVariable('vendor')]: 'secret-token' };

  it('sends the credential to the source origin only', async () => {
    const fetchWith = jest.fn().mockResolvedValue('{}');
    const fetchText = credentials(manifest, fetchWith, env);

    await fetchText('https://api.vendor.example.com/schemas/a.json');
    await fetchText('https://elsewhere.example.com/b.json');

    expect(fetchWith).toHaveBeenNthCalledWith(1, 'https://api.vendor.example.com/schemas/a.json', {
      authorization: 'Bearer secret-token',
    });
    expect(fetchWith).toHaveBeenNthCalledWith(2, 'https://elsewhere.example.com/b.json', {});
  });

  const graphql = {
    format: 'graphql',
    url: 'https://specs.vendor.example.com/schema.graphql',
    endpoints: ['https://api.vendor.example.com/graphql'],
    authenticated: { secret: 'vendor' },
    fetchedAt: '2026-12-01T00:00:00.000Z',
  };

  it('does not send the credential to the endpoints the connector calls', async () => {
    const other = parseManifest(JSON.stringify({ sources: { graphql }, operations: {} }));
    const fetchWith = jest.fn().mockResolvedValue('');

    await credentials(other, fetchWith, env)('https://api.vendor.example.com/graphql');

    expect(fetchWith).toHaveBeenCalledWith('https://api.vendor.example.com/graphql', {});
  });

  it('refuses two credentials for one origin, as a request could be for either', () => {
    const withSecond = (authenticated: Record<string, unknown>) =>
      parseManifest(
        JSON.stringify({
          sources: { v1: source, v2: { ...source, authenticated } },
          operations: {},
        })
      );

    expect(() => credentials(withSecond({ secret: 'other' }), jest.fn(), env)).toThrow(
      'https://api.vendor.example.com need to use the same credential'
    );
    expect(() =>
      credentials(withSecond({ secret: 'vendor', scheme: 'Bearer' }), jest.fn(), env)
    ).not.toThrow();
  });

  it('takes the header and scheme from the manifest', async () => {
    const authenticated = { secret: 'vendor', header: 'x-api-key', scheme: 'none' };
    const custom = parseManifest(
      JSON.stringify({ sources: { v1: { ...source, authenticated } }, operations: {} })
    );
    const fetchWith = jest.fn().mockResolvedValue('{}');

    await credentials(custom, fetchWith, env)('https://api.vendor.example.com/x');

    expect(fetchWith).toHaveBeenCalledWith('https://api.vendor.example.com/x', {
      'x-api-key': 'secret-token',
    });
  });

  it('reports a missing credential without making a request', async () => {
    const fetchWith = jest.fn();

    await expect(
      credentials(manifest, fetchWith, {})('https://api.vendor.example.com/x')
    ).rejects.toMatchObject({ reason: 'missing' });
    expect(fetchWith).not.toHaveBeenCalled();
  });

  it.each([401, 403])('reports a %s as an expired credential, never echoing it', async (status) => {
    const fetchWith = jest.fn().mockRejectedValue(new HttpStatusError(status, 'Nope'));

    const error = await credentials(
      manifest,
      fetchWith,
      env
    )('https://api.vendor.example.com/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SourceCredentialError);
    expect(error).toMatchObject({ reason: 'expired' });
    expect((error as Error).message).toMatch(/^credential expired:/);
    expect((error as Error).message).not.toContain('secret-token');
  });

  it('asks the server of a live source, with the credential, instead of reading its URL', async () => {
    const live = parseManifest(
      JSON.stringify({
        sources: {
          graphql: {
            format: 'graphql',
            url: 'https://api.vendor.example.com/graphql',
            endpoints: ['https://api.vendor.example.com/graphql'],
            authenticated: { secret: 'vendor', fetch: 'introspection' },
            fetchedAt: '2026-12-01T00:00:00.000Z',
          },
        },
        operations: {},
      })
    );
    const fetchWith = jest.fn();
    const post = jest.fn().mockResolvedValue({
      text: JSON.stringify({ data: { __schema: {} } }),
      contentType: 'application/json',
      header: () => null,
    });

    await credentials(live, fetchWith, env, post)('https://api.vendor.example.com/graphql');

    expect(fetchWith).not.toHaveBeenCalled();
    expect(post.mock.calls[0][1]).toMatchObject({ authorization: 'Bearer secret-token' });
  });

  it('reports a live source refused with a 401 as an expired credential', async () => {
    const live = parseManifest(
      JSON.stringify({
        sources: {
          mcp: {
            format: 'mcp',
            url: 'https://mcp.vendor.example.com',
            endpoints: ['https://mcp.vendor.example.com'],
            authenticated: { secret: 'vendor', fetch: 'tools_list' },
            fetchedAt: '2026-12-01T00:00:00.000Z',
          },
        },
        operations: {},
      })
    );
    const post = jest.fn().mockRejectedValue(new HttpStatusError(401, 'Unauthorized'));

    await expect(
      credentials(live, jest.fn(), env, post)('https://mcp.vendor.example.com')
    ).rejects.toMatchObject({ reason: 'expired' });
  });

  it('leaves other failures as they are', async () => {
    const failure = new HttpStatusError(500, 'Boom');
    const fetchWith = jest.fn().mockRejectedValue(failure);

    await expect(
      credentials(manifest, fetchWith, env)('https://api.vendor.example.com/x')
    ).rejects.toBe(failure);
  });
});

describe('fetchTextForSources', () => {
  const variable = credentialVariable('vendor');

  afterEach(() => {
    delete process.env[variable];
  });

  it('sends credentials only when a source is authenticated', async () => {
    process.env[variable] = 'secret-token';
    const fetchText = jest.fn();
    const fetchWithHeaders = jest.fn().mockResolvedValue('{}');
    const open = parseManifest(
      JSON.stringify({ sources: { v1: { ...source, authenticated: undefined } }, operations: {} })
    );

    expect(fetchTextForSources(undefined, { fetchText, fetchWithHeaders })).toBe(fetchText);
    expect(fetchTextForSources(open, { fetchText, fetchWithHeaders })).toBe(fetchText);
    await fetchTextForSources(manifest, { fetchText, fetchWithHeaders })(source.url);

    expect(fetchWithHeaders).toHaveBeenCalledWith(source.url, {
      authorization: 'Bearer secret-token',
    });
    expect(fetchText).not.toHaveBeenCalled();
  });
});

describe('secretsOf', () => {
  it('names the secrets of the authenticated sources only', () => {
    const mixed = parseManifest(
      JSON.stringify({
        sources: {
          v1: source,
          v2: { ...source, authenticated: undefined },
        },
        operations: {},
      })
    );

    expect(secretsOf(mixed)).toEqual(['vendor']);
  });
});

describe('an OAuth client', () => {
  const oauthManifest = (oauth: Record<string, unknown>) =>
    parseManifest(
      JSON.stringify({
        sources: {
          v1: { ...source, authenticated: { secret: 'vendor', oauth } },
        },
        operations: {},
      })
    );
  const token = {
    text: JSON.stringify({ access_token: 'access-1' }),
    contentType: null,
    header: () => null,
  };
  const URL_OF = 'https://api.vendor.example.com/x';

  it('exchanges client credentials once and sends the access token', async () => {
    const clientManifest = oauthManifest({
      grant: 'client_credentials',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
      params: { box_subject_type: 'enterprise', box_subject_id: '42' },
    });
    const fetchWith = jest.fn().mockResolvedValue('{}');
    const postForm = jest.fn().mockResolvedValue(token);
    const env = {
      [credentialVariable('vendor_client_id')]: 'id',
      [credentialVariable('vendor_client_secret')]: 'shh',
    };
    const fetchText = credentials(clientManifest, fetchWith, env, undefined, postForm);

    await fetchText(URL_OF);
    await fetchText(URL_OF);

    expect(postForm).toHaveBeenCalledTimes(1);
    expect(postForm).toHaveBeenCalledWith(
      'https://api.vendor.example.com/oauth2/token',
      { accept: 'application/json' },
      {
        grant_type: 'client_credentials',
        box_subject_type: 'enterprise',
        box_subject_id: '42',
        client_id: 'id',
        client_secret: 'shh',
      }
    );
    expect(fetchWith).toHaveBeenCalledWith(URL_OF, { authorization: 'Bearer access-1' });
  });

  it('exchanges a client again for a source that asks for another scope', async () => {
    const oauth = {
      grant: 'client_credentials',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
    };
    const clientManifest = parseManifest(
      JSON.stringify({
        sources: {
          v1: { ...source, authenticated: { secret: 'vendor', oauth: { ...oauth, scope: 'a' } } },
          v2: {
            ...source,
            url: 'https://other.vendor.example.com/openapi.json',
            authenticated: { secret: 'vendor', oauth: { ...oauth, scope: 'b' } },
          },
        },
        operations: {},
      })
    );
    const postForm = jest.fn().mockResolvedValue(token);
    const env = {
      [credentialVariable('vendor_client_id')]: 'id',
      [credentialVariable('vendor_client_secret')]: 'shh',
    };
    const fetchWith = jest.fn().mockResolvedValue('{}');
    const fetchText = credentials(clientManifest, fetchWith, env, undefined, postForm);

    await fetchText(URL_OF);
    await fetchText('https://other.vendor.example.com/openapi.json');

    expect(postForm.mock.calls.map(([, , form]) => form.scope)).toEqual(['a', 'b']);
  });

  it('exchanges a refresh token, with no client secret for an app that has none', async () => {
    const clientManifest = oauthManifest({
      grant: 'refresh_token',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
    });
    const postForm = jest.fn().mockResolvedValue(token);
    const env = {
      [credentialVariable('vendor_client_id')]: 'id',
      [credentialVariable('vendor_refresh_token')]: 'refresh-1',
    };

    await credentials(
      clientManifest,
      jest.fn().mockResolvedValue('{}'),
      env,
      undefined,
      postForm
    )(URL_OF);

    expect(postForm.mock.calls[0][2]).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: 'id',
    });
  });

  it('can send the client form-encoded in a Basic header instead of the body', async () => {
    const clientManifest = oauthManifest({
      grant: 'client_credentials',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
      clientAuth: 'basic',
    });
    const postForm = jest.fn().mockResolvedValue(token);
    const env = {
      [credentialVariable('vendor_client_id')]: 'id',
      [credentialVariable('vendor_client_secret')]: 's+h:h',
    };

    await credentials(
      clientManifest,
      jest.fn().mockResolvedValue('{}'),
      env,
      undefined,
      postForm
    )(URL_OF);

    const [, headers, form] = postForm.mock.calls[0];
    expect(headers.authorization).toBe(`Basic ${Buffer.from('id:s%2Bh%3Ah').toString('base64')}`);
    expect(form).toEqual({ grant_type: 'client_credentials' });
  });

  it('names every missing field, and reports a refused client as expired', async () => {
    const clientManifest = oauthManifest({
      grant: 'client_credentials',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
    });

    await expect(
      credentials(clientManifest, jest.fn(), {}, undefined, jest.fn())(URL_OF)
    ).rejects.toThrow(
      /CONNECTOR_VENDOR_API_SECRET_VENDOR_CLIENT_ID, CONNECTOR_VENDOR_API_SECRET_VENDOR_CLIENT_SECRET not set/
    );

    const env = {
      [credentialVariable('vendor_client_id')]: 'id',
      [credentialVariable('vendor_client_secret')]: 'shh',
    };
    const refused = jest.fn().mockRejectedValue(new HttpStatusError(401, 'Unauthorized'));
    const error = await credentials(
      clientManifest,
      jest.fn(),
      env,
      undefined,
      refused
    )(URL_OF).catch((e: unknown) => e);
    expect(error).toMatchObject({ reason: 'expired' });
    expect((error as Error).message).not.toContain('shh');
  });

  it.each([
    ['invalid_client', 401, 'expired'],
    ['invalid_grant', 400, 'expired'],
    ['invalid_scope', 400, undefined],
    [undefined, 401, 'expired'],
    [undefined, 400, undefined],
  ])('reads the refusal %s with a %s as %s', async (code, status, reason) => {
    const clientManifest = oauthManifest({
      grant: 'client_credentials',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
    });
    const env = {
      [credentialVariable('vendor_client_id')]: 'id',
      [credentialVariable('vendor_client_secret')]: 'shh',
    };
    const refused = jest
      .fn()
      .mockRejectedValue(
        new HttpStatusError(status, 'Refused', code && JSON.stringify({ error: code }))
      );

    const error = await credentials(
      clientManifest,
      jest.fn(),
      env,
      undefined,
      refused
    )(URL_OF).catch((e: unknown) => e);

    expect((error as SourceCredentialError).reason).toBe(reason);
    expect((error as Error).message).toContain(code ?? String(status));
  });

  it('names the Vault fields a client reads', () => {
    const clientManifest = oauthManifest({
      grant: 'refresh_token',
      tokenUrl: 'https://api.vendor.example.com/oauth2/token',
    });

    expect(secretsOf(clientManifest)).toEqual([
      'vendor_client_id',
      'vendor_client_secret',
      'vendor_refresh_token',
    ]);
  });
});
