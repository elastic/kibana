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

const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const ACCOUNT = '01a7362d577a6c3019a474fd6f485823';
const LIST = '2c0fc9fa937b11eaa1b71c4d701ab86e';
const BASE = 'https://api.cloudflare.com/client/v4';

const client = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
const ctxWith = (config: Record<string, unknown> = { accountId: ACCOUNT }) =>
  ({ client, config, log: {} }) as unknown as ActionContext;
const run = (action: string, input: Record<string, unknown>, ctx = ctxWith()) => {
  const definition = Cloudflare.actions[action];
  return definition.handler(ctx, definition.input.parse(input));
};
const httpError = (status: number, message = `HTTP ${status}`) =>
  Object.assign(new Error(message), { response: { status } });

beforeEach(() => jest.resetAllMocks());

describe('Cloudflare shared client behaviour', () => {
  it('adds the Cloudflare error codes and messages and keeps the status for the executor', async () => {
    const vendorError = Object.assign(new Error('Request failed with status code 429'), {
      response: {
        status: 429,
        headers: { 'retry-after': '30' },
        data: {
          success: false,
          errors: [
            { code: 10000, message: 'Rate limited' },
            { code: 971, message: 'Please wait and consider throttling your request speed' },
          ],
          messages: [],
          result: null,
        },
      },
    });
    client.get.mockRejectedValue(vendorError);
    const thrown = await run('listZones', {}).catch((error: unknown) => error);
    expect(thrown).toBe(vendorError);
    expect(vendorError.message).toBe(
      'listZones: Request failed with status code 429: [10000] Rate limited; [971] Please wait and consider throttling your request speed'
    );
    expect(vendorError.response).toMatchObject({ status: 429, headers: { 'retry-after': '30' } });
  });

  it('throws an error without a Cloudflare envelope unchanged', async () => {
    client.post.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 502'), {
        response: { status: 502, data: '<html>Bad gateway</html>' },
      })
    );
    await expect(
      run('createDnsRecord', {
        zoneId: ZONE,
        type: 'A',
        name: 'x.example.com',
        content: '192.0.2.1',
      })
    ).rejects.toThrow(/^Request failed with status code 502$/);
  });

  it('the connection test reports the Cloudflare error of a rejected token', async () => {
    client.get.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), {
        response: {
          status: 400,
          data: { success: false, errors: [{ code: 6003, message: 'Invalid request headers' }] },
        },
      })
    );
    await expect(Cloudflare.test?.handler(ctxWith())).rejects.toThrow(
      'Cloudflare test: Request failed with status code 400: [6003] Invalid request headers'
    );
  });

  it('throws the first GraphQL error with the action name', async () => {
    client.post.mockResolvedValue({
      data: { data: null, errors: [{ message: 'not authorized for zone' }, { message: 'second' }] },
    });
    await expect(
      run('getFirewallEvents', {
        zoneId: ZONE,
        datetimeStart: '2026-12-01T10:00:00Z',
        datetimeEnd: '2026-12-01T11:00:00Z',
      })
    ).rejects.toThrow('getFirewallEvents: not authorized for zone');
  });

  it('list is empty, create makes the ruleset, update and delete report not found', async () => {
    client.get.mockRejectedValue(httpError(404));
    const listed = (await run('listFirewallRules', { zoneId: ZONE })) as {
      result: { rules: unknown[] };
    };
    expect(listed.result.rules).toEqual([]);

    client.post.mockResolvedValue({
      data: {
        success: true,
        errors: [],
        messages: [],
        result: {
          id: 'rs1',
          rules: [{ id: 'r1', expression: 'ip.src eq 192.0.2.1', description: 'd' }],
        },
      },
    });
    const created = (await run('createFirewallRule', {
      zoneId: ZONE,
      expression: 'ip.src eq 192.0.2.1',
      action: 'log',
      description: 'd',
    })) as { ruleId: string };
    expect(client.post.mock.calls[0][0]).toBe(`${BASE}/zones/${ZONE}/rulesets`);
    expect(created.ruleId).toBe('r1');

    const rule = '3a03d665bac047339bb530ecb439a90d';
    await expect(
      run('updateFirewallRule', { zoneId: ZONE, ruleId: rule, enabled: false })
    ).rejects.toThrow('no WAF custom rules');
    await expect(run('deleteFirewallRule', { zoneId: ZONE, ruleId: rule })).rejects.toThrow(
      'no WAF custom rules'
    );
    expect(client.patch).not.toHaveBeenCalled();
    expect(client.delete).not.toHaveBeenCalled();
  });

  it('add and remove return an operation id; a failure shows in the operation status', async () => {
    client.post.mockResolvedValue({ data: { success: true, result: { operation_id: 'op1' } } });
    client.delete.mockResolvedValue({ data: { success: true, result: { operation_id: 'op2' } } });
    const added = (await run('addIpListItem', { listId: LIST, ip: '192.0.2.5' })) as {
      result: { operation_id: string };
    };
    const removed = (await run('removeIpListItem', { listId: LIST, itemIds: [LIST] })) as {
      result: { operation_id: string };
    };
    expect(added.result.operation_id).toBe('op1');
    expect(removed.result.operation_id).toBe('op2');
    client.get.mockResolvedValue({
      data: { success: true, result: { id: 'op1', status: 'failed', error: 'invalid item' } },
    });
    const status = (await run('getIpListBulkOperation', { operationId: 'op1' })) as {
      result: { status: string; error: string };
    };
    expect(status.result).toMatchObject({ status: 'failed', error: 'invalid item' });
  });

  it('the vendor rejection of a second operation is passed on', async () => {
    client.post.mockRejectedValue(httpError(409, 'another operation is pending'));
    await expect(run('addIpListItem', { listId: LIST, ip: '192.0.2.6' })).rejects.toThrow(
      'another operation is pending'
    );
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('a zone action fails before any request, naming the action', async () => {
    await expect(run('getZoneSecurityLevel', {})).rejects.toThrow(
      'getZoneSecurityLevel: zoneId is required'
    );
    await expect(run('purgeCache', { files: ['https://example.com/a'] })).rejects.toThrow(
      'purgeCache: zoneId is required'
    );
    for (const method of Object.values(client)) expect(method).not.toHaveBeenCalled();
  });
});
