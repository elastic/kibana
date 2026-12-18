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
import { firewallEventsQuery } from './zone_actions';

const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const ACCOUNT = '01a7362d577a6c3019a474fd6f485823';
const RECORD = '372e67954025e0ba6aaa6d586b9e0b59';
const BASE = 'https://api.cloudflare.com/client/v4';

const client = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
const ctxWith = (config: Record<string, unknown> = { accountId: ACCOUNT, zoneId: ZONE }) =>
  ({ client, config, log: {} }) as unknown as ActionContext;
const run = (action: string, input: Record<string, unknown>, ctx = ctxWith()) => {
  const definition = Cloudflare.actions[action];
  return definition.handler(ctx, definition.input.parse(input));
};
const envelope = (result: unknown) => ({
  data: { success: true, errors: [], messages: [], result },
});

beforeEach(() => jest.resetAllMocks());

describe('Cloudflare firewall events', () => {
  const range = { datetimeStart: '2026-12-01T10:00:00Z', datetimeEnd: '2026-12-01T11:00:00Z' };

  it('posts the GraphQL query with the limit and only the filters given', async () => {
    const data = { data: { viewer: { zones: [{ firewallEventsAdaptive: [] }] } }, errors: null };
    client.post.mockResolvedValue({ data });
    const result = await run('getFirewallEvents', {
      ...range,
      limit: 25,
      clientIp: '198.51.100.4',
    });
    expect(client.post).toHaveBeenCalledWith(`${BASE}/graphql`, {
      query: firewallEventsQuery(25),
      variables: {
        zoneTag: ZONE,
        filter: {
          datetime_geq: range.datetimeStart,
          datetime_leq: range.datetimeEnd,
          clientIP: '198.51.100.4',
        },
      },
    });
    expect(firewallEventsQuery(25)).toContain(
      'firewallEventsAdaptive(filter: $filter, limit: 25, orderBy: [datetime_DESC])'
    );
    expect(result).toEqual(data);
  });

  it('uses limit 100 by default and sends the action filter', async () => {
    client.post.mockResolvedValue({ data: { data: {}, errors: null } });
    await run('getFirewallEvents', { ...range, action: 'block' });
    const [, body] = client.post.mock.calls[0];
    expect(body.query).toContain('limit: 100,');
    expect(body.variables.filter.action).toBe('block');
  });

  it('throws the first GraphQL error of an HTTP 200 response', async () => {
    client.post.mockResolvedValue({
      data: { data: null, errors: [{ message: 'zone not authorized' }] },
    });
    await expect(run('getFirewallEvents', range)).rejects.toThrow(
      'getFirewallEvents: zone not authorized'
    );
  });

  it('rejects a start after the end, a date without offset and a limit above 100', () => {
    const { input } = Cloudflare.actions.getFirewallEvents;
    expect(
      input.safeParse({ datetimeStart: range.datetimeEnd, datetimeEnd: range.datetimeStart }).error
        ?.issues[0].message
    ).toBe('getFirewallEvents: datetimeStart must not be after datetimeEnd');
    expect(input.safeParse({ ...range, datetimeStart: '2026-12-01T10:00:00' }).success).toBe(false);
    expect(input.safeParse({ ...range, limit: 100 }).success).toBe(true);
    expect(input.safeParse({ ...range, limit: 101 }).success).toBe(false);
  });
});

describe('Cloudflare cache purge', () => {
  it('sends exactly the one purge selector given', async () => {
    client.post.mockResolvedValue(envelope({ id: ZONE }));
    await run('purgeCache', { files: ['https://www.example.com/app.css'] });
    expect(client.post).toHaveBeenLastCalledWith(`${BASE}/zones/${ZONE}/purge_cache`, {
      files: ['https://www.example.com/app.css'],
    });
    await run('purgeCache', { purgeEverything: true });
    expect(client.post).toHaveBeenLastCalledWith(`${BASE}/zones/${ZONE}/purge_cache`, {
      purge_everything: true,
    });
    await run('purgeCache', { prefixes: ['www.example.com/blog/'] });
    expect(client.post).toHaveBeenLastCalledWith(`${BASE}/zones/${ZONE}/purge_cache`, {
      prefixes: ['www.example.com/blog/'],
    });
  });

  it('rejects none, two selectors or purgeEverything false', () => {
    const { input } = Cloudflare.actions.purgeCache;
    const message =
      'purgeCache: give exactly one of files, tags, hosts, prefixes or purgeEverything true';
    expect(input.safeParse({}).error?.issues[0].message).toBe(message);
    expect(
      input.safeParse({ tags: ['a'], hosts: ['b.example.com'] }).error?.issues[0].message
    ).toBe(message);
    expect(input.safeParse({ purgeEverything: false }).error?.issues[0].message).toBe(message);
    expect(input.safeParse({ files: Array(501).fill('https://a.example.com/x') }).success).toBe(
      false
    );
  });
});

