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
import {
  answer,
  API,
  ctx,
  gatewayFail,
  httpError,
  inputOf,
  mockClient,
  run,
  sent,
} from './test_helpers';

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

  it('offers only the read actions to agents', () => {
    const actions = Object.entries(Mimecast.actions);
    const tools = actions.filter(([, action]) => action.isTool);
    expect(actions).toHaveLength(20);
    expect(tools.map(([name]) => name).sort()).toEqual([
      'decodeUrl',
      'findGroups',
      'findRemediationIncidents',
      'getMessageInfo',
      'getRemediationIncident',
      'getThreatFeed',
      'listBlockedSenderPolicies',
      'listGroupMembers',
      'listHeldMessages',
      'listManagedUrls',
      'searchMessages',
    ]);
    tools.forEach(([, action]) => expect(action.scope).toBe('read'));
    actions
      .filter(([, action]) => !action.isTool)
      .forEach(([, action]) => expect(action.scope).not.toBe('read'));
  });

  it('hides the scope field of the connection form and keeps the input defaults and bounds', () => {
    expect(Mimecast.auth?.types[0]).toMatchObject({
      overrides: { meta: { scope: { hidden: true } } },
    });
    expect(inputOf('getThreatFeed').parse({}).maxLength).toBe(20000);
    const searchBy = (count: number) => ({
      start: '2026-01-01T00:00:00Z',
      admin: true,
      searchBy: Array.from({ length: count }, () => ({ fieldName: 'from', value: 'a' })),
    });
    expect(inputOf('listHeldMessages').safeParse(searchBy(10)).success).toBe(true);
    expect(inputOf('listHeldMessages').safeParse(searchBy(11)).success).toBe(false);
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
});
