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
import { centreonRequest, sendCommand, targetPath } from './client';
import {
  API_URL,
  commandSent,
  makeCtx,
  NOT_CENTREON,
  NOT_CONFIRMED,
  PORTAL_PAGE,
  responding,
} from './test_helpers';

const readServers = { method: 'GET', path: '/monitoring/servers', params: { limit: 20 } } as const;
const checkHost = {
  method: 'POST',
  path: '/monitoring/hosts/3/check',
  data: { is_forced: false },
} as const;
const EMPTY_PAGE = { result: [], meta: { page: 1, limit: 20, total: 0 } };

const httpError = (status: number, data: unknown) =>
  new AxiosError(`Request failed with status code ${status}`, undefined, undefined, undefined, {
    status,
    data,
  } as AxiosResponse);

describe('Centreon client', () => {
  describe('centreonRequest', () => {
    it('sends one request to the API and returns the body', async () => {
      const request = responding(200, EMPTY_PAGE);
      await expect(centreonRequest(makeCtx(request), readServers)).resolves.toEqual(EMPTY_PAGE);
      expect(request.mock.calls).toEqual([
        [{ method: 'GET', url: `${API_URL}/monitoring/servers`, params: { limit: 20 } }],
      ]);
    });

    it.each([
      ['https://centreon.example.com/centreon/', 'https://centreon.example.com/centreon'],
      ['https://192.0.2.5:8443/monitoring//', 'https://192.0.2.5:8443/monitoring'],
      ['https://acme.eu.centreon.cloud/acme', 'https://acme.eu.centreon.cloud/acme'],
    ])('keeps the folder of %s', async (url, base) => {
      const request = responding(200, EMPTY_PAGE);
      await centreonRequest(makeCtx(request, url), readServers);
      expect(request.mock.calls[0][0].url).toBe(`${base}/api/latest/monitoring/servers`);
    });

    // An address below the folder of Centreon responds 200 with the page of its web interface.
    it.each([PORTAL_PAGE, '', null, []])('refuses %j in place of a JSON object', async (body) => {
      const request = responding(200, body);
      await expect(centreonRequest(makeCtx(request), readServers)).rejects.toThrow(NOT_CENTREON);
    });

    // The errors that Centreon 26.10.3 returns.
    it.each([
      [401, { message: 'Invalid credentials.' }, 'Invalid credentials.'],
      [403, { code: 403, message: 'Access Denied.' }, 'Access Denied.'],
      [404, { code: 404, message: 'Host not found' }, 'Host not found'],
      [
        500,
        { code: 0, message: 'No acknowledgement found for this host' },
        'No acknowledgement found for this host',
      ],
    ])(
      'adds the text of Centreon to an HTTP %d, and keeps the error',
      async (status, body, text) => {
        const error = httpError(status, body);
        const request = jest.fn().mockRejectedValue(error);
        await expect(centreonRequest(makeCtx(request), readServers)).rejects.toBe(error);
        expect(error.message).toBe(`Request failed with status code ${status}: ${text}`);
        expect(request).toHaveBeenCalledTimes(1);
      }
    );

    // Centreon sends a 401 without a body when the contact lacks the right for the action.
    it.each([
      ['an empty body', httpError(401, ''), 'Request failed with status code 401'],
      ['a page', httpError(404, PORTAL_PAGE), 'Request failed with status code 404'],
      ['no response', new AxiosError('connect ECONNREFUSED'), 'connect ECONNREFUSED'],
    ])('rethrows an error with %s unchanged', async (_label, error, message) => {
      const request = jest.fn().mockRejectedValue(error);
      await expect(centreonRequest(makeCtx(request), readServers)).rejects.toBe(error);
      expect(error.message).toBe(message);
    });
  });

  describe('sendCommand', () => {
    it('sends one command, and says that Centreon accepted it', async () => {
      const request = commandSent();
      await expect(sendCommand(makeCtx(request), checkHost)).resolves.toEqual({ accepted: true });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/monitoring/hosts/3/check`,
            data: { is_forced: false },
          },
        ],
      ]);
    });

    // A portal responds with a page. A redirect can turn the change into a read, whose list is JSON.
    it.each([
      ['a page', 200, PORTAL_PAGE],
      ['a list', 200, EMPTY_PAGE],
      ['nothing', 200, ''],
      ['another success', 202, ''],
    ])('fails when the response is %s', async (_label, status, body) => {
      const request = responding(status, body);
      await expect(sendCommand(makeCtx(request), checkHost)).rejects.toThrow(NOT_CONFIRMED);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('adds the text of Centreon to a refused command', async () => {
      const error = httpError(404, { code: 0, message: 'Host not found' });
      const request = jest.fn().mockRejectedValue(error);
      await expect(sendCommand(makeCtx(request), checkHost)).rejects.toBe(error);
      expect(error.message).toBe('Request failed with status code 404: Host not found');
    });
  });

  describe('targetPath', () => {
    it.each([
      [{ hostId: 3, serviceId: null }, '/hosts/3'],
      [{ hostId: 3, serviceId: 5 }, '/hosts/3/services/5'],
    ])('names %j', (target, path) => {
      expect(targetPath(target)).toBe(path);
    });
  });
});
