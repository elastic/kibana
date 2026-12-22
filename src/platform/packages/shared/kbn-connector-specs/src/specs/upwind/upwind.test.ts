/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { REGION_SERVERS } from './constants';
import { Upwind } from './upwind';
import { ctx, httpError, ok, request, resetMocksAroundEachTest, sent, V2 } from './test_helpers';

resetMocksAroundEachTest();

const MUTATING = [
  'updateDetection',
  'updateStories',
  'updateAsset',
  'createMalwareIndicators',
  'updatePolicy',
];

describe('Upwind connector definition', () => {
  it('ships to Agent Builder and Workflows, as a technical preview with an enterprise license', () => {
    expect(Upwind.metadata.id).toBe('.upwind');
    expect(Upwind.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(Upwind.metadata.isTechnicalPreview).toBe(true);
    expect(Upwind.metadata.minimumLicense).toBe('enterprise');
  });

  it('has the 20 actions; only the read actions are agent tools', () => {
    const names = Object.keys(Upwind.actions);
    expect(names).toHaveLength(20);
    for (const name of names) {
      expect(Upwind.actions[name].isTool).toBe(!MUTATING.includes(name));
    }
  });

  it('gives actions that can overwrite data the destroy scope and creation the write scope', () => {
    expect(Upwind.actions.createMalwareIndicators.scope).toBe('write');
    for (const name of MUTATING.filter((n) => n !== 'createMalwareIndicators')) {
      expect(Upwind.actions[name].scope).toBe('destroy');
    }
  });

  it('lists exactly the US, EU and ME regions, with US first and the default', () => {
    expect(REGION_SERVERS).toEqual({
      US: 'https://api.upwind.io',
      EU: 'https://api.eu.upwind.io',
      ME: 'https://api.me.upwind.io',
    });
  });

  it('offers only the three regional Upwind token URLs, each with the API address as audience', () => {
    const [auth] = Upwind.auth?.types ?? [];
    const { id, schema } = getSchemaForAuthType(auth);
    const secrets = { authType: id, clientId: 'id-1', clientSecret: 'secret-1' };
    expect(id).toBe('oauth_client_credentials');
    expect(schema.parse(secrets)).toMatchObject({
      tokenUrl: 'https://auth.upwind.io/oauth/token?audience=https://api.upwind.io',
    });
    for (const tokenUrl of [
      'https://auth.upwind.io/oauth/token?audience=https://api.eu.upwind.io',
      'https://auth.upwind.io/oauth/token?audience=https://api.me.upwind.io',
    ]) {
      expect(schema.safeParse({ ...secrets, tokenUrl }).success).toBe(true);
    }
    for (const tokenUrl of [
      'https://auth.upwind.io/oauth/token',
      'https://evil.example.com/oauth/token?audience=https://api.upwind.io',
    ]) {
      expect(schema.safeParse({ ...secrets, tokenUrl }).success).toBe(false);
    }
  });
});

describe('Upwind connector configuration', () => {
  const schema = Upwind.schema;
  const parse = (config: Record<string, unknown>) => schema?.safeParse(config);

  it('defaults the region to US', () => {
    const result = parse({ organizationId: 'org-1' });
    expect(result?.success).toBe(true);
    expect(result?.data).toEqual({ region: 'US', organizationId: 'org-1' });
  });

  it.each(['US', 'EU', 'ME'])('accepts the region %s', (region) => {
    expect(parse({ region, organizationId: 'org-1' })?.success).toBe(true);
  });

  it.each(['AU', 'us', '', 'https://api.upwind.io', 'http://localhost:18080'])(
    'rejects the region %j',
    (region) => {
      expect(parse({ region, organizationId: 'org-1' })?.success).toBe(false);
    }
  );

  it('has no URL field: an apiUrl in the config is not kept', () => {
    const result = parse({ apiUrl: 'https://evil.example.com', organizationId: 'org-1' });
    expect(result?.data).toEqual({ region: 'US', organizationId: 'org-1' });
  });

  it.each(['', '   ', 'a/b', '..', 'o'.repeat(129)])('rejects the organization ID %j', (id) => {
    expect(parse({ organizationId: id })?.success).toBe(false);
  });

  it('trims the organization ID and accepts 128 characters', () => {
    const result = parse({ organizationId: ` ${'o'.repeat(128)} ` });
    expect(result?.success).toBe(true);
    expect(result?.data?.organizationId).toBe('o'.repeat(128));
  });
});

describe('Upwind connection test', () => {
  const test = (context = ctx) => Upwind.test?.handler(context);

  it('lists one story and reports connected', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await expect(test()).resolves.toEqual({ message: 'Connected to Upwind' });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${V2}/threats/stories`,
      params: { limit: 1 },
    });
  });

  it('fails on a body with a list of errors', async () => {
    request.mockResolvedValueOnce(ok({ items: [], errors: [{ message: 'tenant suspended' }] }));
    await expect(test()).rejects.toThrow(
      'Upwind test returned errors: [{"message":"tenant suspended"}]'
    );
  });

  it.each([
    ['an HTML login page', '<html><body>Sign in</body></html>'],
    ['a body without items', { data: [] }],
    ['an empty body', ''],
  ])('fails on %s with status 200', async (_what, body) => {
    request.mockResolvedValueOnce(ok(body));
    await expect(test()).rejects.toThrow('answered with an unexpected body (not a stories list)');
  });

  it('throws the platform error on 401', async () => {
    const failure = httpError(401, { error: 'invalid_token' });
    request.mockRejectedValueOnce(failure);
    await expect(test()).rejects.toBe(failure);
  });
});
