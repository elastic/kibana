/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { ruleActions } from './rule_actions';
import {
  API,
  GROUP_ID,
  OBJECT_ID,
  POLICY_ID,
  RULE_ID,
  httpError,
  makeCtx,
  run,
} from './test_helpers';

// The client hashes its token cache key with Web Crypto, which the jsdom test environment lacks.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const RULES = `${API}/policy/accesspolicies/${POLICY_ID}/accessrules`;

describe('Cisco FTD rule actions', () => {
  it('createAccessRule sends the rule body and the position', async () => {
    const { ctx, calls } = makeCtx((request) => ({ id: RULE_ID, ...(request.data as object) }));
    const result = await run(ruleActions, 'createAccessRule', ctx, {
      parentId: POLICY_ID,
      name: 'cisco-ftd-permit',
      ruleAction: 'PERMIT',
      sourceNetworks: [{ id: OBJECT_ID, type: 'networkobject' }],
      destinationNetworks: [{ id: GROUP_ID, type: 'networkobjectgroup', name: 'web' }],
      eventLogAction: 'LOG_BOTH',
      at: 0,
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: RULES,
      params: { at: 0 },
      data: {
        name: 'cisco-ftd-permit',
        ruleAction: 'PERMIT',
        sourceNetworks: [{ id: OBJECT_ID, type: 'networkobject' }],
        destinationNetworks: [{ id: GROUP_ID, type: 'networkobjectgroup', name: 'web' }],
        eventLogAction: 'LOG_BOTH',
        type: 'accessrule',
      },
    });
    expect(result).toMatchObject({ id: RULE_ID, deployRequired: true });
  });

  it('createAccessRule leaves out the optional fields that were not given', async () => {
    const { ctx, calls } = makeCtx(() => ({ id: RULE_ID }));
    await run(ruleActions, 'createAccessRule', ctx, {
      parentId: POLICY_ID,
      name: 'r',
      ruleAction: 'DENY',
      sourceNetworks: [{ id: OBJECT_ID, type: 'networkobject' }],
    });
    expect(calls[0].params).toEqual({ at: undefined });
    expect(Object.keys(calls[0].data as object).sort()).toEqual([
      'name',
      'ruleAction',
      'sourceNetworks',
      'type',
    ]);
  });

  it.each([
    { parentId: POLICY_ID, name: 'r', ruleAction: 'DENY' },
    { parentId: POLICY_ID, name: 'r', ruleAction: 'DENY', sourceNetworks: [] },
    {
      parentId: POLICY_ID,
      name: 'r',
      ruleAction: 'ALLOW',
      sourceNetworks: [{ id: OBJECT_ID, type: 'networkobject' }],
    },
    {
      parentId: POLICY_ID,
      name: 'r',
      ruleAction: 'DENY',
      sourceNetworks: Array(51).fill({ id: OBJECT_ID, type: 'networkobject' }),
    },
    {
      parentId: POLICY_ID,
      name: 'r',
      ruleAction: 'DENY',
      at: 100001,
      sourceNetworks: [{ id: OBJECT_ID, type: 'networkobject' }],
    },
  ])('createAccessRule rejects %j', (input) => {
    expect(ruleActions.createAccessRule.input.safeParse(input).success).toBe(false);
  });

  it('deleteAccessRule deletes by policy and rule id', async () => {
    const { ctx, calls } = makeCtx(() => '');
    await expect(
      run(ruleActions, 'deleteAccessRule', ctx, { parentId: POLICY_ID, ruleId: RULE_ID })
    ).resolves.toEqual({ deleted: true, id: RULE_ID, deployRequired: true });
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: `${RULES}/${RULE_ID}` });
  });

  it('deleteAccessRule fails on an unknown id', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(404);
    });
    await expect(
      run(ruleActions, 'deleteAccessRule', ctx, { parentId: POLICY_ID, ruleId: RULE_ID })
    ).rejects.toMatchObject({ response: { status: 404 } });
  });

  it('deploy sends one POST with an empty JSON body and returns the job', async () => {
    const job = { id: RULE_ID, state: 'QUEUED' };
    const { ctx, calls } = makeCtx(() => job);
    await expect(run(ruleActions, 'deploy', ctx, {})).resolves.toEqual(job);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${API}/operational/deploy`,
        data: {},
      }),
    ]);
  });

  it('deploy surfaces the refusal while a deployment runs, without a retry', async () => {
    const { ctx, calls } = makeCtx(() => {
      throw httpError(400, { error: { messages: [{ description: 'Deployment in progress' }] } });
    });
    await expect(run(ruleActions, 'deploy', ctx, {})).rejects.toMatchObject({
      message: 'Request failed with status code 400: Deployment in progress',
      response: { status: 400 },
    });
    expect(calls).toHaveLength(1);
  });
});
