/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CiscoFmc } from './cisco_fmc';
import { ORIGIN, ctx, mockClient, ok, sent } from './test_helpers';

const READ_ACTIONS = [
  'getAccessRules',
  'getDeploymentStatus',
  'getNetworkGroup',
  'getNetworkObject',
  'getPendingChanges',
  'listAccessPolicies',
  'listDeployableDevices',
  'listDevices',
  'listSecurityZones',
];
const WRITE_ACTIONS = [
  'addToNetworkGroup',
  'createAccessRule',
  'createNetworkObject',
  'deployToDevices',
  'removeFromNetworkGroup',
];

describe('CiscoFmc spec', () => {
  it('declares the connector for Agent Builder and Workflows', () => {
    expect(CiscoFmc.metadata.id).toBe('.cisco_fmc');
    expect(CiscoFmc.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    expect(
      CiscoFmc.auth?.types.map((type) => (typeof type === 'string' ? type : type.type))
    ).toEqual(['basic_login_header_token']);
  });

  it('signs in at generatetoken and sends the X-auth-access-token header', () => {
    const [authType] = CiscoFmc.auth?.types ?? [];
    expect(typeof authType === 'string' ? undefined : authType.defaults).toEqual({
      loginPath: '/api/fmc_platform/v1/auth/generatetoken',
      tokenHeader: 'X-auth-access-token',
    });
  });

  it('offers only the read actions to agents', () => {
    const actions = Object.entries(CiscoFmc.actions);
    expect(actions.map(([name]) => name).sort()).toEqual(
      [...READ_ACTIONS, ...WRITE_ACTIONS].sort()
    );
    for (const [name, action] of actions) {
      expect({ name, isTool: action.isTool }).toEqual({
        name,
        isTool: READ_ACTIONS.includes(name),
      });
    }
    expect(CiscoFmc.actions.deployToDevices.scope).toBe('destroy');
    expect(CiscoFmc.actions.addToNetworkGroup.scope).toBe('destroy');
    expect(CiscoFmc.actions.removeFromNetworkGroup.scope).toBe('destroy');
  });

  it('accepts an https FMC URL only', () => {
    const schema = CiscoFmc.schema;
    expect(schema?.safeParse({ url: 'https://fmc.example.com' }).success).toBe(true);
    expect(schema?.safeParse({ url: 'http://fmc.example.com' }).success).toBe(false);
  });
});

describe('CiscoFmc connection test', () => {
  it('signs in and reports the FMC server version', async () => {
    mockClient.request.mockResolvedValue(ok({ items: [{ serverVersion: '7.4.2 (build 172)' }] }));
    await expect(CiscoFmc.test?.handler(ctx)).resolves.toEqual({
      message: 'Connected to Cisco FMC 7.4.2 (build 172)',
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${ORIGIN}/api/fmc_platform/v1/info/serverversion`,
    });
  });

  it('fails when the answer has no server version, for example an HTML page', async () => {
    mockClient.request.mockResolvedValue(ok('<html>login</html>'));
    await expect(CiscoFmc.test?.handler(ctx)).rejects.toThrow(
      'Cisco FMC answered without a server version; check the FMC URL.'
    );
  });
});
