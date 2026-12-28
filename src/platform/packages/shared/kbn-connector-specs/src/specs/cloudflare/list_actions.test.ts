/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Cloudflare } from './cloudflare';

const ACCOUNT = '01a7362d577a6c3019a474fd6f485823';
const LIST = '2c0fc9fa937b11eaa1b71c4d701ab86e';
const ITEM = '34b12448945f11eaa1b71c4d701ab86e';
const LISTS = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/rules/lists`;

const client = { get: jest.fn(), post: jest.fn(), delete: jest.fn() };
const ctxWith = (config: Record<string, unknown> = { accountId: ACCOUNT }) =>
  ({ client, config, log: {} }) as unknown as ActionContext;
const run = (action: string, input: Record<string, unknown>, ctx = ctxWith()) => {
  const definition = Cloudflare.actions[action];
  return definition.handler(ctx, definition.input.parse(input));
};
const envelope = (result: unknown) => ({
  data: { success: true, errors: [], messages: [], result },
});

beforeEach(() => jest.resetAllMocks());

describe('Cloudflare IP lists', () => {
  it('addIpListItem posts one item and returns the operation id', async () => {
    client.post.mockResolvedValue(envelope({ operation_id: 'op1' }));
    const result = await run('addIpListItem', {
      listId: LIST,
      ip: '198.51.100.0/24',
      comment: 'case 7',
    });
    expect(client.post).toHaveBeenCalledWith(`${LISTS}/${LIST}/items`, [
      { ip: '198.51.100.0/24', comment: 'case 7' },
    ]);
    expect(result).toEqual(envelope({ operation_id: 'op1' }).data);
  });

  it('addIpListItem sends no comment when none is given and rejects a non-IP value', async () => {
    client.post.mockResolvedValue(envelope({ operation_id: 'op1' }));
    await run('addIpListItem', { listId: LIST, ip: '2001:db8::1' });
    expect(client.post).toHaveBeenCalledWith(`${LISTS}/${LIST}/items`, [{ ip: '2001:db8::1' }]);
    expect(
      Cloudflare.actions.addIpListItem.input.safeParse({ listId: LIST, ip: 'example.com' }).success
    ).toBe(false);
  });

  const fullList = {
    id: LIST,
    name: 'blocked_sources',
    kind: 'ip',
    num_items: 2,
    num_referencing_filters: 0,
    description: 'case 7',
    created_on: '2026-12-01T00:00:00Z',
    modified_on: '2026-12-01T00:00:00Z',
  };
  const compactList = {
    id: LIST,
    name: 'blocked_sources',
    kind: 'ip',
    num_items: 2,
    description: 'case 7',
  };

  it('listIpLists returns the compact lists with the total', async () => {
    client.get.mockResolvedValueOnce(envelope([fullList]));
    expect(await run('listIpLists', {})).toEqual({
      total: 1,
      result: [compactList],
    });
    client.get.mockResolvedValueOnce(envelope([]));
    expect(await run('listIpLists', {})).toEqual({ total: 0, result: [] });
  });

  it('listIpLists returns every list the vendor sends, never a slice', async () => {
    client.get.mockResolvedValueOnce(
      envelope([fullList, { ...fullList, id: ITEM }, { ...fullList, id: 'f'.repeat(32) }])
    );
    expect(await run('listIpLists', {})).toEqual({
      total: 3,
      result: [compactList, { ...compactList, id: ITEM }, { ...compactList, id: 'f'.repeat(32) }],
    });
  });

  it('listIpLists with raw returns the full Cloudflare response', async () => {
    client.get.mockResolvedValueOnce(envelope([fullList, fullList]));
    expect(await run('listIpLists', { raw: true })).toEqual(envelope([fullList, fullList]).data);
  });

  it('listIpLists uses the per-call account id over the connection account', async () => {
    client.get.mockResolvedValue(envelope([]));
    await run('listIpLists', { accountId: 'ffffeeeeddddccccbbbbaaaa99998888' });
    expect(client.get).toHaveBeenCalledWith(
      'https://api.cloudflare.com/client/v4/accounts/ffffeeeeddddccccbbbbaaaa99998888/rules/lists'
    );
  });

  it('removeIpListItem sends the item ids in the items body', async () => {
    client.delete.mockResolvedValue(envelope({ operation_id: 'op2' }));
    await run('removeIpListItem', { listId: LIST, itemIds: [ITEM, LIST] });
    expect(client.delete).toHaveBeenCalledWith(`${LISTS}/${LIST}/items`, {
      data: { items: [{ id: ITEM }, { id: LIST }] },
    });
  });

  it('removeIpListItem needs 1 to 1000 item ids of 32 characters', () => {
    const { input } = Cloudflare.actions.removeIpListItem;
    expect(input.safeParse({ listId: LIST, itemIds: [] }).success).toBe(false);
    expect(input.safeParse({ listId: LIST, itemIds: ['short'] }).success).toBe(false);
    expect(input.safeParse({ listId: LIST, itemIds: Array(1000).fill(ITEM) }).success).toBe(true);
    expect(input.safeParse({ listId: LIST, itemIds: Array(1001).fill(ITEM) }).success).toBe(false);
  });

  it('createIpList creates a list of kind ip and checks the name', async () => {
    client.post.mockResolvedValue(envelope({ id: LIST, name: 'soc_block', kind: 'ip' }));
    await run('createIpList', { name: 'soc_block', description: 'SOC blocks' });
    expect(client.post).toHaveBeenCalledWith(LISTS, {
      name: 'soc_block',
      kind: 'ip',
      description: 'SOC blocks',
    });
    const { input } = Cloudflare.actions.createIpList;
    expect(input.safeParse({ name: 'bad-name' }).success).toBe(false);
    expect(input.safeParse({ name: 'a'.repeat(51) }).success).toBe(false);
    expect(input.safeParse({ name: 'a'.repeat(50) }).success).toBe(true);
  });

  it('deleteIpList deletes the list by id on the connection account', async () => {
    client.delete.mockResolvedValue(envelope({ id: LIST }));
    const result = await run('deleteIpList', { listId: LIST });
    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(client.delete).toHaveBeenCalledWith(
      'https://api.cloudflare.com/client/v4/accounts/01a7362d577a6c3019a474fd6f485823/rules/lists/2c0fc9fa937b11eaa1b71c4d701ab86e'
    );
    expect(result).toEqual(envelope({ id: LIST }).data);
  });

  it('deleteIpList uses the per-call account id over the connection account', async () => {
    client.delete.mockResolvedValue(envelope({ id: LIST }));
    await run('deleteIpList', { accountId: 'ffffeeeeddddccccbbbbaaaa99998888', listId: LIST });
    expect(client.delete).toHaveBeenCalledWith(
      `https://api.cloudflare.com/client/v4/accounts/ffffeeeeddddccccbbbbaaaa99998888/rules/lists/${LIST}`
    );
  });

  it('deleteIpList surfaces a refused delete after one request, without a lookup', async () => {
    // Cloudflare answers success for a list id it does not know, so a refusal is a real one:
    // a list a WAF custom rule still references comes back as 400 [10041].
    const referenced = Object.assign(new Error('HTTP 400'), { response: { status: 400 } });
    client.delete.mockRejectedValue(referenced);
    await expect(run('deleteIpList', { listId: LIST })).rejects.toBe(referenced);
    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(client.get).not.toHaveBeenCalled();
  });

  it('listIpListItems sends search, per_page and cursor', async () => {
    client.get.mockResolvedValue(envelope([]));
    await run('listIpListItems', { listId: LIST, search: '198.51', perPage: 500, cursor: 'abc' });
    expect(client.get).toHaveBeenCalledWith(`${LISTS}/${LIST}/items`, {
      params: { search: '198.51', per_page: 500, cursor: 'abc' },
    });
    expect(
      Cloudflare.actions.listIpListItems.input.safeParse({ listId: LIST, perPage: 501 }).success
    ).toBe(false);
  });

  it('getIpListBulkOperation reads the operation once', async () => {
    client.get.mockResolvedValue(envelope({ id: 'op1', status: 'completed' }));
    const result = await run('getIpListBulkOperation', { operationId: 'op1' });
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.get).toHaveBeenCalledWith(`${LISTS}/bulk_operations/op1`);
    expect(result).toEqual(envelope({ id: 'op1', status: 'completed' }).data);
  });

  it('fails before any request when the connection has no account id', async () => {
    await expect(run('listIpLists', {}, ctxWith({}))).rejects.toThrow(
      'listIpLists: accountId is required (no account in the connection)'
    );
    expect(client.get).not.toHaveBeenCalled();
  });
});

