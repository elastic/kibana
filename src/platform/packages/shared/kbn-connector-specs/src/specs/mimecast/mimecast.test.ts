/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Mimecast } from './mimecast';
import { answer, API, ctx, gatewayFail, httpError, mockClient, run, sent } from './test_helpers';

const withRegion = (region: string, tokenUrl?: string) =>
  ({ ...ctx, config: { region }, secrets: tokenUrl ? { tokenUrl } : undefined }) as ActionContext;

describe('Mimecast connector', () => {
  it('ships to Agent Builder and Workflows with the fixed token URL', () => {
    expect(Mimecast.metadata.id).toBe('.mimecast');
    expect(Mimecast.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(Mimecast.auth?.types).toEqual([
      expect.objectContaining({
        type: 'oauth_client_credentials',
        defaults: {
          tokenUrl: 'https://api.services.mimecast.com/oauth/token',
          tokenEndpointAuthMethod: 'client_secret_post',
        },
      }),
    ]);
  });

  it('calls the API host of the selected region', async () => {
    answer({ data: [{ url: 'https://example.com', success: true }], fail: [] });
    await Mimecast.actions.decodeUrl.handler(
      withRegion('de', 'https://de-api.services.mimecast.com/oauth/token'),
      { url: 'https://protect-de.mimecast.com/s/abc' }
    );
    expect(sent().url).toBe('https://de-api.services.mimecast.com/api/ttp/url/decode-url');
  });

  it('refuses a token URL of another region before any request', async () => {
    await expect(
      Mimecast.actions.decodeUrl.handler(
        withRegion('uk', 'https://api.services.mimecast.com/oauth/token'),
        { url: 'https://protect-uk.mimecast.com/s/abc' }
      )
    ).rejects.toThrow(
      'Mimecast decodeUrl failed: the token URL https://api.services.mimecast.com/oauth/token is not on the API host of the selected region (https://uk-api.services.mimecast.com).'
    );
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it('keeps the HTTP status and Retry-After of a Mimecast error body', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(429, gatewayFail('err_rate_limit', 'Too many requests'), { 'retry-after': '30' })
    );
    const error = await run('decodeUrl', { url: 'https://protect-xx.mimecast.com/s/abc' }).catch(
      (e: unknown) => e
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Mimecast decodeUrl failed (status 429): err_rate_limit: Too many requests'
    );
    expect(error).toMatchObject({ response: { status: 429, headers: { 'retry-after': '30' } } });
  });

  it.each([
    ['releaseHeldMessage', { secureId: 'sec-1' }, [{ key: { id: 'sec-1' } }]],
    ['deleteManagedUrl', { id: 'url-1' }, [{ key: { id: 'url-1' }, errors: [] }]],
    ['rejectHeldMessage', { secureId: 'sec-1' }, [{}]],
    [
      'permitOrBlockSender',
      { sender: 'a@example.com', to: 'b@example.com', action: 'block' },
      ['x'],
    ],
  ])('%s fails on a fail[] entry without a readable error', async (name, input, fail) => {
    answer({ meta: { status: 200 }, data: [], fail });
    await expect(run(name, input)).rejects.toThrow(
      `Mimecast ${name} failed: failed: Mimecast listed the request under fail[] without an error code`
    );
  });

  it('test reads one blocked-sender policy', async () => {
    answer({ policies: [], meta: {} });
    await expect(Mimecast.test?.handler(ctx)).resolves.toEqual({
      message: 'Connected to Mimecast',
    });
    expect(sent()).toEqual({
      method: 'get',
      url: `${API}/policy-management/cloud-gateway/v1/blocked-senders/policies`,
      params: { pageSize: 1 },
    });
  });

  it('test fails on an answer that is not a policy list', async () => {
    answer('<html>login</html>');
    await expect(Mimecast.test?.handler(ctx)).rejects.toThrow(
      'Mimecast test failed: unexpected answer to the blocked-sender policy list'
    );
  });
});
