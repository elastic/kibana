/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  BASE,
  cliError,
  expectInputs,
  mockCtx,
  okResponse,
  readNotFound,
  runAction,
  sentRequests,
  writesOf,
} from './test_helpers';

const URL_VALUE = 'bad.example.com/x';
const table = (entries: Array<Record<string, unknown>>) =>
  okResponse({ results: [{ id: 4, entries }] });
const blockEntry = { id: 1, url: URL_VALUE, type: 'simple', action: 'block', status: 'enable' };

describe('blockUrl', () => {
  it('adds one block entry to the table bound to the profile and reads it back', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(
        okResponse({ results: [{ name: 'CDS', web: { 'urlfilter-table': 4 } }] })
      )
      .mockResolvedValueOnce(table([]))
      .mockResolvedValueOnce(okResponse({ mkey: 1 }))
      .mockResolvedValueOnce(table([{ ...blockEntry, type: 'wildcard' }]));
    const ctx = mockCtx({ request });
    const result = await runAction('blockUrl', ctx, {
      url: URL_VALUE,
      profileName: 'CDS',
      matchType: 'wildcard',
    });
    const sent = sentRequests(ctx);
    expect(sent[0].url).toBe(`${BASE}/cmdb/webfilter/profile/CDS`);
    expect(sent[2]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/webfilter/urlfilter/4/entries`,
      data: { url: URL_VALUE, type: 'wildcard', action: 'block', status: 'enable' },
    });
    expect(result).toMatchObject({
      urlFilterId: 4,
      entryId: 1,
      alreadyBlocked: false,
      verified: true,
    });
  });

  it('writes nothing for a URL that already has an enabled block entry', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(table([{ ...blockEntry, id: 7 }])),
    });
    const result = await runAction('blockUrl', ctx, { url: URL_VALUE, urlFilterId: 4 });
    expect(result).toMatchObject({ alreadyBlocked: true, entryId: 7, verified: true });
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it.each([
    ['allow', 'enable'],
    ['block', 'disable'],
  ])(
    'refuses a %s/%s entry for the URL as a conflict and changes nothing',
    async (action, status) => {
      const ctx = mockCtx({
        request: jest.fn().mockResolvedValue(table([{ id: 7, url: URL_VALUE, action, status }])),
      });
      await expect(runAction('blockUrl', ctx, { url: URL_VALUE, urlFilterId: 4 })).rejects.toThrow(
        new RegExp(`entry id 7[\\s\\S]*action "${action}"[\\s\\S]*status "${status}"`)
      );
      expect(writesOf(ctx)).toHaveLength(0);
    }
  );

  it('refuses an enabled block entry of another match type as a conflict and changes nothing', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(table([{ ...blockEntry, id: 7, type: 'regex' }])),
    });
    await expect(runAction('blockUrl', ctx, { url: URL_VALUE, urlFilterId: 4 })).rejects.toThrow(
      /entry id 7[\s\S]*type "regex"/
    );
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('reports a conflict when a duplicate answer reads back an entry that does not match', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(table([]))
      .mockRejectedValueOnce(cliError(-5))
      .mockResolvedValueOnce(table([{ ...blockEntry, id: 8, action: 'allow' }]));
    await expect(
      runAction('blockUrl', mockCtx({ request }), { url: URL_VALUE, urlFilterId: 4 })
    ).rejects.toThrow(/entry id 8[\s\S]*action "allow"/);

    const same = jest
      .fn()
      .mockResolvedValueOnce(table([]))
      .mockRejectedValueOnce(cliError(-5))
      .mockResolvedValueOnce(table([{ ...blockEntry, id: 8 }]));
    expect(
      await runAction('blockUrl', mockCtx({ request: same }), { url: URL_VALUE, urlFilterId: 4 })
    ).toMatchObject({ entryId: 8, alreadyBlocked: true, verified: true });
  });

  it('does not claim verified when the written entry comes back without the block action', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(table([]))
      .mockResolvedValueOnce(okResponse({ mkey: 1 }))
      .mockResolvedValueOnce(table([{ ...blockEntry, action: 'monitor' }]));
    const result = await runAction('blockUrl', mockCtx({ request }), {
      url: URL_VALUE,
      urlFilterId: 4,
    });
    expect(result).toMatchObject({ entryId: 1, verified: false });
  });

  it('fails when the table id does not exist', async () => {
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(readNotFound('9')) });
    await expect(runAction('blockUrl', ctx, { url: URL_VALUE, urlFilterId: 9 })).rejects.toThrow(
      /URL filter table 9 does not exist/
    );
  });

  it('checks the inputs', () => {
    expectInputs('blockUrl', [
      [{ url: URL_VALUE, urlFilterId: 1 }, true],
      [{ url: URL_VALUE, profileName: 'CDS' }, true],
      [{ url: URL_VALUE }, false],
      [{ url: URL_VALUE, urlFilterId: 1, profileName: 'CDS' }, false],
      [{ url: '', urlFilterId: 1 }, false],
      [{ url: URL_VALUE, urlFilterId: 0 }, false],
      [{ url: URL_VALUE, urlFilterId: 1, matchType: '__not_in_enum__' }, false],
    ]);
  });
});

describe('listUrlFilterEntries', () => {
  it('reads one table by id with start and count, or every table', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ results: [] })) });
    await runAction('listUrlFilterEntries', ctx, { urlFilterId: 3, start: 0, count: 50 });
    await runAction('listUrlFilterEntries', ctx, {});
    const sent = sentRequests(ctx);
    expect(sent[0]).toMatchObject({
      method: 'GET',
      url: `${BASE}/cmdb/webfilter/urlfilter/3`,
      params: { start: 0, count: 50 },
    });
    expect(sent[1]).toMatchObject({
      url: `${BASE}/cmdb/webfilter/urlfilter`,
      params: { count: 100 },
    });
  });

  it('accepts the same table ids as blockUrl, so 0 (the FortiOS next-free-id marker) is refused', () => {
    expectInputs('listUrlFilterEntries', [
      [{}, true],
      [{ urlFilterId: 1 }, true],
      [{ urlFilterId: 0 }, false],
      [{ urlFilterId: 'one' }, false],
      [{ count: 1001 }, false],
    ]);
  });
});
