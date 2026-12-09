/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createNativeConnectorExecute } from '../lib/native_connector_execute';
import { CHECK_REQUESTS, checkCredentials, type CheckExecute } from './check_credentials';

const SECRET = 'Token token=very-secret-key';

/** The native executor over a fake fetch, as the route builds it for PagerDuty. */
const nativeExecute = (fetchImpl: (url: URL, init?: RequestInit) => Promise<Response>) => {
  const run = createNativeConnectorExecute({
    baseUrl: 'https://api.pagerduty.com',
    getCredentials: async () => ({
      headers: { Authorization: SECRET },
      hosts: ['api.pagerduty.com'],
    }),
    fetchImpl: fetchImpl as unknown as typeof fetch,
    timeoutMs: 20,
  });
  const execute: CheckExecute = () => run(CHECK_REQUESTS.pagerduty);
  return execute;
};

const answering = (status: number) =>
  nativeExecute(async () => new Response(JSON.stringify({ error: 'nope' }), { status }));

describe('checkCredentials', () => {
  it('is ok when the source accepts the key', async () => {
    expect(
      await checkCredentials({ source: 'pagerduty', native: true, execute: answering(200) })
    ).toEqual({ result: 'ok' });
  });

  it.each([401, 403])('says auth_failed with the PagerDuty (MCP) hint for a %i', async (status) => {
    const result = await checkCredentials({
      source: 'pagerduty',
      native: true,
      execute: answering(status),
    });
    expect(result).toEqual({
      result: 'auth_failed',
      status,
      hint: 'PagerDuty rejected this key. Paste the API token only; the Token token= prefix is added for you.',
    });
  });

  it('never returns or echoes the Authorization header', async () => {
    const result = await checkCredentials({
      source: 'pagerduty',
      native: true,
      execute: answering(401),
    });
    expect(JSON.stringify(result)).not.toContain('very-secret-key');
    expect(JSON.stringify(result)).not.toContain('Authorization');
  });

  it('does not tell an HTTP PagerDuty connector to type the prefix', async () => {
    const result = await checkCredentials({
      source: 'pagerduty',
      native: false,
      execute: async () => ({ status: 'error', message: 'Request failed with status code 401' }),
    });
    expect(result.hint).toBe('PagerDuty rejected this key. Check the API key.');
  });

  it('gives the Rootly and GitHub hints', async () => {
    const unauthorised: CheckExecute = async () => ({
      status: 'error',
      message: '401 Unauthorized',
    });
    expect(
      (await checkCredentials({ source: 'rootly', native: true, execute: unauthorised })).hint
    ).toBe('Rootly rejected this token. Paste the API token only, Bearer is added for you.');
    expect(
      (await checkCredentials({ source: 'github', native: true, execute: unauthorised })).hint
    ).toBe('GitHub rejected this token. Check it has read access to the organisation.');
  });

  it('is unreachable when the request times out, so the scan still starts', async () => {
    const hangs = nativeExecute(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    expect(await checkCredentials({ source: 'pagerduty', native: true, execute: hangs })).toEqual({
      result: 'unreachable',
    });
  });

  it('is unreachable when the executor never answers (an HTTP connector)', async () => {
    const never: CheckExecute = () => new Promise(() => {});
    expect(
      await checkCredentials({ source: 'rootly', native: false, execute: never, timeoutMs: 10 })
    ).toEqual({ result: 'unreachable' });
  });

  it('is unreachable for a network error, a server error or a thrown executor', async () => {
    const networkError = nativeExecute(async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    });
    expect(
      await checkCredentials({ source: 'pagerduty', native: true, execute: networkError })
    ).toEqual({ result: 'unreachable' });
    expect(
      await checkCredentials({ source: 'pagerduty', native: true, execute: answering(503) })
    ).toEqual({ result: 'unreachable', status: 503 });
    const throws: CheckExecute = async () => {
      throw new Error('boom');
    };
    expect(await checkCredentials({ source: 'github', native: true, execute: throws })).toEqual({
      result: 'unreachable',
    });
  });

  it('is ok for a GitHub connector tool call that returns', async () => {
    expect(
      await checkCredentials({
        source: 'github',
        native: true,
        execute: async () => ({ status: 'ok', data: [{ type: 'text', text: '{}' }] }),
      })
    ).toEqual({ result: 'ok' });
  });
});