describe('Cloudflare zones and DNS', () => {
  it('listZones filters on the connection account and the given name', async () => {
    client.get.mockResolvedValue(envelope([{ id: ZONE, name: 'example.com' }]));
    await run('listZones', { name: 'example.com', perPage: 50 });
    expect(client.get).toHaveBeenCalledWith(`${BASE}/zones`, {
      params: { name: 'example.com', 'account.id': ACCOUNT, page: undefined, per_page: 50 },
    });
    expect(Cloudflare.actions.listZones.input.safeParse({ perPage: 4 }).success).toBe(false);
  });

  it('createDnsRecord posts the record fields without the zone id', async () => {
    client.post.mockResolvedValue(envelope({ id: RECORD }));
    await run('createDnsRecord', {
      zoneId: 'aaaabbbbccccddddeeeeffff00001111',
      type: 'A',
      name: 'login.example.com',
      content: '192.0.2.10',
      ttl: 1,
      proxied: false,
    });
    expect(client.post).toHaveBeenCalledWith(
      `${BASE}/zones/aaaabbbbccccddddeeeeffff00001111/dns_records`,
      { type: 'A', name: 'login.example.com', content: '192.0.2.10', ttl: 1, proxied: false }
    );
  });

  it('createDnsRecord needs data for SRV and CAA, content otherwise, and priority for MX', () => {
    const { input } = Cloudflare.actions.createDnsRecord;
    expect(
      input.safeParse({ type: 'SRV', name: '_sip._tcp.example.com', content: 'x' }).error?.issues[0]
        .message
    ).toBe('createDnsRecord: SRV and CAA records need data, other types need content');
    expect(input.safeParse({ type: 'A', name: 'a.example.com' }).error?.issues[0].message).toBe(
      'createDnsRecord: SRV and CAA records need data, other types need content'
    );
    expect(
      input.safeParse({ type: 'MX', name: 'example.com', content: 'mx.example.com' }).error
        ?.issues[0].message
    ).toBe('createDnsRecord: priority is required for MX records');
  });

  it('updateDnsRecord patches only the given fields and needs at least one', async () => {
    client.patch.mockResolvedValue(envelope({ id: RECORD }));
    await run('updateDnsRecord', { recordId: RECORD, content: '192.0.2.11', proxied: true });
    expect(client.patch).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/dns_records/${RECORD}`, {
      content: '192.0.2.11',
      proxied: true,
    });
    expect(
      Cloudflare.actions.updateDnsRecord.input.safeParse({ recordId: RECORD }).error?.issues[0]
        .message
    ).toBe('updateDnsRecord: give at least one field to change');
  });

  it('deleteDnsRecord and listDnsRecords call the record routes', async () => {
    client.delete.mockResolvedValue(envelope({ id: RECORD }));
    client.get.mockResolvedValue(envelope([]));
    await run('deleteDnsRecord', { recordId: RECORD });
    expect(client.delete).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/dns_records/${RECORD}`);
    await run('listDnsRecords', { name: 'login.example.com', type: 'A', page: 2, perPage: 10 });
    expect(client.get).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/dns_records`, {
      params: { 'name.exact': 'login.example.com', type: 'A', page: 2, per_page: 10 },
    });
  });
});

describe('Cloudflare zone security level', () => {
  it('sets and reads the security_level setting', async () => {
    client.patch.mockResolvedValue(envelope({ id: 'security_level', value: 'under_attack' }));
    client.get.mockResolvedValue(envelope({ id: 'security_level', value: 'medium' }));
    await run('setZoneSecurityLevel', { level: 'under_attack' });
    expect(client.patch).toHaveBeenCalledWith(`${BASE}/zones/${ZONE}/settings/security_level`, {
      value: 'under_attack',
    });
    expect(await run('getZoneSecurityLevel', {})).toEqual(
      envelope({ id: 'security_level', value: 'medium' }).data
    );
    expect(Cloudflare.actions.setZoneSecurityLevel.input.safeParse({ level: 'HIGH' }).success).toBe(
      false
    );
  });

  it('fails before any request when no zone is given or configured', async () => {
    await expect(run('getZoneSecurityLevel', {}, ctxWith({ accountId: ACCOUNT }))).rejects.toThrow(
      'getZoneSecurityLevel: zoneId is required (no default zone in the connection)'
    );
    expect(client.get).not.toHaveBeenCalled();
  });
});

describe('Cloudflare zone unknown ids and repeat calls', () => {
  const httpError = (status: number) =>
    Object.assign(new Error(`HTTP ${status}`), { response: { status } });
  const record = { type: 'A', name: 'login.example.com', content: '192.0.2.10' };

  it.each([
    ['purgeCache', 'post', { files: ['https://www.example.com/app.css'] }],
    ['createDnsRecord', 'post', record],
    ['setZoneSecurityLevel', 'patch', { level: 'high' }],
    ['updateDnsRecord', 'patch', { recordId: RECORD, proxied: true }],
    ['deleteDnsRecord', 'delete', { recordId: RECORD }],
  ] as const)(
    '%s surfaces the vendor 404 of an unknown zone or record after one request',
    async (action, method, input) => {
      const notFound = httpError(404);
      client[method].mockRejectedValue(notFound);
      await expect(run(action, input)).rejects.toBe(notFound);
      expect(client[method]).toHaveBeenCalledTimes(1);
      expect(client.get).not.toHaveBeenCalled();
    }
  );

  it('createDnsRecord surfaces the vendor error when the same record is created twice', async () => {
    const duplicate = httpError(400);
    client.post.mockResolvedValueOnce(envelope({ id: RECORD })).mockRejectedValueOnce(duplicate);
    await run('createDnsRecord', record);
    await expect(run('createDnsRecord', record)).rejects.toBe(duplicate);
    expect(client.post).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['setZoneSecurityLevel', 'patch', { level: 'high' }, { id: 'security_level', value: 'high' }],
    ['updateDnsRecord', 'patch', { recordId: RECORD, proxied: true }, { id: RECORD }],
    ['purgeCache', 'post', { tags: ['static'] }, { id: ZONE }],
  ] as const)(
    '%s sends the request again on a repeat call, with no read first, and returns the answer',
    async (action, method, input, result) => {
      client[method].mockResolvedValue(envelope(result));
      await run(action, input);
      expect(await run(action, input)).toEqual(envelope(result).data);
      expect(client[method]).toHaveBeenCalledTimes(2);
      expect(client.get).not.toHaveBeenCalled();
    }
  );
});

describe('Cloudflare zone inputs', () => {
  const range = { datetimeStart: '2026-12-01T10:00:00Z', datetimeEnd: '2026-12-01T11:00:00Z' };
  it.each([
    ['getFirewallEvents', true, 'the required inputs only', range],
    ['getFirewallEvents', false, 'a client IP that is not an IP', { ...range, clientIp: 'x' }],
    ['purgeCache', false, 'a selector that is not a list', { tags: 'static' }],
    ['listZones', false, 'perPage above 50', { perPage: 51 }],
    [
      'createDnsRecord',
      false,
      'a type outside the list',
      { ...{ name: 'a.example.com' }, type: 'SPF', content: 'x' },
    ],
    [
      'updateDnsRecord',
      false,
      'a record id over 32 characters',
      { recordId: `${RECORD}0`, ttl: 60 },
    ],
    ['deleteDnsRecord', false, 'no record id', {}],
    ['listDnsRecords', false, 'perPage above 100', { perPage: 101 }],
    ['setZoneSecurityLevel', false, 'a level outside the list', { level: 'extreme' }],
    ['getZoneSecurityLevel', false, 'a zone id with a path separator', { zoneId: 'a/b' }],
  ] as Array<[string, boolean, string, Record<string, unknown>]>)(
    '%s input accepted is %s for %s',
    (action, accepted, _why, input) => {
      expect(Cloudflare.actions[action].input.safeParse(input).success).toBe(accepted);
    }
  );

  it('accepts ttl 1 or at least 30 and rejects the gap Cloudflare refuses', () => {
    const create = Cloudflare.actions.createDnsRecord.input;
    const record = { zoneId: ZONE, type: 'A', name: 'a.example.com', content: '192.0.2.1' };
    expect(create.safeParse({ ...record, ttl: 1 }).success).toBe(true);
    expect(create.safeParse({ ...record, ttl: 30 }).success).toBe(true);
    expect(create.safeParse({ ...record, ttl: 86400 }).success).toBe(true);
    // Cloudflare refuses 2..29: 1 is automatic, anything else starts at 30.
    expect(create.safeParse({ ...record, ttl: 29 }).success).toBe(false);
    expect(create.safeParse({ ...record, ttl: 2 }).success).toBe(false);
    expect(create.safeParse({ ...record, ttl: 86401 }).success).toBe(false);
    expect(
      Cloudflare.actions.updateDnsRecord.input.safeParse({
        zoneId: ZONE,
        recordId: RECORD,
        ttl: 29,
      }).success
    ).toBe(false);
  });
});
