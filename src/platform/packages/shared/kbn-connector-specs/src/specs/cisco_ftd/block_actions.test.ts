/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { blockActions } from './block_actions';
import type { Recorded } from './test_helpers';
import { API, OBJECT_ID, POLICY_ID, RULE_ID, httpError, makeCtx, run } from './test_helpers';

// The client hashes its token cache key with Web Crypto, which the jsdom test environment lacks.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const IP = '198.51.100.7';
const NAME = `block-${IP}`;
const RULES = `${API}/policy/accesspolicies/${POLICY_ID}/accessrules`;

interface Device {
  objects?: Array<Record<string, unknown>>;
  rules?: Array<Record<string, unknown>>;
  fail?: (request: Recorded) => unknown;
}

/** A device with the given objects and rules; creates answer with an id. */
const device =
  ({ objects = [], rules = [], fail }: Device) =>
  (request: Recorded) => {
    const failure = fail?.(request);
    if (failure) throw failure;
    if (request.method === 'GET' && request.url === `${API}/policy/accesspolicies`) {
      return { items: [{ id: POLICY_ID }] };
    }
    if (request.method === 'GET' && request.url === `${API}/object/networks`)
      return { items: objects };
    if (request.method === 'GET' && request.url === RULES) return { items: rules };
    if (request.method === 'POST' && request.url === `${API}/object/networks`) {
      return { id: OBJECT_ID, ...(request.data as object) };
    }
    if (request.method === 'POST' && request.url === RULES) {
      return { id: RULE_ID, ...(request.data as object) };
    }
    return {};
  };

const denyRule = (side: 'sourceNetworks' | 'destinationNetworks' = 'sourceNetworks') => ({
  id: RULE_ID,
  name: NAME,
  ruleAction: 'DENY',
  sourceNetworks: [],
  destinationNetworks: [],
  [side]: [{ id: OBJECT_ID, type: 'networkobject', name: NAME }],
});

const writes = (calls: Recorded[]) => calls.filter((call) => call.method !== 'GET');

/** Like the device: an unknown policy gives 404 on the unfiltered rule list, an empty page with a filter. */
const unknownPolicy = (request: Recorded) =>
  request.method === 'GET' && request.url === RULES && !request.params?.filter
    ? httpError(404)
    : undefined;