describe('Cloudflare IP list unknown ids and repeat calls', () => {
  const httpError = (status: number) =>
    Object.assign(new Error(`HTTP ${status}`), { response: { status } });

  it('addIpListItem surfaces the 404 of an unknown list after one request', async () => {
    const notFound = httpError(404);
    client.post.mockRejectedValue(notFound);
    await expect(run('addIpListItem', { listId: LIST, ip: '198.51.100.4' })).rejects.toBe(notFound);
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('addIpListItem called twice starts two operations and returns each operation id', async () => {
    client.post
      .mockResolvedValueOnce(envelope({ operation_id: 'op1' }))
      .mockResolvedValueOnce(envelope({ operation_id: 'op2' }));
    const first = await run('addIpListItem', { listId: LIST, ip: '198.51.100.4' });
    const second = await run('addIpListItem', { listId: LIST, ip: '198.51.100.4' });
    expect(first).toEqual(envelope({ operation_id: 'op1' }).data);
    expect(second).toEqual(envelope({ operation_id: 'op2' }).data);
  });

  it('removeIpListItem sends unknown or already removed ids in the one request without a lookup', async () => {
    client.delete.mockResolvedValue(envelope({ operation_id: 'op3' }));
    const result = await run('removeIpListItem', { listId: LIST, itemIds: [ITEM, LIST] });
    expect(client.get).not.toHaveBeenCalled();
    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(client.delete).toHaveBeenCalledWith(`${LISTS}/${LIST}/items`, {
      data: { items: [{ id: ITEM }, { id: LIST }] },
    });
    expect(result).toEqual(envelope({ operation_id: 'op3' }).data);
  });

  it('getIpListBulkOperation returns a failed operation with its error unchanged', async () => {
    const failed = { id: 'op3', status: 'failed', error: 'item not found', completed: null };
    client.get.mockResolvedValue(envelope(failed));
    expect(await run('getIpListBulkOperation', { operationId: 'op3' })).toEqual(
      envelope(failed).data
    );
  });

  it('deleteIpList reports the vendor success for a list that is already gone, without a lookup', async () => {
    client.delete.mockResolvedValue(envelope({ id: ITEM }));
    const result = await run('deleteIpList', { listId: ITEM });
    expect(client.get).not.toHaveBeenCalled();
    expect(client.delete).toHaveBeenCalledTimes(1);
    expect(result).toEqual(envelope({ id: ITEM }).data);
  });

  it('deleteIpList called twice sends two requests and returns the id each time', async () => {
    client.delete.mockResolvedValue(envelope({ id: LIST }));
    const first = await run('deleteIpList', { listId: LIST });
    const second = await run('deleteIpList', { listId: LIST });
    expect(client.delete).toHaveBeenCalledTimes(2);
    expect(first).toEqual(envelope({ id: LIST }).data);
    expect(second).toEqual(envelope({ id: LIST }).data);
  });

  it('createIpList surfaces the vendor error of a repeat call with the same name', async () => {
    const duplicate = httpError(400);
    client.post.mockResolvedValueOnce(envelope({ id: LIST })).mockRejectedValueOnce(duplicate);
    await run('createIpList', { name: 'soc_block' });
    await expect(run('createIpList', { name: 'soc_block' })).rejects.toBe(duplicate);
    expect(client.post).toHaveBeenCalledTimes(2);
  });
});

describe('Cloudflare IP list inputs', () => {
  it.each([
    ['addIpListItem', true, 'the required inputs only', { listId: LIST, ip: '192.0.2.0/24' }],
    ['addIpListItem', false, 'no ip', { listId: LIST }],
    [
      'addIpListItem',
      false,
      'a list id that is not 32 characters',
      { listId: 'x', ip: '192.0.2.1' },
    ],
    ['listIpLists', false, 'an account id over 32 characters', { accountId: `${ACCOUNT}0` }],
    ['listIpLists', true, 'raw', { raw: true }],
    ['listIpLists', false, 'a limit input the action no longer takes', { limit: 10 }],
    ['listIpLists', false, 'raw that is not a boolean', { raw: 'yes' }],
    ['removeIpListItem', false, 'no list id', { itemIds: [ITEM] }],
    ['createIpList', false, 'no name', {}],
    ['deleteIpList', true, 'a list id of 32 characters', { listId: LIST }],
    ['deleteIpList', false, 'no list id', {}],
    ['deleteIpList', false, 'a list id that is not 32 characters', { listId: 'abc' }],
    ['deleteIpList', false, 'an unknown extra input', { listId: LIST, force: true }],
    ['listIpListItems', false, 'perPage that is not a number', { listId: LIST, perPage: '5' }],
    ['getIpListBulkOperation', false, 'a blank operation id', { operationId: ' ' }],
  ] as Array<[string, boolean, string, Record<string, unknown>]>)(
    '%s input accepted is %s for %s',
    (action, accepted, _why, input) => {
      expect(Cloudflare.actions[action].input.safeParse(input).success).toBe(accepted);
    }
  );
});
