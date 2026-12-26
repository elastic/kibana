/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isNotBannedError, parseBanList, snsRequest } from './client';
import type { SnsRequest } from './client';
import { BAN_LIST_URL, envelope, httpError, mockCtx } from './test_helpers';

describe('snsRequest', () => {
  it.each([
    ['https://fw.example.com:8443', 'https://fw.example.com:8443'],
    ['https://fw.example.com:8443/admin/?x=1', 'https://fw.example.com:8443'],
    ['https://[2001:db8::1]:8443', 'https://[2001:db8::1]:8443'],
  ])('keeps only the origin of %s', async (apiUrl, origin) => {
    const request = jest
      .fn()
      .mockResolvedValue({ status: 200, data: envelope({ dynamic: [], static: [] }) });
    await snsRequest(mockCtx(request, { apiUrl }), { method: 'GET' });
    expect(request.mock.calls[0][0].url).toBe(`${origin}/papi/v1/banned-ip-list/addresses`);
  });

  it.each([
    ['2001:db8::10', '/2001:db8::10'],
    ['203.0.113.20-203.0.113.30', '/203.0.113.20-203.0.113.30'],
    ['a/../b?c#d', '/a%2F..%2Fb%3Fc%23d'],
    ['', '/'],
  ])('puts %s in one path segment', async (address, suffix) => {
    const request = jest.fn().mockResolvedValue({ status: 204, data: '' });
    await snsRequest(mockCtx(request), { method: 'DELETE', address });
    expect(request.mock.calls[0][0]).toEqual({
      method: 'DELETE',
      url: `${BAN_LIST_URL}${suffix}`,
      maxRedirects: 0,
    });
    expect(request.mock.calls[0][0]).not.toHaveProperty('data');
  });

  it('cannot be asked to write without an address', () => {
    // A type that let such a request through would make these assignments fail to compile.
    const allowsPut: { method: 'PUT'; data: { duration_s: number } } extends SnsRequest
      ? true
      : false = false;
    const allowsDelete: { method: 'DELETE' } extends SnsRequest ? true : false = false;
    expect([allowsPut, allowsDelete]).toEqual([false, false]);
  });

  it('sends the body it is given', async () => {
    const request = jest.fn().mockResolvedValue({ status: 201, data: envelope('Entry added.') });
    await snsRequest(mockCtx(request), {
      method: 'PUT',
      address: '203.0.113.10',
      data: { duration_s: 3600 },
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({
      method: 'PUT',
      url: `${BAN_LIST_URL}/203.0.113.10`,
      data: { duration_s: 3600 },
      maxRedirects: 0,
    });
  });

  it('returns the value of a successful answer', async () => {
    const value = { dynamic: [], static: [{ ip: '203.0.113.10' }] };
    const request = jest.fn().mockResolvedValue({ status: 200, data: envelope(value) });
    await expect(snsRequest(mockCtx(request), { method: 'GET' })).resolves.toEqual(value);
  });

  it('returns undefined for a 204 answer to a DELETE', async () => {
    const request = jest.fn().mockResolvedValue({ status: 204, data: '' });
    await expect(
      snsRequest(mockCtx(request), { method: 'DELETE', address: '203.0.113.10' })
    ).resolves.toBeUndefined();
  });

  it('fails on a 204 answer to a PUT', async () => {
    const request = jest.fn().mockResolvedValue({ status: 204, data: '' });
    await expect(
      snsRequest(mockCtx(request), {
        method: 'PUT',
        address: '203.0.113.10',
        data: { duration_s: 300 },
      })
    ).rejects.toThrow(/not with an SNS API response/);
  });

  it.each([
    [200, '<html>Login</html>', /not with an SNS API response/],
    [200, {}, /not with an SNS API response/],
    [
      201,
      { success: false, result: { code: 'EFAILED', message: 'Not done.' } },
      /Not done\. \(EFAILED\)/,
    ],
  ])('fails on a %s answer that is not a success', async (status, data, message) => {
    const ctx = mockCtx(jest.fn().mockResolvedValue({ status, data }));
    await expect(snsRequest(ctx, { method: 'GET' })).rejects.toThrow(message);
  });

  it.each([
    [
      401,
      'EINVALIDKEY',
      'Failed authentication: Incorrect format of the provided API key, or wrong key.',
    ],
    [
      403,
      'EINVALIDRIGHTS',
      'The current key does not have the required privileges for this operation.',
    ],
    [
      409,
      'ELIMITEXCEEDS',
      'The number of entries in the blacklist has reached the limit, can not add address(es) (max = 64).',
    ],
    [429, 'ETOOMANYREQUEST', 'The request frequency exceeds the limit.'],
  ])('keeps the HTTP error and adds the firewall message for %s', async (status, code, message) => {
    const error = httpError(
      status,
      { success: false, result: { code, message } },
      { 'retry-after': '5' }
    );
    const request = jest.fn().mockRejectedValue(error);
    await expect(snsRequest(mockCtx(request), { method: 'GET' })).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}: ${message} (${code})`);
    expect(error.response.headers['retry-after']).toBe('5');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('adds at most 500 characters of the firewall message', async () => {
    const error = httpError(500, {
      success: false,
      result: { code: 'EFAILED', message: 'x'.repeat(600) },
    });
    await expect(
      snsRequest(mockCtx(jest.fn().mockRejectedValue(error)), { method: 'GET' })
    ).rejects.toThrow(`Request failed with status code 500: ${'x'.repeat(500)} (EFAILED)`);
  });

  it('leaves an error without an SNS body unchanged', async () => {
    const error = httpError(502, '<html>Bad gateway</html>');
    await expect(
      snsRequest(mockCtx(jest.fn().mockRejectedValue(error)), { method: 'GET' })
    ).rejects.toThrow(/^Request failed with status code 502$/);
  });
});

describe('parseBanList', () => {
  it('normalises single addresses and ranges', () => {
    const end = '2024-12-31T23:50:00Z';
    expect(
      parseBanList({
        dynamic: [
          { ip: '203.0.113.10', duration_s: 3600, end },
          { start_ip: '203.0.113.20', end_ip: '203.0.113.30', duration_s: 60, end },
        ],
        static: [{ ip: '2001:db8::1' }, { start_ip: '198.51.100.1', end_ip: '198.51.100.9' }],
      })
    ).toEqual({
      dynamic: [
        { address: '203.0.113.10', durationSeconds: 3600, end },
        { address: '203.0.113.20-203.0.113.30', durationSeconds: 60, end },
      ],
      static: [{ address: '2001:db8::1' }, { address: '198.51.100.1-198.51.100.9' }],
    });
  });
});

describe('isNotBannedError', () => {
  it.each([
    [httpError(404, { success: false, result: { code: 'ENOTFOUND', message: 'x' } }), true],
    [httpError(404, '<html>Not found</html>'), false],
    [httpError(409, { success: false, result: { code: 'ENOTFOUND', message: 'x' } }), false],
    [new Error('socket hang up'), false],
  ])('recognises only the documented not-banned answer', (error, expected) => {
    expect(isNotBannedError(error)).toBe(expected);
  });
});
