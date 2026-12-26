/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pageOf, smcRequest } from './client';
import { API_URL, answer, httpError, mockCtx } from './test_helpers';

const read = { method: 'GET', path: '/deployment' } as const;

describe('smcRequest', () => {
  it.each([
    ['https://smc.example.com', 'https://smc.example.com'],
    ['https://smc.example.com:8443/admin/?x=1', 'https://smc.example.com:8443'],
    ['https://[2001:db8::1]:8443', 'https://[2001:db8::1]:8443'],
  ])('keeps only the origin of %s', async (apiUrl, origin) => {
    const request = jest.fn().mockResolvedValue(answer({}));
    await smcRequest(mockCtx(request, { apiUrl }), read);
    expect(request.mock.calls[0][0].url).toBe(`${origin}/papi/v1/deployment`);
  });

  it('sends one request with the body it is given and returns the result', async () => {
    const request = jest.fn().mockResolvedValue(answer({ revision: '00042' }));
    const data = { firewalls: ['fw-paris'] };
    await expect(
      smcRequest(mockCtx(request), { method: 'POST', path: '/deployment', data })
    ).resolves.toEqual({ revision: '00042' });
    expect(request.mock.calls).toEqual([
      [{ method: 'POST', url: `${API_URL}/deployment`, data, maxRedirects: 0 }],
    ]);
  });

  it('returns an empty object when SMC confirms a write without a result', async () => {
    const request = jest.fn().mockResolvedValue(answer());
    await expect(smcRequest(mockCtx(request), read)).resolves.toEqual({});
  });

  it.each([
    ['a proxy page', '<html>Login</html>', /not with an SMC API response/],
    ['another API', {}, /not with an SMC API response/],
    [
      'an SMC failure',
      { success: false, errors: [{ message: 'Object not found', code: 'ENOTFOUND' }] },
      /^SMC answered HTTP 200 with an error: Object not found \(ENOTFOUND\)$/,
    ],
    [
      'an SMC failure without a code',
      { success: false, errors: [{ message: 'First' }, { message: 'Second' }] },
      /^SMC answered HTTP 200 with an error: First, Second$/,
    ],
  ])('fails when the 200 answer is %s', async (_label, data, message) => {
    const ctx = mockCtx(jest.fn().mockResolvedValue({ status: 200, data }));
    await expect(smcRequest(ctx, read)).rejects.toThrow(message);
  });

  it('keeps the HTTP error and adds the SMC message', async () => {
    const error = httpError(403, {
      success: false,
      errors: [{ message: 'Insufficient rights', code: 'EPERM' }],
    });
    const request = jest.fn().mockRejectedValue(error);
    await expect(smcRequest(mockCtx(request), read)).rejects.toBe(error);
    expect(error.message).toBe('Request failed with status code 403: Insufficient rights (EPERM)');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('adds at most 500 characters of the SMC message', async () => {
    const error = httpError(500, { success: false, errors: [{ message: 'x'.repeat(600) }] });
    await expect(smcRequest(mockCtx(jest.fn().mockRejectedValue(error)), read)).rejects.toThrow(
      new Error(`Request failed with status code 500: ${'x'.repeat(500)}`)
    );
  });

  it.each([
    ['without an SMC body', httpError(502, '<html>Bad gateway</html>')],
    ['with the errors of another API', httpError(401, { errors: 'Not found' })],
    ['with errors that have no message', httpError(401, { errors: ['Not found', null] })],
    ['without a response', new Error('socket hang up')],
  ])('leaves an error %s unchanged', async (_label, error) => {
    const { message } = error;
    await expect(smcRequest(mockCtx(jest.fn().mockRejectedValue(error)), read)).rejects.toThrow(
      new Error(message)
    );
  });
});

describe('pageOf', () => {
  const items = Array.from({ length: 30 }, (_value, index) => index);

  it.each([
    ['25 items by default', {}, 0, 25, true],
    ['the last page', { offset: 25 }, 25, 30, false],
    ['a page that ends on the last item', { limit: 10, offset: 20 }, 20, 30, false],
    ['nothing after the end', { offset: 40 }, 30, 30, false],
  ])('returns %s', (_label, page, start, end, truncated) => {
    expect(pageOf(items, page)).toEqual({ total: 30, truncated, items: items.slice(start, end) });
  });
});
