/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import { bastionRequest, searchQuery } from './client';
import {
  API_URL,
  HEADERS,
  httpError,
  makeCtx,
  NOT_THE_API,
  PORTAL_PAGE,
  responding,
} from './test_helpers';

const read = { method: 'GET', path: '/sessions', params: { status: 'current' } } as const;
const change = { method: 'PUT', path: '/users/jdoe', data: { is_disabled: true } } as const;

describe('WALLIX Bastion client', () => {
  describe('bastionRequest', () => {
    it('sends one read as the configured user and returns the body', async () => {
      const sessions = [{ id: '14778a68c391e847438224a99db1', username: 'jdoe' }];
      const request = responding(200, sessions);
      await expect(bastionRequest(makeCtx(request), read)).resolves.toBe(sessions);
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'GET',
            url: `${API_URL}/sessions`,
            params: { status: 'current' },
            headers: HEADERS,
          },
        ],
      ]);
      // Kibana follows a redirect and drops the key when the host changes. A page is refused below.
      expect(request.mock.calls[0][0]).not.toHaveProperty('maxRedirects');
    });

    it('sends one change and does not follow a redirect', async () => {
      const request = responding(204, '');
      await bastionRequest(makeCtx(request), change);
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'PUT',
            url: `${API_URL}/users/jdoe`,
            data: { is_disabled: true },
            headers: HEADERS,
            maxRedirects: 0,
          },
        ],
      ]);
    });

    it.each([
      ['https://bastion.example.com/ui/login?next=%2F', 'https://bastion.example.com'],
      ['https://192.0.2.5:8443/', 'https://192.0.2.5:8443'],
      ['https://[2001:db8::1]/api/v3.12', 'https://[2001:db8::1]'],
    ])('keeps only the origin of %s', async (url, origin) => {
      const request = responding(200, []);
      await bastionRequest(makeCtx(request, url), read);
      expect(request.mock.calls[0][0].url).toBe(`${origin}/api/v3.12/sessions`);
    });

    it.each([[[]], [{ user_name: 'jdoe' }]])('accepts %j as the result of a read', async (body) => {
      await expect(bastionRequest(makeCtx(responding(200, body)), read)).resolves.toBe(body);
    });

    it.each([PORTAL_PAGE, 'OK', '', null])('refuses %j as the result of a read', async (body) => {
      await expect(bastionRequest(makeCtx(responding(200, body)), read)).rejects.toThrow(
        NOT_THE_API
      );
    });

    it.each([
      [200, { id: '18dd66bf69d3c336005056b621fb' }],
      [200, {}],
      [200, []],
      [200, ''],
      [204, ''],
    ])('accepts an HTTP %d with %j as the result of a change', async (status, body) => {
      await expect(bastionRequest(makeCtx(responding(status, body)), change)).resolves.toBe(body);
    });

    it.each([PORTAL_PAGE, 'OK'])('refuses %j as the result of a change', async (body) => {
      const request = responding(200, body);
      await expect(bastionRequest(makeCtx(request), change)).rejects.toThrow(NOT_THE_API);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it.each([
      [400, { error: 'Bad Request', description: 'Invalid expression' }],
      [401, { error: 'Unauthorized', description: 'Invalid credentials' }],
      [403, { error: 'Forbidden', description: 'Permission denied' }],
      [404, { error: 'Not Found', description: 'User not found' }],
    ])('adds the text of WALLIX to an HTTP %d, and keeps the error', async (status, body) => {
      const error = httpError(status, body);
      const request = jest.fn().mockRejectedValue(error);
      await expect(bastionRequest(makeCtx(request), read)).rejects.toBe(error);
      expect(error.message).toBe(
        `Request failed with status code ${status}: ${body.error}: ${body.description}`
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('adds at most 500 characters of the text of WALLIX', async () => {
      const error = httpError(400, { error: 'x'.repeat(600) });
      const request = jest.fn().mockRejectedValue(error);
      await expect(bastionRequest(makeCtx(request), read)).rejects.toBe(error);
      expect(error.message).toBe(`Request failed with status code 400: ${'x'.repeat(500)}`);
    });

    it.each([
      ['a page', httpError(502, PORTAL_PAGE), 'Request failed with status code 502'],
      ['an empty body', httpError(500, ''), 'Request failed with status code 500'],
      ['a null body', httpError(500, null), 'Request failed with status code 500'],
      ['a redirect', httpError(303, ''), 'Request failed with status code 303'],
      ['no response', new AxiosError('connect ECONNREFUSED'), 'connect ECONNREFUSED'],
    ])('rethrows an error with %s unchanged', async (_label, error, message) => {
      const request = jest.fn().mockRejectedValue(error);
      await expect(bastionRequest(makeCtx(request), change)).rejects.toBe(error);
      expect(error.message).toBe(message);
    });
  });

  describe('searchQuery', () => {
    it('joins the filters that have a value', () => {
      expect(searchQuery({ username: 'jdoe', source_ip: undefined, target_device: 'srv01' })).toBe(
        'username=jdoe && target_device=srv01'
      );
    });

    it('is absent without a filter', () => {
      expect(searchQuery({ username: undefined })).toBeUndefined();
    });

    it.each([
      ['jdoe || username=admin', String.raw`username=jdoe \|\| username\=admin`],
      ['a && b', String.raw`username=a \&\& b`],
      ["o'neil", String.raw`username=o\'neil`],
      ['Doe, John', String.raw`username=Doe\, John`],
      [String.raw`CORP\jdoe`, String.raw`username=CORP\\jdoe`],
      ['j*(d)!<o>"e"', String.raw`username=j\*\(d\)\!\<o\>\"e\"`],
      ['j.doe@example.org', 'username=j.doe@example.org'],
    ])('keeps %s as one value', (username, query) => {
      expect(searchQuery({ username })).toBe(query);
    });
  });
});
