/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { DomainToolsConnector } from './domaintools';
import { ctx, httpError, mockClient, ok } from './test_helpers';

const testConnection = (context: ActionContext = ctx) => {
  const { test } = DomainToolsConnector;
  if (!test) throw new Error('DomainTools has no connection test');
  return test.handler(context);
};

describe('DomainTools connector', () => {
  it('ships to Agent Builder and Workflows with the API key header', () => {
    expect(DomainToolsConnector.metadata).toMatchObject({
      id: '.domaintools',
      displayName: 'DomainTools',
      minimumLicense: 'enterprise',
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
    expect(DomainToolsConnector.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header', defaults: { headerField: 'X-Api-Key' } }),
    ]);
    expect(Object.keys(DomainToolsConnector.actions).sort()).toEqual([
      'enrichDomain',
      'getAccountInformation',
      'getDomainReputation',
      'getHostingHistory',
      'getReverseWhois',
      'irisDetectBlocklistDomains',
      'irisDetectEscalateDomains',
      'irisDetectGetBlocklistDomains',
      'irisDetectGetNewDomains',
      'irisDetectIgnoreDomains',
      'irisDetectListMonitors',
      'irisInvestigate',
      'irisPivot',
      'lookupWhois',
      'lookupWhoisHistory',
      'reverseIp',
    ]);
  });

  it('offers the connection test', () => {
    expect(DomainToolsConnector.test?.enabled).toBe(true);
  });

  it('connects when the account information can be read', async () => {
    mockClient.get.mockResolvedValue(ok({ response: { account: { active: true } } }));

    await expect(testConnection()).resolves.toEqual({ message: 'Connected to DomainTools' });
    expect(mockClient.get).toHaveBeenCalledWith('https://api.domaintools.com/v1/account/');
  });

  it('fails the connection test on a rejected key', async () => {
    mockClient.get.mockRejectedValue(httpError(401));

    await expect(testConnection()).rejects.toMatchObject({ response: { status: 401 } });
  });
});
