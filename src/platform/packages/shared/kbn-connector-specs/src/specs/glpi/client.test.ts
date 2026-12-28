/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { glpiRequest, ticketPath, TICKETS_PATH } from './client';
import { httpError, makeCtx } from './test_helpers';

describe('GLPI client', () => {
  it.each([
    ['https://glpi.example.com', 'https://glpi.example.com/api.php/v2/Assistance/Ticket'],
    ['https://glpi.example.com/', 'https://glpi.example.com/api.php/v2/Assistance/Ticket'],
    [
      'https://example.com:8443/glpi/',
      'https://example.com:8443/glpi/api.php/v2/Assistance/Ticket',
    ],
  ])('calls the v2 API of %s', async (url, expected) => {
    const request = jest.fn().mockResolvedValue({ status: 200, data: [] });
    await glpiRequest(makeCtx(request, url), {
      method: 'GET',
      path: TICKETS_PATH,
      params: { limit: 1 },
    });
    // No headers: GLPI answers 400 to a GET with a JSON content type and no body.
    expect(request.mock.calls).toEqual([
      [{ method: 'GET', url: expected, params: { limit: 1 }, maxRedirects: 0 }],
    ]);
  });

  it('builds the path of a ticket', () => {
    expect(ticketPath(42)).toBe('/Assistance/Ticket/42');
    expect(ticketPath(42, '/Timeline/Followup')).toBe('/Assistance/Ticket/42/Timeline/Followup');
  });

  it.each([
    [404, { status: 'ERROR_ITEM_NOT_FOUND', title: 'Not found', detail: null }, ': Not found'],
    [
      400,
      { title: 'Invalid OAuth token', detail: 'Access token has been revoked' },
      ': Invalid OAuth token; Access token has been revoked',
    ],
    [
      400,
      { title: 'RSQL query has invalid filters', detail: { 'status.id': 'Unknown operator' } },
      ': RSQL query has invalid filters',
    ],
    [
      500,
      {
        title: 'Failed to create item(s)',
        detail: null,
        additional_messages: [{ priority: 'error', message: 'The item is already solved' }],
      },
      ': Failed to create item(s); The item is already solved',
    ],
    [500, '', ''],
    [502, '<html>Bad gateway</html>', ''],
  ])('rethrows the same %s error with what GLPI says', async (status, data, suffix) => {
    const error = httpError(status, data);
    const request = jest.fn().mockRejectedValue(error);
    await expect(
      glpiRequest(makeCtx(request), { method: 'GET', path: ticketPath(42) })
    ).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}${suffix}`);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(['<html>Sign in</html>', '', null])('refuses the answer %j', async (data) => {
    const request = jest.fn().mockResolvedValue({ status: 200, data });
    await expect(
      glpiRequest(makeCtx(request), { method: 'POST', path: TICKETS_PATH, data: {} })
    ).rejects.toThrow('GLPI did not return an API response');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rethrows an error without a response unchanged', async () => {
    const error = new Error('connect ECONNREFUSED');
    await expect(
      glpiRequest(makeCtx(jest.fn().mockRejectedValue(error)), {
        method: 'GET',
        path: TICKETS_PATH,
      })
    ).rejects.toBe(error);
    expect(error.message).toBe('connect ECONNREFUSED');
  });
});
