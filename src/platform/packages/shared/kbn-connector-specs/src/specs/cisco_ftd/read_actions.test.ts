/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { readActions } from './read_actions';
import { API, POLICY_ID, httpError, makeCtx, run } from './test_helpers';

// The client hashes its token cache key with Web Crypto, which the jsdom test environment lacks.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const page = { items: [{ id: POLICY_ID, name: 'NGFW-Access-Policy' }], paging: { limit: 10 } };

describe('Cisco FTD read actions', () => {
  it.each([
    ['listAccessPolicies', {}, '/policy/accesspolicies'],
    ['listNetworkObjects', { filter: 'name:block-198.51.100.7' }, '/object/networks'],
    ['listNetworkGroups', { offset: 10, limit: 1000 }, '/object/networkgroups'],
  ])(
    '%s sends one GET with the paging inputs and returns the page as received',
    async (name, input, path) => {
      const { ctx, calls } = makeCtx(() => page);
      await expect(run(readActions, name, ctx, input)).resolves.toEqual(page);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        method: 'GET',
        url: `${API}${path}`,
        params: { offset: undefined, limit: undefined, filter: undefined, ...input },
      });
    }
  );

  it('listAccessRules reads one policy and sends includeHitCounts', async () => {
    const { ctx, calls } = makeCtx(() => page);
    await run(readActions, 'listAccessRules', ctx, {
      parentId: POLICY_ID,
      limit: 2,
      includeHitCounts: true,
    });
    expect(calls[0]).toMatchObject({
      url: `${API}/policy/accesspolicies/${POLICY_ID}/accessrules`,
      params: { limit: 2, includeHitCounts: true },
    });
  });

  it('listAccessRules surfaces an unknown policy id as the device error', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(404);
    });
    await expect(
      run(readActions, 'listAccessRules', ctx, { parentId: POLICY_ID })
    ).rejects.toMatchObject({ response: { status: 404 } });
  });

  it.each([
    [{}, '/devices/default/interfaces'],
    [{ type: 'bridgegroup' }, '/devices/default/bridgegroupinterfaces'],
    [
      { type: 'subinterface', parentInterfaceId: POLICY_ID },
      `/devices/default/interfaces/${POLICY_ID}/subinterfaces`,
    ],
  ])('listInterfaces %j reads %s', async (input, path) => {
    const { ctx, calls } = makeCtx(() => page);
    await run(readActions, 'listInterfaces', ctx, input);
    expect(calls[0].url).toBe(`${API}${path}`);
  });

  it('listInterfaces requires parentInterfaceId with subinterface only', () => {
    const schema = readActions.listInterfaces.input;
    expect(schema.safeParse({ type: 'subinterface' }).success).toBe(false);
    expect(schema.safeParse({ type: 'physical', parentInterfaceId: POLICY_ID }).success).toBe(
      false
    );
  });

  it('getDeploymentStatus returns the job with its raw state', async () => {
    const job = { id: POLICY_ID, state: 'DEPLOYING' };
    const { ctx, calls } = makeCtx(() => job);
    await expect(
      run(readActions, 'getDeploymentStatus', ctx, { deploymentId: POLICY_ID })
    ).resolves.toEqual(job);
    expect(calls[0].url).toBe(`${API}/operational/deploy/${POLICY_ID}`);
  });

  it.each([
    ['listNetworkObjects', { limit: 1001 }],
    ['listNetworkObjects', { limit: 0 }],
    ['listNetworkObjects', { offset: 1000001 }],
    ['listNetworkObjects', { filter: 'x'.repeat(257) }],
    ['listAccessRules', { parentId: '../accesspolicies' }],
    ['listAccessRules', {}],
    ['getDeploymentStatus', { deploymentId: '  ' }],
    ['listAccessPolicies', { unknown: 1 }],
  ])('%s rejects %j', (name, input) => {
    expect(readActions[name].input.safeParse(input).success).toBe(false);
  });

  it('accepts the largest limit and offset', () => {
    expect(
      readActions.listNetworkObjects.input.safeParse({ limit: 1000, offset: 1000000 }).success
    ).toBe(true);
  });
});
