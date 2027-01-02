/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import type { AxiosResponse } from 'axios';
import { apiField, opnsenseList, opnsenseRequest } from './client';
import { answering, API_URL, makeCtx, NOT_OPNSENSE, PORTAL_PAGE } from './test_helpers';

const aliasNames = { method: 'GET', path: '/firewall/alias_util/aliases' } as const;
const openStates = {
  method: 'POST',
  path: '/diagnostics/firewall/query_states',
  data: { searchPhrase: '192.0.2.1' },
} as const;

const httpError = (status: number, data: unknown) =>
  new AxiosError(`Request failed with status code ${status}`, undefined, undefined, undefined, {
    status,
    data,
  } as AxiosResponse);

describe('OPNsense client', () => {
  describe('opnsenseRequest', () => {
    it('sends one request to the API', async () => {
      const request = answering(['bogons', 'elastic_blocklist']);
      await expect(opnsenseRequest(makeCtx(request), aliasNames)).resolves.toEqual([
        'bogons',
        'elastic_blocklist',
      ]);
      expect(request.mock.calls).toEqual([
        [{ method: 'GET', url: `${API_URL}/firewall/alias_util/aliases` }],
      ]);
    });

    it.each([
      ['https://opnsense.example.com/', 'https://opnsense.example.com'],
      ['https://192.0.2.254:8443/ui/core/dashboard', 'https://192.0.2.254:8443'],
    ])('uses only the origin of %s', async (url, origin) => {
      const request = answering([]);
      await opnsenseRequest(makeCtx(request, url), aliasNames);
      expect(request.mock.calls[0][0].url).toBe(`${origin}/api/firewall/alias_util/aliases`);
    });

    it.each([PORTAL_PAGE, '', null])('refuses %j', async (body) => {
      await expect(opnsenseRequest(makeCtx(answering(body)), aliasNames)).rejects.toThrow(
        NOT_OPNSENSE
      );
    });

    // The errors of OPNsense 26.7.11, from ApiControllerBase.php and www/api.php in opnsense/core.
    it.each([
      [400, { status: 400, message: 'Invalid JSON syntax' }, 'Invalid JSON syntax'],
      [401, { status: 401, message: 'Authentication Failed' }, 'Authentication Failed'],
      [403, { status: 403, message: 'Forbidden' }, 'Forbidden'],
      [404, { errorMessage: 'Endpoint not found' }, 'Endpoint not found'],
      [
        500,
        {
          errorMessage: 'User kibana denied for write access (user-config-readonly set)',
          errorTitle: 'General access',
        },
        'User kibana denied for write access (user-config-readonly set)',
      ],
    ])(
      'adds the text of OPNsense to an HTTP %d, and keeps the error',
      async (status, body, text) => {
        const error = httpError(status, body);
        const request = jest.fn().mockRejectedValue(error);
        await expect(opnsenseRequest(makeCtx(request), aliasNames)).rejects.toBe(error);
        expect(error.message).toBe(`Request failed with status code ${status}: ${text}`);
        expect(request).toHaveBeenCalledTimes(1);
      }
    );

    it.each([
      ['a page', httpError(502, PORTAL_PAGE), 'Request failed with status code 502'],
      ['no answer', new AxiosError('connect ECONNREFUSED'), 'connect ECONNREFUSED'],
    ])('rethrows an error with %s unchanged', async (_label, error, message) => {
      const request = jest.fn().mockRejectedValue(error);
      await expect(opnsenseRequest(makeCtx(request), aliasNames)).rejects.toBe(error);
      expect(error.message).toBe(message);
    });
  });

  describe('opnsenseList', () => {
    it('posts the search, and returns the page', async () => {
      const page = { total: 1, rowCount: 50, current: 1, rows: [{ src_addr: '192.0.2.1' }] };
      const request = answering(page);
      await expect(opnsenseList(makeCtx(request), openStates)).resolves.toEqual(page);
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/diagnostics/firewall/query_states`,
            data: { searchPhrase: '192.0.2.1' },
          },
        ],
      ]);
    });

    it.each([PORTAL_PAGE, '', { status: 'ok' }])('refuses %j', async (body) => {
      await expect(opnsenseList(makeCtx(answering(body)), openStates)).rejects.toThrow(
        NOT_OPNSENSE
      );
    });
  });

  describe('apiField', () => {
    it('returns a field that OPNsense sent, even when it is empty', () => {
      expect(apiField('')).toBe('');
    });
    it('throws when the field is missing', () => {
      expect(() => apiField(undefined)).toThrow(NOT_OPNSENSE);
    });
  });
});
