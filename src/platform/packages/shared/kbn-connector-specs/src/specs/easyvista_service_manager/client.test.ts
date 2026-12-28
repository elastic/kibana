/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { easyvistaRequest, ticketPath, toTicketActionRef, toTicketRef } from './client';
import { API, httpError, makeCtx } from './test_helpers';

describe('EasyVista client', () => {
  it.each([
    ['https://ev.example.com', '50004', 'https://ev.example.com/api/v1/50004/requests'],
    [
      'https://ev.example.com:8443/index.php?x=1',
      '00042',
      'https://ev.example.com:8443/api/v1/00042/requests',
    ],
  ])('calls the API of %s, account %s', async (url, accountId, expected) => {
    const { ctx, calls } = makeCtx(() => ({ records: [] }), { url, accountId });
    await expect(easyvistaRequest(ctx, { method: 'GET', path: '/requests' })).resolves.toEqual({
      records: [],
    });
    expect(calls.map(({ method, url: sent }) => [method, sent])).toEqual([['GET', expected]]);
  });

  it('sends the parameters and the body it is given', async () => {
    const { ctx, calls } = makeCtx();
    const params = { append: true };
    const data = { description: 'Second line' };
    await easyvistaRequest(ctx, { method: 'PUT', path: '/requests/I161019_000003', params, data });
    expect(calls).toEqual([{ method: 'PUT', url: `${API}/requests/I161019_000003`, params, data }]);
  });

  it('puts the ticket number in one path segment', () => {
    expect(ticketPath('I161019_000003')).toBe('/requests/I161019_000003');
    expect(ticketPath('a/b?c')).toBe('/requests/a%2Fb%3Fc');
  });

  it.each([
    [401, { error: 'Invalid Login / Password' }, 'Invalid Login / Password'],
    [404, { error: 'Resource not found' }, 'Resource not found'],
    [
      590,
      { error: 'The request is already suspended. Operation aborted.' },
      'The request is already suspended. Operation aborted.',
    ],
    [590, { message: '{"error":"Unknown catalog"}' }, '{"error":"Unknown catalog"}'],
    [400, { error: 'x'.repeat(600) }, 'x'.repeat(500)],
  ])('throws a %s once, with the EasyVista message', async (status, data, message) => {
    const error = httpError(status, data);
    const { ctx, calls } = makeCtx(() => {
      throw error;
    });
    await expect(
      easyvistaRequest(ctx, { method: 'POST', path: '/requests', data: {} })
    ).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}: ${message}`);
    expect(error.response?.status).toBe(status);
    expect(calls).toHaveLength(1);
  });

  it.each([httpError(502, '<html>Bad gateway</html>'), new Error('timeout of 60000ms exceeded')])(
    'leaves an error without an EasyVista message unchanged',
    async (error) => {
      const { message } = error;
      const { ctx } = makeCtx(() => {
        throw error;
      });
      await expect(easyvistaRequest(ctx, { method: 'GET', path: '/requests' })).rejects.toBe(error);
      expect(error.message).toBe(message);
    }
  );

  it('reads the ticket number from the link', () => {
    const href = `${API}/requests/I161019_000003`;
    expect(toTicketRef({ HREF: href })).toEqual({ ticketNumber: 'I161019_000003', href });
  });

  it.each([
    ['<html>Login</html>'],
    [''],
    [null],
    [{}],
    [{ HREF: '' }],
    [{ error: 'Nothing was created' }],
  ])('does not take %j for a confirmed change', (data) => {
    expect(() => toTicketRef(data)).toThrow(/^EasyVista did not return the ticket link/);
  });

  it.each([
    [201, { HREF: `${API}/actions/I191213_000001` }, `${API}/actions/I191213_000001`],
    [200, { HREF: `${API}/actions/I191213_000001` }, `${API}/actions/I191213_000001`],
    [201, {}, undefined],
    [201, '', undefined],
    [201, null, undefined],
  ])('takes a %s with %j for a created action', (status, data, href) => {
    expect(toTicketActionRef('I161019_000003', { status, data })).toEqual({
      ticketNumber: 'I161019_000003',
      href,
    });
  });

  it.each([
    [200, '<html>Login</html>', ''],
    [200, {}, ''],
    [201, { error: 'Nothing was created' }, ' Nothing was created'],
  ])('does not take a %s with %j for a created action', (status, data, reason) => {
    expect(() => toTicketActionRef('I161019_000003', { status, data })).toThrow(
      new Error(
        `EasyVista did not confirm that it created the action. Look at the ticket in EasyVista before trying again.${reason}`
      )
    );
  });

  it('says what to do when EasyVista gives no link, and the reason it gives', () => {
    const message =
      'EasyVista did not return the ticket link, so the change is not confirmed. Look for the ticket before trying again.';
    expect(() => toTicketRef({})).toThrow(new Error(message));
    expect(() => toTicketRef({ error: 'Nothing was created' })).toThrow(
      new Error(`${message} Nothing was created`)
    );
  });
});
