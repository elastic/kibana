/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createNativeConnectorExecute } from './native_connector_execute';

const SECRET = 'Token token=very-secret-key';

const setup = ({
  hosts = ['api.pagerduty.com'],
  status = 200,
  body = { teams: [], more: false },
  baseUrl = 'https://api.pagerduty.com',
}: {
  hosts?: string[];
  status?: number;
  body?: unknown;
  baseUrl?: string;
} = {}) => {
  const getCredentials = jest.fn(async () => ({ headers: { Authorization: SECRET }, hosts }));
  const fetchImpl = jest.fn(
    async (_url: URL | RequestInfo, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status })
  );
  const execute = createNativeConnectorExecute({
    baseUrl,
    getCredentials,
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  return { execute, getCredentials, fetchImpl };
};

describe('createNativeConnectorExecute', () => {
  it('sends the GET to the base URL with the query, the call headers and the connector auth', async () => {
    const { execute, fetchImpl } = setup({
      baseUrl: 'https://api.rootly.com/v1',
      hosts: ['api.rootly.com'],
    });

    const result = await execute({
      method: 'GET',
      path: '/teams',
      query: { 'page[size]': 25, 'page[number]': 2 },
      headers: { Accept: 'application/vnd.api+json' },
    });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe(
      'https://api.rootly.com/v1/teams?page%5Bsize%5D=25&page%5Bnumber%5D=2'
    );
    expect(init?.headers).toEqual({ Accept: 'application/vnd.api+json', Authorization: SECRET });
    // Shaped like an HTTP connector result, so the PagerDuty and Rootly clients read it as is.
    expect(result).toEqual({
      status: 'ok',
      data: { status: 200, data: { teams: [], more: false } },
    });
    expect(JSON.stringify(result)).not.toContain('very-secret-key');
  });

  it('resolves the credentials once for every page of an import', async () => {
    const { execute, getCredentials } = setup();

    await execute({ method: 'GET', path: '/teams', headers: {} });
    await execute({ method: 'GET', path: '/services', headers: {} });

    expect(getCredentials).toHaveBeenCalledTimes(1);
  });

  it('passes a bad key (HTTP 401) through as the status, for the client to report', async () => {
    const { execute } = setup({ status: 401, body: { error: { message: 'Unauthorized' } } });

    const result = await execute({ method: 'GET', path: '/teams', headers: {} });

    expect(result).toEqual(expect.objectContaining({ status: 'ok' }));
    expect(result.data?.status).toBe(401);
  });

  it('never sends the credentials to a host the connector is not bound to', async () => {
    const { execute, fetchImpl } = setup({ hosts: ['api.rootly.com'] });

    const result = await execute({ method: 'GET', path: '/teams', headers: {} });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'error',
      message: 'The connector may not send its credentials to api.pagerduty.com.',
    });
  });

  it('reports a credential or network failure as a connector error', async () => {
    const { execute, fetchImpl } = setup();
    fetchImpl.mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND api.pagerduty.com'));

    const result = await execute({ method: 'GET', path: '/teams', headers: {} });

    expect(result).toEqual({
      status: 'error',
      message: 'getaddrinfo ENOTFOUND api.pagerduty.com',
    });
  });
});
