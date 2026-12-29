/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CiscoFtd } from './cisco_ftd';
import { API, makeCtx } from './test_helpers';

describe('Cisco FTD connector spec', () => {
  it('exposes the designed actions, with agents limited to reads and additive changes', () => {
    const actions = CiscoFtd.actions ?? {};
    expect(
      Object.entries(actions)
        .filter(([, action]) => action.isTool)
        .map(([name]) => name)
        .sort()
    ).toEqual([
      'createNetworkGroup',
      'createNetworkObject',
      'getDeploymentStatus',
      'listAccessPolicies',
      'listAccessRules',
      'listInterfaces',
      'listNetworkGroups',
      'listNetworkObjects',
    ]);
    expect(Object.keys(actions)).toHaveLength(15);
    expect(CiscoFtd.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
  });

  it('marks actions that change existing objects or the active configuration as destroy', () => {
    const actions = CiscoFtd.actions ?? {};
    expect(
      Object.entries(actions)
        .filter(([, action]) => action.scope === 'destroy')
        .map(([name]) => name)
        .sort()
    ).toEqual([
      'addToNetworkGroup',
      'deleteAccessRule',
      'deleteNetworkGroup',
      'deleteNetworkObject',
      'deploy',
      'removeFromNetworkGroup',
    ]);
  });

  it('accepts only an https device address', () => {
    const schema = CiscoFtd.schema;
    expect(schema?.safeParse({ url: 'https://10.0.0.1' }).success).toBe(true);
    expect(schema?.safeParse({ url: 'http://10.0.0.1' }).success).toBe(false);
  });

  it('test signs in and reads one access policy', async () => {
    const { ctx, calls } = makeCtx(() => ({ items: [], paging: {} }));
    await expect(CiscoFtd.test?.handler(ctx)).resolves.toEqual({ connected: true });
    expect(calls[0]).toMatchObject({ url: `${API}/policy/accesspolicies`, params: { limit: 1 } });
  });

  it('test fails when the answer is not an access policy list', async () => {
    const { ctx } = makeCtx(() => '<html>login</html>');
    await expect(CiscoFtd.test?.handler(ctx)).rejects.toThrow(
      'The device answered without an access policy list'
    );
  });
});
