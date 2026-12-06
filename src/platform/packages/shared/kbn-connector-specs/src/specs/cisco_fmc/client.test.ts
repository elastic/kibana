/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { fmcRequest, withoutLinks } from './client';
import {
  API,
  ORIGIN,
  OTHER_DOMAIN,
  ctx,
  httpError,
  mockClient,
  ok,
  sent,
  tokenResponse,
} from './test_helpers';

const MINUTE = 60 * 1000;
const read = (context: ActionContext = ctx) =>
  fmcRequest(context, { action: 'listDevices', method: 'GET', path: '/devices/devicerecords' });

describe('Cisco FMC session', () => {
  afterEach(() => jest.useRealTimers());

  it('signs in at generatetoken and sends the access token and the login domain', async () => {
    mockClient.request.mockResolvedValue(ok({ items: [] }));
    await read();
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.post).toHaveBeenCalledWith(
      `${ORIGIN}/api/fmc_platform/v1/auth/generatetoken`
    );
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/devices/devicerecords`,
      params: undefined,
      data: undefined,
      headers: { 'X-auth-access-token': 'access-1' },
    });
  });

  it('reads the session headers case-insensitively', async () => {
    mockClient.post.mockResolvedValue({
      data: '',
      headers: { 'X-Auth-Access-Token': 'access-9', DOMAIN_UUID: OTHER_DOMAIN },
    });
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    expect(sent().url).toContain(`/domain/${OTHER_DOMAIN}/`);
    expect(sent().headers).toEqual({ 'X-auth-access-token': 'access-9' });
  });

  it('reuses the cached session within 25 minutes', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    await read();
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });

  it('keeps a separate session per credential', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    await read({ ...ctx, secrets: { ...ctx.secrets, password: 'other' } } as ActionContext);
    expect(mockClient.post).toHaveBeenCalledTimes(2);
  });

  it('refreshes an access token older than 25 minutes with both tokens', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    mockClient.post.mockResolvedValueOnce(tokenResponse('access-2', null));
    jest.setSystemTime(Date.now() + 26 * MINUTE);
    await read();
    expect(mockClient.post).toHaveBeenLastCalledWith(
      `${ORIGIN}/api/fmc_platform/v1/auth/refreshtoken`,
      undefined,
      {
        headers: {
          'X-auth-access-token': 'access-1',
          'X-auth-refresh-token': 'refresh-for-access-1',
        },
      }
    );
    expect(sent(1).headers).toEqual({ 'X-auth-access-token': 'access-2' });
    // The refresh answer has no domain header: the domain of the sign-in is kept.
    expect(sent(1).url).toBe(`${API}/devices/devicerecords`);
  });

  it('signs in again after three refreshes', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    for (let i = 0; i < 4; i++) {
      jest.setSystemTime(Date.now() + 26 * MINUTE);
      await read();
    }
    const urls = mockClient.post.mock.calls.map(([url]) => url.split('/').pop());
    expect(urls).toEqual([
      'generatetoken',
      'refreshtoken',
      'refreshtoken',
      'refreshtoken',
      'generatetoken',
    ]);
  });

  it('signs in again when the refresh is rejected', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    mockClient.post.mockRejectedValueOnce(httpError(401));
    jest.setSystemTime(Date.now() + 26 * MINUTE);
    await read();
    expect(mockClient.post.mock.calls.map(([url]) => url.split('/').pop())).toEqual([
      'generatetoken',
      'refreshtoken',
      'generatetoken',
    ]);
  });

  it('sends a GET once more after a 401 and a new sign-in', async () => {
    mockClient.post
      .mockResolvedValueOnce(tokenResponse('access-1'))
      .mockResolvedValueOnce(tokenResponse('access-2'));
    mockClient.request.mockRejectedValueOnce(httpError(401)).mockResolvedValueOnce(ok({ a: 1 }));
    await expect(read()).resolves.toEqual({ a: 1 });
    expect(mockClient.request).toHaveBeenCalledTimes(2);
    expect(sent(1).headers).toEqual({ 'X-auth-access-token': 'access-2' });
  });

  it('throws the second 401 of a GET without a third request', async () => {
    mockClient.request.mockRejectedValue(httpError(401));
    await expect(read()).rejects.toMatchObject({ response: { status: 401 } });
    expect(mockClient.request).toHaveBeenCalledTimes(2);
  });

  it('never repeats a write after a 401, and signs in again on the next call', async () => {
    mockClient.request.mockRejectedValueOnce(httpError(401)).mockResolvedValue(ok({}));
    await expect(
      fmcRequest(ctx, { action: 'createNetworkObject', method: 'POST', path: '/object/hosts' })
    ).rejects.toMatchObject({ response: { status: 401 } });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    await read();
    expect(mockClient.post).toHaveBeenCalledTimes(2);
  });

  it('throws other statuses at once, with no retry', async () => {
    mockClient.request.mockRejectedValue(httpError(429));
    await expect(read()).rejects.toMatchObject({ response: { status: 429 } });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('fails with the action name when the sign-in returns no domain and none is given', async () => {
    mockClient.post.mockResolvedValue(tokenResponse('access-1', null));
    await expect(read()).rejects.toThrow(
      'listDevices: the FMC sign-in returned no DOMAIN_UUID header; pass domainUUID.'
    );
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it('uses the domainUUID input instead of the sign-in domain', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await fmcRequest(ctx, {
      action: 'listDevices',
      method: 'GET',
      path: '/devices/devicerecords',
      domainUUID: OTHER_DOMAIN,
    });
    expect(sent().url).toBe(
      `${ORIGIN}/api/fmc_config/v1/domain/${OTHER_DOMAIN}/devices/devicerecords`
    );
  });

  it('fails when the sign-in returns no access token', async () => {
    mockClient.post.mockResolvedValue({ data: '', headers: {} });
    await expect(read()).rejects.toThrow(
      'Cisco FMC sign-in returned no X-auth-access-token header.'
    );
  });

  it('fails before any request when the FMC URL is missing', async () => {
    await expect(read({ ...ctx, config: {} } as ActionContext)).rejects.toThrow(
      'Cisco FMC connector needs the FMC URL (config url), for example https://fmc.example.com.'
    );
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('throws the sign-in error with its status', async () => {
    mockClient.post.mockRejectedValue(httpError(401));
    await expect(read()).rejects.toMatchObject({ response: { status: 401 } });
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'The object name elastic-soar-test-host already exists.'],
    [400, 'LogEnd is not supported for BLOCK Action.'],
    [500, 'NBIException: There are no devices for deployment..'],
  ])(
    'puts the status %s and the FMC description %s into the error message',
    async (status, text) => {
      mockClient.request.mockRejectedValue(
        httpError(status, { error: { category: 'FRAMEWORK', messages: [{ description: text }] } })
      );
      await expect(read()).rejects.toMatchObject({
        message: `Cisco FMC listDevices failed (status ${status}): ${text}`,
        response: { status },
      });
    }
  );

  it('joins several descriptions and bounds the message length', async () => {
    mockClient.request.mockRejectedValue(
      httpError(400, {
        error: { messages: [{ description: 'first' }, { description: 'x'.repeat(500) }] },
      })
    );
    await expect(read()).rejects.toMatchObject({
      message: `Cisco FMC listDevices failed (status 400): first; ${'x'.repeat(300 - 'first; '.length)}`,
    });
  });

  it('keeps the status and the response headers on error.response', async () => {
    mockClient.request.mockRejectedValue(
      Object.assign(httpError(429), {
        response: { status: 429, headers: { 'retry-after': '7' }, data: {} },
      })
    );
    await expect(read()).rejects.toMatchObject({
      response: { status: 429, headers: { 'retry-after': '7' } },
    });
  });

  it('names the status when FMC sends no description', async () => {
    mockClient.request.mockRejectedValue(httpError(404, '<html>not json</html>'));
    await expect(read()).rejects.toThrow(
      'Cisco FMC listDevices failed (status 404): FMC returned no error description'
    );
  });

  it('puts the FMC description of a failed sign-in into the error message', async () => {
    mockClient.post.mockRejectedValue(
      httpError(401, { error: { messages: [{ description: 'User authentication failed.' }] } })
    );
    await expect(read()).rejects.toMatchObject({
      message: 'Cisco FMC listDevices failed (status 401): User authentication failed.',
      response: { status: 401 },
    });
  });

  it('keeps the message of a failure without a response', async () => {
    mockClient.request.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(read()).rejects.toThrow('connect ECONNREFUSED');
  });
});

describe('withoutLinks', () => {
  it('removes links at every level, also inside arrays', () => {
    expect(
      withoutLinks({
        id: 'p',
        links: { self: 'https://fmc.example.com/p' },
        rules: { refType: 'list', links: { self: 'https://fmc.example.com/r' } },
        metadata: { task: { id: 't', links: { self: 'https://fmc.example.com/t' } } },
        items: [{ id: 'i', links: {} }],
      })
    ).toEqual({
      id: 'p',
      rules: { refType: 'list' },
      metadata: { task: { id: 't' } },
      items: [{ id: 'i' }],
    });
  });
});
