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
  secretsOf,
  SourceCredentialError,
  withSourceCredentials,
} from './source_credentials';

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
    const fetchText = withSourceCredentials(manifest, fetchWith, env);

    await fetchText('https://api.vendor.example.com/schemas/a.json');
    await fetchText('https://elsewhere.example.com/b.json');

    expect(fetchWith).toHaveBeenNthCalledWith(1, 'https://api.vendor.example.com/schemas/a.json', {
      authorization: 'Bearer secret-token',
    });
    expect(fetchWith).toHaveBeenNthCalledWith(2, 'https://elsewhere.example.com/b.json', {});
  });

  it('takes the header and scheme from the manifest', async () => {
    const authenticated = { secret: 'vendor', header: 'x-api-key', scheme: 'none' };
    const custom = parseManifest(
      JSON.stringify({ sources: { v1: { ...source, authenticated } }, operations: {} })
    );
    const fetchWith = jest.fn().mockResolvedValue('{}');

    await withSourceCredentials(custom, fetchWith, env)('https://api.vendor.example.com/x');

    expect(fetchWith).toHaveBeenCalledWith('https://api.vendor.example.com/x', {
      'x-api-key': 'secret-token',
    });
  });

  it('reports a missing credential without making a request', async () => {
    const fetchWith = jest.fn();

    await expect(
      withSourceCredentials(manifest, fetchWith, {})('https://api.vendor.example.com/x')
    ).rejects.toMatchObject({ reason: 'missing' });
    expect(fetchWith).not.toHaveBeenCalled();
  });

  it.each([401, 403])('reports a %s as an expired credential, never echoing it', async (status) => {
    const fetchWith = jest.fn().mockRejectedValue(new HttpStatusError(status, 'Nope'));

    const error = await withSourceCredentials(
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

    await withSourceCredentials(
      live,
      fetchWith,
      env,
      post
    )('https://api.vendor.example.com/graphql');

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
      withSourceCredentials(live, jest.fn(), env, post)('https://mcp.vendor.example.com')
    ).rejects.toMatchObject({ reason: 'expired' });
  });

  it('leaves other failures as they are', async () => {
    const failure = new HttpStatusError(500, 'Boom');
    const fetchWith = jest.fn().mockRejectedValue(failure);

    await expect(
      withSourceCredentials(manifest, fetchWith, env)('https://api.vendor.example.com/x')
    ).rejects.toBe(failure);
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
