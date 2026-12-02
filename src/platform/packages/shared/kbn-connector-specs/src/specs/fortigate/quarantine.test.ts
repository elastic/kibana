/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BASE, expectInputs, mockCtx, okResponse, runAction, sentRequests } from './test_helpers';

const IP = '203.0.113.10';

describe('banIp', () => {
  it('posts the addresses and the expiry to add_users and says the ban is volatile', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ results: [] })) });
    const result = await runAction('banIp', ctx, {
      ipAddresses: [IP, '2001:db8::1'],
      expiry: 3600,
      vdom: 'root',
    });
    expect(sentRequests(ctx)).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${BASE}/monitor/user/banned/add_users`,
        params: { vdom: 'root' },
        data: { ip_addresses: [IP, '2001:db8::1'], expiry: 3600 },
      }),
    ]);
    expect(result).toMatchObject({ banned: [IP, '2001:db8::1'], count: 2, expiry: 3600 });
    expect(String(result.note)).toMatch(/lost on a reboot/);
  });

  it('sends no expiry key when none is given and reports 0', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse()) });
    const result = await runAction('banIp', ctx, { ipAddresses: [IP] });
    expect(sentRequests(ctx)[0].data).toEqual({ ip_addresses: [IP] });
    expect(result.expiry).toBe(0);
  });

  it('checks the inputs', () => {
    expectInputs('banIp', [
      [{ ipAddresses: [IP] }, true],
      [{}, false],
      [{ ipAddresses: [] }, false],
      [{ ipAddresses: ['0.0.0.0'] }, false],
      [{ ipAddresses: ['203.0.113.0/24'] }, false],
      [{ ipAddresses: Array.from({ length: 101 }, (_, i) => `198.51.100.${i % 250}`) }, false],
      [{ ipAddresses: [IP], expiry: 'soon' }, false],
    ]);
  });
});

describe('unbanIp', () => {
  it('posts exactly the requested addresses to clear_users', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ results: [] })) });
    const result = await runAction('unbanIp', ctx, { ipAddresses: [IP] });
    expect(sentRequests(ctx)).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${BASE}/monitor/user/banned/clear_users`,
        data: { ip_addresses: [IP] },
      }),
    ]);
    expect(result).toMatchObject({ requested: [IP], count: 1 });
  });

  it('refuses an empty list, so the whole ban list cannot be cleared', () => {
    expectInputs('unbanIp', [
      [{ ipAddresses: [IP] }, true],
      [{}, false],
      [{ ipAddresses: [] }, false],
    ]);
  });
});

describe('listBannedIps', () => {
  it('reads the ban list of a virtual domain and passes entries through unchanged', async () => {
    const entry = { some_unknown_key: IP, extra: { nested: true } };
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ results: [entry] })) });
    const result = await runAction('listBannedIps', ctx, { vdom: 'root' });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: `${BASE}/monitor/user/banned`,
      params: { vdom: 'root' },
    });
    expect(result).toMatchObject({
      results: [entry],
      count: 1,
      matchedCount: 1,
      limitReached: false,
    });
  });

  it('returns at most count entries and reports the cut', async () => {
    const entries = Array.from({ length: 150 }, (_, i) => ({ ip: `198.51.100.${i}` }));
    const request = jest.fn().mockResolvedValue(okResponse({ results: entries }));
    const byDefault = await runAction('listBannedIps', mockCtx({ request }), {});
    expect(byDefault).toMatchObject({ count: 100, matchedCount: 150, limitReached: true });
    const capped = await runAction('listBannedIps', mockCtx({ request }), { count: 2 });
    expect(capped).toMatchObject({
      results: entries.slice(0, 2),
      count: 2,
      matchedCount: 150,
      limitReached: true,
    });
    expect(request.mock.calls.every(([req]) => req.params?.count === undefined)).toBe(true);
  });

  it('pages past the first entries with start and nextStart', async () => {
    const entries = Array.from({ length: 150 }, (_, i) => ({ ip: `198.51.100.${i}` }));
    const request = jest.fn().mockResolvedValue(okResponse({ results: entries }));
    const first = await runAction('listBannedIps', mockCtx({ request }), {});
    expect(first).toMatchObject({ count: 100, nextStart: 100, limitReached: true });
    const second = await runAction('listBannedIps', mockCtx({ request }), {
      start: first.nextStart as number,
    });
    expect(second).toMatchObject({
      results: entries.slice(100),
      count: 50,
      matchedCount: 150,
      limitReached: false,
      nextStart: null,
    });
    const past = await runAction('listBannedIps', mockCtx({ request }), { start: 150 });
    expect(past).toMatchObject({ results: [], count: 0, limitReached: false, nextStart: null });
    // The unit sends its whole list; start is applied by the connector, never sent.
    expect(request.mock.calls.every(([req]) => req.params?.start === undefined)).toBe(true);
  });

  it('checks the inputs', () => {
    expectInputs('listBannedIps', [
      [{}, true],
      [{ count: 1000 }, true],
      [{ count: 1001 }, false],
      [{ count: 0 }, false],
      [{ start: 0 }, true],
      [{ start: -1 }, false],
      [{ start: 1.5 }, false],
      [{ vdom: 'x'.repeat(32) }, false],
    ]);
  });
});
