/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { OAuth } from '../../auth_types/oauth';
import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { CiscoSecureAccess } from './cisco_secure_access';
import { ctx, httpError, mockClient } from './test_helpers';

const authType = CiscoSecureAccess.auth?.types[0];
const tokenUrl = () => {
  if (!authType || typeof authType === 'string' || !authType.overrides?.fields?.tokenUrl) {
    throw new Error('the token URL override is missing');
  }
  return authType.overrides.fields.tokenUrl;
};

describe('Cisco Secure Access connector', () => {
  it('has the connector metadata', () => {
    expect(CiscoSecureAccess.metadata).toMatchObject({
      id: '.cisco_secure_access',
      displayName: 'Cisco Secure Access',
      minimumLicense: 'enterprise',
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  it('uses OAuth client credentials with HTTP Basic at the token endpoint', () => {
    expect(authType).toMatchObject({
      type: 'oauth_client_credentials',
      defaults: { tokenEndpointAuthMethod: 'client_secret_basic', tokenType: 'Bearer' },
    });
  });

  it('hides the OAuth scope field, because the scopes are set on the API key', () => {
    expect(authType).toMatchObject({ overrides: { meta: { scope: { hidden: true } } } });
  });

  it('requests the global token with HTTP Basic and sends a Bearer token to the global API', async () => {
    // Stored secrets carry no tokenType; the spec default must fill it in, because the
    // token response says "bearer" and the API refuses that scheme with 403.
    const secrets = generateSecretsSchemaFromSpec(CiscoSecureAccess.auth).parse({
      authType: 'oauth_client_credentials',
      tokenUrl: 'https://api.sse.cisco.com/auth/v2/token',
      clientId: 'api-key',
      clientSecret: 'key-secret',
    }) as Parameters<typeof OAuth.configure>[2];
    const getToken = jest.fn().mockResolvedValue('Bearer access-token');
    const client = { get: jest.fn(), defaults: { headers: { common: {} } } };
    client.get.mockResolvedValue({ data: { data: [], meta: { total: 0 } } });
    await OAuth.configure(
      { getCustomHostSettings: () => undefined, getToken, logger: ctx.log, sslSettings: {} },
      client as unknown as Parameters<typeof OAuth.configure>[1],
      secrets
    );
    expect(getToken).toHaveBeenCalledWith({
      authType: 'oauth',
      tokenUrl: 'https://api.sse.cisco.com/auth/v2/token',
      clientId: 'api-key',
      clientSecret: 'key-secret',
      scope: undefined,
      tokenEndpointAuthMethod: 'client_secret_basic',
      tokenType: 'Bearer',
    });
    expect(client.defaults.headers.common).toEqual({ Authorization: 'Bearer access-token' });

    const globalCtx = { ...ctx, client, config: { region: 'global' } } as unknown as ActionContext;
    await CiscoSecureAccess.test?.handler(globalCtx);
    expect(client.get).toHaveBeenCalledWith(
      'https://api.sse.cisco.com/policies/v2/destinationlists',
      { params: { page: 1, limit: 1 } }
    );
  });

  it('accepts only the token URLs of the Secure Access regions', () => {
    const schema = tokenUrl();
    expect(schema.safeParse('https://api.sse.cisco.com/auth/v2/token').success).toBe(true);
    expect(schema.safeParse('https://api.au.sse.cisco.com/auth/v2/token').success).toBe(true);
    for (const url of [
      'http://api.sse.cisco.com/auth/v2/token',
      'https://api.sse.cisco.com.example.com/auth/v2/token',
      'https://api.sse.cisco.com/auth/v2/token?x=1',
      'https://localhost/auth/v2/token',
    ]) {
      const result = schema.safeParse(url);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toContain('The token URL must be one of');
    }
  });

  it('caps the token URL at 2048 characters', () => {
    const base = 'https://api.sse.cisco.com/auth/v2/token?x=';
    const issues = (length: number) =>
      tokenUrl().safeParse(base + 'a'.repeat(length - base.length)).error?.issues;
    expect(issues(2048)).not.toContainEqual(expect.objectContaining({ code: 'too_big' }));
    expect(issues(2049)).toContainEqual(
      expect.objectContaining({ code: 'too_big', maximum: 2048 })
    );
  });

  it('defaults the region to global and refuses other regions', () => {
    expect(CiscoSecureAccess.schema?.parse({})).toEqual({
      region: 'global',
      reportingRegion: 'us',
    });
    expect(CiscoSecureAccess.schema?.safeParse({ region: 'eu' }).success).toBe(false);
  });

  it('gives a saved connector without a reporting data region the us default and refuses other values', () => {
    expect(CiscoSecureAccess.schema?.parse({ region: 'australia' })).toEqual({
      region: 'australia',
      reportingRegion: 'us',
    });
    expect(CiscoSecureAccess.schema?.parse({ reportingRegion: 'eu' })).toEqual({
      region: 'global',
      reportingRegion: 'eu',
    });
    expect(
      CiscoSecureAccess.schema?.safeParse({ reportingRegion: 'au' }).error?.issues[0].path
    ).toEqual(['reportingRegion']);
  });

  it('builds the API host from the region', async () => {
    mockClient.get.mockResolvedValue({ data: { data: [], meta: { total: 0 } } });
    const globalCtx = { ...ctx, config: { region: 'global' } } as ActionContext;
    await CiscoSecureAccess.test?.handler(globalCtx);
    await CiscoSecureAccess.test?.handler(ctx);
    await CiscoSecureAccess.test?.handler({ ...ctx, config: {} } as ActionContext);
    expect(mockClient.get.mock.calls.map(([url]) => url)).toEqual([
      'https://api.sse.cisco.com/policies/v2/destinationlists',
      'https://api.au.sse.cisco.com/policies/v2/destinationlists',
      'https://api.sse.cisco.com/policies/v2/destinationlists',
    ]);
  });

  it('test reads one destination list and reports the count', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { data: [{ id: 1 }], meta: { total: 7 } } });
    const result = await CiscoSecureAccess.test?.handler(ctx);
    expect(mockClient.get).toHaveBeenCalledWith(
      'https://api.au.sse.cisco.com/policies/v2/destinationlists',
      { params: { page: 1, limit: 1 } }
    );
    expect(result).toEqual({
      message: 'Connected to Cisco Secure Access (australia region, 7 destination lists)',
    });
  });

  it('test fails on an answer that is not a destination list page', async () => {
    mockClient.get.mockResolvedValueOnce({ data: '<html>login</html>' });
    await expect(CiscoSecureAccess.test?.handler(ctx)).rejects.toThrow(
      'Cisco Secure Access answered without a destination list page; check the region'
    );
  });

  it('test fails with the vendor status when the key lacks the scope', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403));
    await expect(CiscoSecureAccess.test?.handler(ctx)).rejects.toThrow('status code 403');
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it('exposes only the read actions to agents', () => {
    const exposure = Object.fromEntries(
      Object.entries(CiscoSecureAccess.actions).map(([name, action]) => [
        name,
        `${action.isTool}/${action.scope}`,
      ])
    );
    expect(exposure).toEqual({
      listDestinationLists: 'true/read',
      listDestinations: 'true/read',
      addDestination: 'false/write',
      removeDestination: 'false/destroy',
      createDestinationList: 'false/write',
      deleteDestinationList: 'false/destroy',
      listAccessPolicies: 'true/read',
      disconnectVpnUser: 'false/destroy',
      listVpnSessions: 'true/read',
      revokeDeviceTrust: 'false/destroy',
      listDeviceCertificates: 'true/read',
      listActivity: 'true/read',
      listTopThreats: 'true/read',
      listTopDestinations: 'true/read',
      listTopIdentities: 'true/read',
      listTopCategories: 'true/read',
      getSummary: 'true/read',
      listUsers: 'true/read',
      getDomainIntel: 'true/read',
      getIpIntel: 'true/read',
      getUrlIntel: 'true/read',
    });
  });
});