describe('Cisco FTD blockIp', () => {
  it('creates a HOST object and a DENY rule at the top of the first policy', async () => {
    const { ctx, calls } = makeCtx(device({}));
    const result = await run(blockActions, 'blockIp', ctx, { ip: IP });

    expect(calls[1]).toMatchObject({ params: { filter: `name:${NAME}`, limit: 100 } });
    expect(writes(calls)).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${API}/object/networks`,
        data: { name: NAME, subType: 'HOST', value: IP, type: 'networkobject' },
      }),
      expect.objectContaining({
        method: 'POST',
        url: RULES,
        params: { at: 0 },
        data: {
          name: NAME,
          ruleAction: 'DENY',
          sourceNetworks: [{ id: OBJECT_ID, type: 'networkobject', name: NAME }],
          type: 'accessrule',
        },
      }),
    ]);
    expect(result).toEqual({
      parentId: POLICY_ID,
      objectId: OBJECT_ID,
      objectName: NAME,
      objectCreated: true,
      ruleId: RULE_ID,
      ruleName: NAME,
      ruleCreated: true,
      alreadyBlocked: false,
      deployRequired: true,
    });
  });

  it('puts the object in destinationNetworks for direction destination and uses the given policy', async () => {
    const { ctx, calls } = makeCtx(device({}));
    await run(blockActions, 'blockIp', ctx, {
      ip: '2001:db8::7',
      direction: 'destination',
      parentId: POLICY_ID,
      ruleName: 'cisco-ftd-test',
    });
    expect(calls.some((call) => call.url === `${API}/policy/accesspolicies`)).toBe(false);
    expect(calls[0]).toMatchObject({ method: 'GET', url: RULES, params: { limit: 1 } });
    expect(writes(calls)[1].data).toMatchObject({
      name: 'cisco-ftd-test',
      destinationNetworks: [{ id: OBJECT_ID, type: 'networkobject', name: 'cisco-ftd-test' }],
    });
  });

  it('names an IPv6 block with "-" for ":" and looks the rule up by that exact name', async () => {
    const { ctx, calls } = makeCtx(device({}));
    const result = await run(blockActions, 'blockIp', ctx, { ip: '2001:db8::7' });
    const ruleLookup = calls.find((call) => call.method === 'GET' && call.url === RULES);
    expect(ruleLookup?.params).toEqual({ filter: 'name:block-2001-db8--7', limit: 100 });
    expect(writes(calls)[0].data).toEqual({
      name: 'block-2001-db8--7',
      subType: 'HOST',
      value: '2001:db8::7',
      type: 'networkobject',
    });
    expect(result).toMatchObject({
      objectName: 'block-2001-db8--7',
      ruleName: 'block-2001-db8--7',
    });
  });

  it('changes nothing and reports alreadyBlocked when the object and the DENY rule exist', async () => {
    const { ctx, calls } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }],
        rules: [denyRule()],
      })
    );
    const result = await run(blockActions, 'blockIp', ctx, { ip: IP });
    expect(writes(calls)).toEqual([]);
    expect(result).toMatchObject({ alreadyBlocked: true, deployRequired: false, ruleId: RULE_ID });
  });

  it('refuses a DENY rule of that name that blocks the address in the other direction', async () => {
    const { ctx, calls } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }],
        rules: [denyRule('sourceNetworks')],
      })
    );
    await expect(
      run(blockActions, 'blockIp', ctx, { ip: IP, direction: 'destination' })
    ).rejects.toThrow(
      `blockIp: the DENY rule named ${NAME} does not block ${IP} as destination; choose another ruleName. Nothing was changed.`
    );
    expect(writes(calls)).toEqual([]);
  });

  it('creates only the rule when the object is already there', async () => {
    const { ctx, calls } = makeCtx(
      device({ objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }] })
    );
    const result = await run(blockActions, 'blockIp', ctx, { ip: IP });
    expect(writes(calls).map((call) => call.url)).toEqual([RULES]);
    expect(result).toMatchObject({
      objectCreated: false,
      ruleCreated: true,
      alreadyBlocked: false,
    });
  });

  it('refuses a name that belongs to an object with another value', async () => {
    const { ctx, calls } = makeCtx(
      device({ objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: '203.0.113.9' }] })
    );
    await expect(run(blockActions, 'blockIp', ctx, { ip: IP })).rejects.toThrow(
      `blockIp: a network object named ${NAME} already exists with HOST 203.0.113.9`
    );
    expect(writes(calls)).toEqual([]);
  });

  it('refuses a name that belongs to a PERMIT rule', async () => {
    const { ctx, calls } = makeCtx(
      device({ rules: [{ id: RULE_ID, name: NAME, ruleAction: 'PERMIT' }] })
    );
    await expect(run(blockActions, 'blockIp', ctx, { ip: IP })).rejects.toThrow(
      `blockIp: an access rule named ${NAME} already exists with action PERMIT`
    );
    expect(writes(calls)).toEqual([]);
  });

  it('names the created object when the rule create fails, keeping the status', async () => {
    const { ctx } = makeCtx(
      device({
        fail: (request) =>
          request.method === 'POST' && request.url === RULES ? httpError(422) : undefined,
      })
    );
    const error = await run(blockActions, 'blockIp', ctx, { ip: IP }).catch((e) => e);
    expect(error.message).toContain(`network object ${NAME} (${OBJECT_ID}) is created`);
    expect(error.response.status).toBe(422);
  });

  it('fails before any change when the object lookup fails', async () => {
    const { ctx, calls } = makeCtx(
      device({
        fail: (request) =>
          request.method === 'GET' && request.url === `${API}/object/networks`
            ? httpError(500)
            : undefined,
      })
    );
    await expect(run(blockActions, 'blockIp', ctx, { ip: IP })).rejects.toMatchObject({
      response: { status: 500 },
    });
    expect(writes(calls)).toEqual([]);
  });

  it('fails before any change when the access policy id is unknown', async () => {
    const { ctx, calls } = makeCtx(device({ fail: unknownPolicy }));
    await expect(
      run(blockActions, 'blockIp', ctx, { ip: IP, parentId: POLICY_ID })
    ).rejects.toMatchObject({ response: { status: 404 } });
    expect(calls).toEqual([
      expect.objectContaining({ method: 'GET', url: RULES, params: { limit: 1 } }),
    ]);
  });

  it('fails when the device has no access policy', async () => {
    const { ctx } = makeCtx(() => ({ items: [] }));
    await expect(run(blockActions, 'blockIp', ctx, { ip: IP })).rejects.toThrow(
      'blockIp: the device returned no access policy; pass parentId.'
    );
  });

  it.each([
    { ip: '198.51.100.0/24' },
    { ip: 'not-an-ip' },
    { ip: IP, ruleName: 'a;b' },
    { ip: IP, ruleName: 'a:b' },
    {},
  ])('rejects %j', (input) => {
    expect(blockActions.blockIp.input.safeParse(input).success).toBe(false);
  });
});

describe('Cisco FTD unblockIp', () => {
  it('deletes the rule, then the object', async () => {
    const { ctx, calls } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }],
        rules: [denyRule()],
      })
    );
    const result = await run(blockActions, 'unblockIp', ctx, { ip: IP, parentId: POLICY_ID });
    expect(writes(calls).map((call) => `${call.method} ${call.url}`)).toEqual([
      `DELETE ${RULES}/${RULE_ID}`,
      `DELETE ${API}/object/networks/${OBJECT_ID}`,
    ]);
    expect(result).toEqual({
      parentId: POLICY_ID,
      ruleName: NAME,
      ruleId: RULE_ID,
      ruleDeleted: true,
      objectId: OBJECT_ID,
      objectDeleted: true,
      notFound: [],
      deployRequired: true,
    });
  });

  it('succeeds with notFound when the address is not blocked', async () => {
    const { ctx, calls } = makeCtx(device({}));
    const result = await run(blockActions, 'unblockIp', ctx, { ip: IP });
    expect(writes(calls)).toEqual([]);
    expect(result).toMatchObject({
      ruleDeleted: false,
      objectDeleted: false,
      notFound: ['rule', 'object'],
      deployRequired: false,
    });
  });

  it('fails before any delete when the access policy id is unknown', async () => {
    const { ctx, calls } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }],
        fail: unknownPolicy,
      })
    );
    await expect(
      run(blockActions, 'unblockIp', ctx, { ip: IP, parentId: POLICY_ID })
    ).rejects.toMatchObject({ response: { status: 404 } });
    expect(calls).toHaveLength(1);
  });

  it('deletes nothing when the object of that name holds another address', async () => {
    const { ctx, calls } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'NETWORK', value: '10.0.0.0/8' }],
        rules: [denyRule()],
      })
    );
    await expect(run(blockActions, 'unblockIp', ctx, { ip: IP })).rejects.toThrow(
      `unblockIp: the network object named ${NAME} holds NETWORK 10.0.0.0/8, not ${IP}; check ruleName. Nothing was deleted.`
    );
    expect(writes(calls)).toEqual([]);
  });

  it('deletes nothing when the rule of that name does not use the object', async () => {
    const { ctx, calls } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }],
        rules: [
          { ...denyRule(), sourceNetworks: [{ id: 'another-object', type: 'networkobject' }] },
        ],
      })
    );
    await expect(run(blockActions, 'unblockIp', ctx, { ip: IP })).rejects.toThrow(
      `unblockIp: the DENY rule named ${NAME} does not use the network object ${NAME}; check ruleName. Nothing was deleted.`
    );
    expect(writes(calls)).toEqual([]);
  });

  it('fails before any delete when the rule lookup fails', async () => {
    const { ctx, calls } = makeCtx(
      device({ fail: (request) => (request.url === RULES ? httpError(503) : undefined) })
    );
    await expect(run(blockActions, 'unblockIp', ctx, { ip: IP })).rejects.toMatchObject({
      response: { status: 503 },
    });
    expect(writes(calls)).toEqual([]);
  });

  it('refuses to delete a rule that is not a DENY rule', async () => {
    const { ctx, calls } = makeCtx(
      device({ rules: [{ id: RULE_ID, name: NAME, ruleAction: 'TRUST' }] })
    );
    await expect(run(blockActions, 'unblockIp', ctx, { ip: IP })).rejects.toThrow(
      `unblockIp: the access rule named ${NAME} has action TRUST, not DENY. Nothing was deleted.`
    );
    expect(writes(calls)).toEqual([]);
  });

  it('says the rule is already deleted when the object delete fails', async () => {
    const { ctx } = makeCtx(
      device({
        objects: [{ id: OBJECT_ID, name: NAME, subType: 'HOST', value: IP }],
        rules: [denyRule()],
        fail: (request) =>
          request.method === 'DELETE' && request.url.includes('/object/networks/')
            ? httpError(422)
            : undefined,
      })
    );
    await expect(run(blockActions, 'unblockIp', ctx, { ip: IP })).rejects.toThrow(
      `unblockIp: the access rule ${NAME} (${RULE_ID}) is deleted, but deleting the network object`
    );
  });
});
