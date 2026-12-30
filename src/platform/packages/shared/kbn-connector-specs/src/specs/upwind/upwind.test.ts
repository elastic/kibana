/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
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

  it('asks for one of the four regional API URLs as the audience, without a default', () => {
    const [auth] = Upwind.auth?.types ?? [];
    const { id, schema } = getSchemaForAuthType(auth);
    const secrets = { authType: id, clientId: 'id-1', clientSecret: 'secret-1' };
    expect(id).toBe('oauth_client_credentials');
    for (const audience of [
      'https://api.upwind.io',
      'https://api.eu.upwind.io',
      'https://api.me.upwind.io',
      'https://api.au.upwind.io',
    ]) {
      expect(schema.parse({ ...secrets, audience })).toMatchObject({
        audience,
        tokenUrl: 'https://auth.upwind.io/oauth/token',
      });
    }
    expect(schema.safeParse(secrets).success).toBe(false);
    expect(schema.safeParse({ ...secrets, audience: 'https://evil.example.com' }).success).toBe(
      false
    );
    expect(schema.shape.audience.meta()).toMatchObject({ widget: 'select', hidden: false });
  });

  it('fixes and hides the token URL, so the client secret only goes to auth.upwind.io', () => {
    const [auth] = Upwind.auth?.types ?? [];
    const { id, schema } = getSchemaForAuthType(auth);
    const secrets = {
      authType: id,
      clientId: 'id-1',
      clientSecret: 'secret-1',
      audience: 'https://api.upwind.io',
      tokenUrl: 'https://evil.example.com/oauth/token',
    };
    expect(schema.safeParse(secrets).success).toBe(false);
    expect(schema.shape.tokenUrl.meta()).toMatchObject({ hidden: true });
  });
});

describe('Upwind connector configuration', () => {
  const schema = Upwind.schema;
  const parse = (config: Record<string, unknown>) => schema?.safeParse(config);

  it('keeps only the organization ID: a region or a URL in the config is dropped', () => {
    const result = parse({
      region: 'EU',
      apiUrl: 'https://evil.example.com',
      organizationId: 'org-1',
    });
    expect(result?.data).toEqual({ organizationId: 'org-1' });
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

describe('Upwind model-facing text', () => {
  it('names the sort fields of the policy search', () => {
    const { sort } = z.toJSONSchema(Upwind.actions.listPolicies.input, { io: 'input' })
      .properties as Record<string, { description?: string }>;
    expect(sort.description).toBe(
      'Sort expression: field, field:asc or field:desc, several separated by commas. Fields: name, severity, create_time, update_time (default create_time:asc)'
    );
  });
});

describe('Upwind connection test', () => {
  const test = (context = ctx) => Upwind.test?.handler(context);

  it('lists one policy and reports connected', async () => {
    request.mockResolvedValueOnce(ok({ items: [], metadata: {} }));
    await expect(test()).resolves.toEqual({ message: 'Connected to Upwind' });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${V2}/threats/policies/search`,
      params: { limit: 1 },
      data: { conditions: [] },
    });
  });

  it('throws the platform error on 401', async () => {
    const failure = httpError(401, { error: 'invalid_token' });
    request.mockRejectedValueOnce(failure);
    await expect(test()).rejects.toBe(failure);
  });
});
