/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { idiraRequest, isSecureApiUrl, isSecureTokenUrl } from './client';
import { API_URL, BASE, createContext, httpError } from './test_helpers';

const GET = { method: 'GET', path: '/Accounts/12_3' } as const;

describe('Idira PAM SaaS client', () => {
  describe('isSecureApiUrl', () => {
    it.each([
      ['https://acme.privilegecloud.cyberark.cloud', true],
      ['https://acme.privilegecloud.cyberark.com', true],
      ['https://ACME.PrivilegeCloud.CyberArk.Cloud:443', true],
      ['http://acme.privilegecloud.cyberark.cloud', false],
      ['http://localhost:18080', false],
      ['http://127.0.0.1:18080', false],
      ['https://privilegecloud.cyberark.cloud', false],
      ['https://acme.privilegecloud.cyberark.cloud.evil.example.com', false],
      ['https://evilprivilegecloud.cyberark.cloud', false],
      ['https://acme.privilegecloud.cyberark.cloud@evil.example.com', false],
      ['https://abc1234.id.cyberark.cloud', false],
      // Not a URL: left to the URL schema, which rejects it with its own message.
      ['not a url', true],
    ])('%s -> %s', (url, expected) => {
      expect(isSecureApiUrl(url)).toBe(expected);
    });
  });

  describe('isSecureTokenUrl', () => {
    it.each([
      ['https://abc1234.id.cyberark.cloud/oauth2/platformtoken', true],
      ['http://abc1234.id.cyberark.cloud/oauth2/platformtoken', false],
      ['https://localhost:18080/oauth2/platformtoken', false],
      ['https://id.cyberark.cloud/oauth2/platformtoken', false],
      ['https://abc1234.id.cyberark.cloud.evil.example.com/oauth2/platformtoken', false],
      ['https://acme.privilegecloud.cyberark.cloud/oauth2/platformtoken', false],
      ['not a url', true],
    ])('%s -> %s', (url, expected) => {
      expect(isSecureTokenUrl(url)).toBe(expected);
    });
  });

  describe('idiraRequest', () => {
    it.each(['', '/', '/PasswordVault', '/PasswordVault/API/', '/?tenant=acme', '/#portal'])(
      'calls /PasswordVault/API on the tenant address when the URL ends with %j',
      async (suffix) => {
        const { ctx, request } = createContext();
        request.mockResolvedValue({ status: 200, data: { id: '12_3' } });

        await expect(
          idiraRequest({ ...ctx, config: { apiUrl: `${API_URL}${suffix}` } }, GET)
        ).resolves.toEqual({ id: '12_3' });
        // No timeout: the configured Actions timeout applies.
        expect(request.mock.calls).toEqual([
          [{ method: 'GET', url: `${BASE}/Accounts/12_3`, maxRedirects: 0 }],
        ]);
      }
    );

    it.each([
      ['ErrorMessage', { ErrorCode: 'PASWS001E', ErrorMessage: 'Invalid request' }],
      ['Message', { Message: 'Invalid request' }],
    ])('keeps the HTTP error and adds the vendor %s', async (_field, data) => {
      const { ctx, request } = createContext();
      const failure = httpError(404, data);
      request.mockRejectedValue(failure);

      await expect(idiraRequest(ctx, GET)).rejects.toBe(failure);
      expect(failure.message).toBe('Request failed with status code 404: Invalid request');
    });

    it.each([
      ['an answer without vendor text', httpError(502, '<html>Bad gateway</html>')],
      ['an answer without a body', httpError(502, null)],
      ['a network failure', new Error('connect ECONNREFUSED')],
    ])('rethrows %s as it is', async (_name, failure) => {
      const { ctx, request } = createContext();
      const { message } = failure;
      request.mockRejectedValue(failure);

      await expect(idiraRequest(ctx, GET)).rejects.toBe(failure);
      expect(failure.message).toBe(message);
    });

    it('sends a rate-limited request once and keeps the Retry-After header for the framework', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(429, {}, { 'retry-after': '30' }));

      await expect(idiraRequest(ctx, GET)).rejects.toMatchObject({
        response: { status: 429, headers: { 'retry-after': '30' } },
      });
      expect(request).toHaveBeenCalledTimes(1);
    });
  });
});
