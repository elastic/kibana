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
  DOMAIN,
  ORIGIN,
  OTHER_DOMAIN,
  ctx,
  domainsResponse,
  httpError,
  mockClient,
  ok,
  sent,
} from './test_helpers';

const read = (context: ActionContext = ctx, domainUUID?: string) =>
  fmcRequest(context, {
    action: 'listDevices',
    method: 'GET',
    path: '/devices/devicerecords',
    domainUUID,
  });

describe('Cisco FMC requests', () => {
  it('sends the request on the FMC origin with the Global domain and no auth header of its own', async () => {
    mockClient.request.mockResolvedValue(ok({ items: [] }));
    await read();
    expect(mockClient.get).toHaveBeenCalledWith(`${ORIGIN}/api/fmc_platform/v1/info/domain`);
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/devices/devicerecords`,
      params: undefined,
      data: undefined,
    });
  });

  it('uses the only domain of a user without Global', async () => {
    mockClient.get.mockResolvedValue(
      domainsResponse([{ uuid: OTHER_DOMAIN, name: 'Global/Branch' }])
    );
    mockClient.request.mockResolvedValue(ok({}));
    await read();
    expect(sent().url).toBe(
      `${ORIGIN}/api/fmc_config/v1/domain/${OTHER_DOMAIN}/devices/devicerecords`
    );
  });

  it('fails with the action name when the user has several domains and none is Global', async () => {
    mockClient.get.mockResolvedValue(
      domainsResponse([
        { uuid: DOMAIN, name: 'Global/A' },
        { uuid: OTHER_DOMAIN, name: 'Global/B' },
      ])
    );
    await expect(read()).rejects.toThrow(
      'listDevices: FMC lists 2 domains for this user and none is Global; pass domainUUID.'
    );
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it('uses the domainUUID input without reading the domains', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await read(ctx, OTHER_DOMAIN);
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(sent().url).toBe(
      `${ORIGIN}/api/fmc_config/v1/domain/${OTHER_DOMAIN}/devices/devicerecords`
    );
  });

  it('sends a platform path without a domain', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await fmcRequest(ctx, {
      action: 'test',
      method: 'GET',
      path: '/api/fmc_platform/v1/info/serverversion',
      platform: true,
    });
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(sent().url).toBe(`${ORIGIN}/api/fmc_platform/v1/info/serverversion`);
  });

  it('keeps only the origin of the FMC URL', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await read({
      ...ctx,
      config: { url: 'https://fmc.example.com:8443/some/path' },
    } as ActionContext);
    expect(sent().url).toBe(
      `https://fmc.example.com:8443/api/fmc_config/v1/domain/${DOMAIN}/devices/devicerecords`
    );
  });

  it('sends a request once, whatever the status', async () => {
    mockClient.request.mockRejectedValue(httpError(429));
    await expect(read()).rejects.toMatchObject({ response: { status: 429 } });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 'The object name elastic-soar-test-host already exists.'],
    [400, 'LogEnd is not supported for BLOCK Action.'],
    [500, 'NBIException: There are no devices for deployment..'],
  ])(
    'puts the status %s and the FMC description %s in front of the axios message',
    async (status, text) => {
      const error = httpError(status, {
        error: { category: 'FRAMEWORK', messages: [{ description: text }] },
      });
      mockClient.request.mockRejectedValue(error);
      await expect(read()).rejects.toBe(error);
      expect(error).toMatchObject({
        message: `Cisco FMC listDevices failed (status ${status}: ${text}): Request failed with status code ${status}`,
        response: {
          status,
          data: { error: { messages: [{ description: text }] } },
        },
      });
    }
  );

  it('joins several descriptions', async () => {
    mockClient.request.mockRejectedValue(
      httpError(400, {
        error: {
          messages: [{ description: 'first' }, { description: 'second' }],
        },
      })
    );
    await expect(read()).rejects.toThrow(
      'Cisco FMC listDevices failed (status 400: first; second): Request failed with status code 400'
    );
  });

  it('names the status when FMC sends no description', async () => {
    mockClient.request.mockRejectedValue(httpError(404, '<html>not json</html>'));
    await expect(read()).rejects.toThrow(
      'Cisco FMC listDevices failed (status 404): Request failed with status code 404'
    );
  });

  it('adds the status of a failed domain lookup', async () => {
    mockClient.get.mockRejectedValue(httpError(403));
    await expect(read()).rejects.toThrow(
      'Cisco FMC listDevices failed (status 403): Request failed with status code 403'
    );
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it('keeps the message of a failure without a response', async () => {
    mockClient.request.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(read()).rejects.toThrow(/^connect ECONNREFUSED$/);
  });
});

describe('withoutLinks', () => {
  it('removes links at every level, also inside arrays', () => {
    expect(
      withoutLinks({
        id: 'p',
        links: { self: 'https://fmc.example.com/p' },
        rules: {
          refType: 'list',
          links: { self: 'https://fmc.example.com/r' },
        },
        metadata: {
          task: { id: 't', links: { self: 'https://fmc.example.com/t' } },
        },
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
