/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PaloAltoScm } from './palo_alto_scm';
import { API, ctx, httpError, mockClient, ok, sent } from './test_helpers';

const TOKEN_URL = 'https://auth.apps.paloaltonetworks.com/oauth2/access_token';
const [authType] = PaloAltoScm.auth?.types ?? [];
const overrides = typeof authType === 'object' ? authType.overrides : undefined;

describe('PaloAltoScm spec', () => {
  it('ships Agent Builder and Workflows, with no events', () => {
    expect(PaloAltoScm.metadata.id).toBe('.palo_alto_scm');
    expect(PaloAltoScm.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(PaloAltoScm.events).toBeUndefined();
  });

  it('uses OAuth client credentials with Basic client auth and the fixed token URL', () => {
    expect(typeof authType === 'object' && authType.type).toBe('oauth_client_credentials');
    expect(typeof authType === 'object' && authType.defaults).toEqual({
      tokenUrl: TOKEN_URL,
      tokenEndpointAuthMethod: 'client_secret_basic',
    });
    const tokenUrl = overrides?.fields?.tokenUrl;
    expect(tokenUrl?.safeParse(TOKEN_URL).success).toBe(true);
    expect(tokenUrl?.safeParse('https://attacker.example/token').success).toBe(false);
    const method = overrides?.fields?.tokenEndpointAuthMethod;
    expect(method?.parse(undefined)).toBe('client_secret_basic');
    expect(method?.safeParse('client_secret_post').success).toBe(false);
  });

  it('accepts only tsg_id:<digits> as the scope', () => {
    const scope = overrides?.fields?.scope;
    expect(scope?.safeParse('tsg_id:1234567890').success).toBe(true);
    expect(scope?.safeParse('tsg_id:abc').success).toBe(false);
    expect(scope?.safeParse('1234567890').success).toBe(false);
    expect(scope?.safeParse(`tsg_id:${'1'.repeat(70)}`).success).toBe(false);
  });

  it('marks every write action as not a tool', () => {
    const tools = Object.entries(PaloAltoScm.actions)
      .filter(([, action]) => action.isTool)
      .map(([name, action]) => [name, action.scope]);
    expect(tools.every(([, scope]) => scope === 'read')).toBe(true);
    expect(Object.keys(PaloAltoScm.actions)).toHaveLength(34);
  });
});

describe('test', () => {
  const test = (context: typeof ctx) => PaloAltoScm.test?.handler(context);

  it('lists one folder and reports the folder count', async () => {
    mockClient.request.mockResolvedValue(ok({ data: [{ name: 'Shared' }], total: 10 }));
    await expect(test(ctx)).resolves.toEqual({
      message: 'Connected to Strata Cloud Manager: 10 folders.',
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${API}/config/setup/v1/folders`,
      params: { limit: 1 },
    });
  });

  it('keeps the axios error and puts the status and vendor message first', async () => {
    const error = httpError(403, { error: { code: 'AUTHZ_DENIED', message: 'Access denied' } });
    mockClient.request.mockRejectedValue(error);
    await expect(test(ctx)).rejects.toBe(error);
    expect(error.message).toBe('test: 403 Access denied');
  });

  it('throws a request error without a response unchanged', async () => {
    const error = Object.assign(new Error('connect ECONNREFUSED'), { isAxiosError: true });
    mockClient.request.mockRejectedValue(error);
    await expect(test(ctx)).rejects.toBe(error);
    expect(error.message).toBe('connect ECONNREFUSED');
  });
});
