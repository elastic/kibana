/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { objectActions } from './object_actions';
import { API, GROUP_ID, OBJECT_ID, POLICY_ID, httpError, makeCtx, run } from './test_helpers';

// The client hashes its token cache key with Web Crypto, which the jsdom test environment lacks.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const OTHER_ID = POLICY_ID;
const GROUP = {
  id: GROUP_ID,
  name: 'cisco-ftd-blocked',
  description: 'kept',
  version: 'v1',
  type: 'networkobjectgroup',
  objects: [{ id: OTHER_ID, type: 'networkobject', name: 'other' }],
};

describe('Cisco FTD network object and group actions', () => {
  it('createNetworkObject sends the object body', async () => {
    const { ctx, calls } = makeCtx((request) => ({ id: OBJECT_ID, ...(request.data as object) }));
    const result = await run(objectActions, 'createNetworkObject', ctx, {
      name: 'cisco-ftd-fqdn',
      subType: 'FQDN',
      value: 'example.com',
      description: 'test',
      dnsResolution: 'IPV4_ONLY',
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: `${API}/object/networks`,
      data: {
        name: 'cisco-ftd-fqdn',
        description: 'test',
        subType: 'FQDN',
        value: 'example.com',
        dnsResolution: 'IPV4_ONLY',
        type: 'networkobject',
      },
    });
    expect(result).toMatchObject({ id: OBJECT_ID, deployRequired: true });
  });

  it.each([
    { name: 'a', subType: 'HOST', value: '10.0.0.1', dnsResolution: 'IPV4_ONLY' },
    { name: 'a', subType: 'HOST', value: '10.0.0.1;10.0.0.2' },
    { name: 'a', subType: 'HOST', value: '10.0.0.1', description: 'x'.repeat(201) },
    { name: ' ', subType: 'HOST', value: '10.0.0.1' },
  ])('createNetworkObject rejects %j', (input) => {
    expect(objectActions.createNetworkObject.input.safeParse(input).success).toBe(false);
  });

  it('createNetworkObject surfaces a duplicate name refusal', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(422, { error: { messages: [{ description: 'duplicate name' }] } });
    });
    await expect(
      run(objectActions, 'createNetworkObject', ctx, {
        name: 'dup',
        subType: 'HOST',
        value: '192.0.2.1',
      })
    ).rejects.toMatchObject({
      message: 'Request failed with status code 422: duplicate name',
      response: { status: 422 },
    });
  });

  it('surfaces the refusal of a change on a standby unit with its status, in one request', async () => {
    const { ctx, calls } = makeCtx(() => {
      throw httpError(422, { error: { messages: [{ description: 'Standby unit' }] } });
    });
    await expect(
      run(objectActions, 'createNetworkObject', ctx, {
        name: 'standby-check',
        subType: 'HOST',
        value: '192.0.2.1',
      })
    ).rejects.toMatchObject({
      message: 'Request failed with status code 422: Standby unit',
      response: { status: 422 },
    });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['deleteNetworkObject', { objectId: OBJECT_ID }, `${API}/object/networks/${OBJECT_ID}`],
    ['deleteNetworkGroup', { groupId: GROUP_ID }, `${API}/object/networkgroups/${GROUP_ID}`],
  ])('%s sends one DELETE', async (name, input, url) => {
    const { ctx, calls } = makeCtx(() => '');
    const result = await run(objectActions, name, ctx, input);
    expect(calls).toEqual([expect.objectContaining({ method: 'DELETE', url })]);
    expect(result).toEqual({ deleted: true, id: Object.values(input)[0], deployRequired: true });
  });

  it('createNetworkGroup sends each object id as a networkobject reference', async () => {
    const { ctx, calls } = makeCtx(() => ({ id: GROUP_ID }));
    await run(objectActions, 'createNetworkGroup', ctx, {
      name: 'cisco-ftd-blocked',
      objectIds: [OBJECT_ID],
    });
    expect(calls[0].data).toEqual({
      name: 'cisco-ftd-blocked',
      objects: [{ id: OBJECT_ID, type: 'networkobject' }],
      type: 'networkobjectgroup',
    });
  });

  it.each([{ name: 'empty' }, { name: 'empty', objectIds: [] }])(
    'createNetworkGroup rejects a group without members %j',
    (input) => {
      expect(objectActions.createNetworkGroup.input.safeParse(input).success).toBe(false);
    }
  );

  it('addToNetworkGroup writes the whole group back with the new member and the version read', async () => {
    const { ctx, calls } = makeCtx((request) =>
      request.method === 'GET' ? GROUP : { ...(request.data as object), version: 'v2' }
    );
    const result = await run(objectActions, 'addToNetworkGroup', ctx, {
      groupId: GROUP_ID,
      objectId: OBJECT_ID,
      objectName: 'block-198.51.100.7',
    });
    expect(calls[1]).toMatchObject({
      method: 'PUT',
      url: `${API}/object/networkgroups/${GROUP_ID}`,
      data: {
        ...GROUP,
        objects: [
          ...GROUP.objects,
          { id: OBJECT_ID, type: 'networkobject', name: 'block-198.51.100.7' },
        ],
      },
    });
    expect(result).toMatchObject({ version: 'v2', unchanged: false, deployRequired: true });
  });

  it('addToNetworkGroup sends no update when the object is already a member', async () => {
    const { ctx, calls } = makeCtx(() => GROUP);
    const result = await run(objectActions, 'addToNetworkGroup', ctx, {
      groupId: GROUP_ID,
      objectId: OTHER_ID,
    });
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ unchanged: true, deployRequired: false, version: 'v1' });
  });

  it('removeFromNetworkGroup drops the member and keeps the other fields', async () => {
    const { ctx, calls } = makeCtx((request) =>
      request.method === 'GET' ? GROUP : (request.data as object)
    );
    const result = await run(objectActions, 'removeFromNetworkGroup', ctx, {
      groupId: GROUP_ID,
      objectId: OTHER_ID,
    });
    expect(calls[1].data).toEqual({ ...GROUP, objects: [] });
    expect(result).toMatchObject({ objects: [], unchanged: false });
  });

  it('removeFromNetworkGroup sends no update when the object is not a member', async () => {
    const { ctx, calls } = makeCtx(() => GROUP);
    const result = await run(objectActions, 'removeFromNetworkGroup', ctx, {
      groupId: GROUP_ID,
      objectId: OBJECT_ID,
    });
    expect(calls).toHaveLength(1);
    expect(result.unchanged).toBe(true);
  });

  it.each(['addToNetworkGroup', 'removeFromNetworkGroup'])(
    '%s fails on an unknown group id without sending an update',
    async (name) => {
      const { ctx, calls } = makeCtx(() => {
        throw httpError(404);
      });
      await expect(
        run(objectActions, name, ctx, { groupId: GROUP_ID, objectId: OBJECT_ID })
      ).rejects.toMatchObject({ response: { status: 404 } });
      expect(calls.map((call) => call.method)).toEqual(['GET']);
    }
  );

  it.each([
    ['deleteNetworkObject', { objectId: OBJECT_ID }],
    ['deleteNetworkGroup', { groupId: GROUP_ID }],
  ])('%s fails on an id that no longer exists', async (name, input) => {
    const { ctx } = makeCtx(() => {
      throw httpError(404);
    });
    await expect(run(objectActions, name, ctx, input)).rejects.toMatchObject({
      response: { status: 404 },
    });
  });

  it('createNetworkGroup surfaces a duplicate name or unknown member refusal', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(422);
    });
    await expect(
      run(objectActions, 'createNetworkGroup', ctx, { name: 'dup', objectIds: [OBJECT_ID] })
    ).rejects.toMatchObject({ response: { status: 422 } });
  });

  it('surfaces a stale-version refusal of the group update without a retry', async () => {
    const { ctx, calls } = makeCtx((request) => {
      if (request.method === 'GET') return GROUP;
      throw httpError(422);
    });
    await expect(
      run(objectActions, 'addToNetworkGroup', ctx, { groupId: GROUP_ID, objectId: OBJECT_ID })
    ).rejects.toMatchObject({ response: { status: 422 } });
    expect(calls).toHaveLength(2);
  });
});
