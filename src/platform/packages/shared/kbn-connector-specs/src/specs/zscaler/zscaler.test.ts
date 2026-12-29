/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, AuthTypeDef } from '../../connector_spec';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { Zscaler } from './zscaler';
import { ctx, mockClient } from './test_helpers';

const authDef = Zscaler.auth?.types[0] as AuthTypeDef;
const authSchema = getSchemaForAuthType(authDef).schema;
const secret = (tokenUrl: string) => ({
  authType: 'oauth_client_credentials',
  tokenUrl,
  clientId: 'client-id',
  clientSecret: 'client-secret',
});

describe('Zscaler Internet Access connector', () => {
  it('ships to Agent Builder and Workflows as a technical preview', () => {
    expect(Zscaler.metadata).toMatchObject({
      id: '.zscaler',
      supportedFeatureIds: ['agentBuilder', 'workflows'],
      isTechnicalPreview: true,
      minimumLicense: 'enterprise',
    });
  });

  it('offers only the read actions to agents', () => {
    const tools = Object.entries(Zscaler.actions)
      .filter(([, action]) => action.isTool)
      .map(([name]) => name)
      .sort();
    expect(tools).toEqual([
      'getActivationStatus',
      'getSandboxReport',
      'getUrlCategory',
      'listUrlCategories',
      'lookupUrlClassification',
    ]);
  });

  it('sends the Zscaler audience and client_secret_post by default', () => {
    const parsed = authSchema.parse(secret('https://acme.zslogin.net/oauth2/v1/token'));
    expect(parsed).toMatchObject({
      audience: 'https://api.zscaler.com',
      tokenEndpointAuthMethod: 'client_secret_post',
    });
  });

  it.each([
    'https://acme.zslogin.net/oauth2/v1/token',
    'https://acme-corp-2.zsloginbeta.net/oauth2/v1/token',
  ])('accepts the token URL %s', (tokenUrl) => {
    expect(authSchema.safeParse(secret(tokenUrl)).success).toBe(true);
  });

  it.each([
    'http://acme.zslogin.net/oauth2/v1/token',
    'https://zslogin.net/oauth2/v1/token',
    'https://a.b.zslogin.net/oauth2/v1/token',
    'https://acme.zslogin.net.evil.example/oauth2/v1/token',
    'https://acme.zslogin.net:8443/oauth2/v1/token',
    'https://acme.zslogin.net/oauth2/v1/token?x=1',
    'https://acme.zslogin.net/oauth2/v1/token#x',
    'https://user:pw@acme.zslogin.net/oauth2/v1/token',
    'https://acme.zslogin.net/oauth2/v1/token/',
    'https://-acme.zslogin.net/oauth2/v1/token',
    'https://acme.zscaler.net/oauth2/v1/token',
    'https://api.zscaler.com/oauth2/v1/token',
  ])('rejects the token URL %s', (tokenUrl) => {
    expect(authSchema.safeParse(secret(tokenUrl)).success).toBe(false);
  });

  it('defaults to the production cloud and builds the Beta host from the select', async () => {
    expect(Zscaler.schema?.parse({})).toEqual({ region: 'production' });
    expect(Zscaler.schema?.safeParse({ region: 'eu' }).success).toBe(false);
    mockClient.get.mockResolvedValueOnce({ data: { status: 'ACTIVE' } });
    const betaCtx = { ...ctx, config: { region: 'beta' } } as unknown as ActionContext;
    await Zscaler.actions.getActivationStatus.handler(betaCtx, {});
    expect(mockClient.get).toHaveBeenCalledWith('https://api.beta.zsapi.net/zia/api/v1/status');
  });

  describe('test', () => {
    it('reports the activation status', async () => {
      mockClient.get.mockResolvedValueOnce({ data: { status: 'ACTIVE' } });
      await expect(Zscaler.test?.handler(ctx)).resolves.toEqual({
        message: 'Connected to Zscaler Internet Access (activation status ACTIVE)',
      });
      expect(mockClient.get).toHaveBeenCalledWith('https://api.zsapi.net/zia/api/v1/status');
    });

    it('fails on an answer without a status, such as a login page', async () => {
      mockClient.get.mockResolvedValueOnce({ data: '<html>login</html>' });
      await expect(Zscaler.test?.handler(ctx)).rejects.toThrow('without an activation status');
    });
  });
});
