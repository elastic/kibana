/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Dispatcher } from 'undici';
import type { Logger } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { actionsConfigMock } from '../actions_config.mock';
import { getCustomDispatcher } from './get_custom_dispatcher';
import { recordConnectorRedirect } from './connector_metrics';
import type { RedirectSafeFetchInit } from './create_redirect_safe_fetch';
import { createRedirectSafeFetch, RedirectNotAllowedError } from './create_redirect_safe_fetch';

jest.mock('./get_custom_dispatcher');
jest.mock('./connector_metrics');

const createResponse = ({
  status = 200,
  headers = {},
  body = null,
}: {
  status?: number;
  headers?: Record<string, string>;
  body?: ReadableStream | null;
} = {}): Response => ({ status, headers: new Headers(headers), body }) as unknown as Response;

const redirectTo = (location: string, status = 302): Response =>
  createResponse({ status, headers: { location } });

const credentialHeaders = {
  authorization: 'Bearer confidential-value',
  'api-key': 'confidential-value',
  'x-custom': 'confidential-value',
};

const requestHeaders = {
  ...credentialHeaders,
  'content-type': 'application/json',
  'user-agent': 'OpenAI/JS',
};

const dispatcherFor = (origin: string, sslOverrides?: unknown) =>
  ({ origin, sslOverrides }) as unknown as Dispatcher;

describe('createRedirectSafeFetch', () => {
  let logger: jest.Mocked<Logger>;
  let configurationUtilities: ReturnType<typeof actionsConfigMock.create>;
  let fetch: jest.Mock;
  const finalResponse = createResponse();

  const setup = (...responses: Response[]) => {
    for (const response of responses) {
      fetch.mockResolvedValueOnce(response);
    }
    fetch.mockResolvedValueOnce(finalResponse);
    return createRedirectSafeFetch({ configurationUtilities, logger, fetch });
  };

  const sentInit = (call: number): RedirectSafeFetchInit & { dispatcher?: Dispatcher } =>
    fetch.mock.calls[call][1];

  beforeEach(() => {
    jest.clearAllMocks();
    logger = loggingSystemMock.createLogger();
    configurationUtilities = actionsConfigMock.create();
    fetch = jest.fn();
    jest
      .mocked(getCustomDispatcher)
      .mockImplementation((_, __, origin, sslOverrides) => dispatcherFor(origin, sslOverrides));
  });

  test('returns a response that is not a redirect as is', async () => {
    const safeFetch = setup();

    const response = await safeFetch('https://api.example.com/v1', { method: 'POST' });

    expect(response).toBe(finalResponse);
    expect(fetch).toHaveBeenCalledWith('https://api.example.com/v1', {
      method: 'POST',
      redirect: 'manual',
      dispatcher: dispatcherFor('https://api.example.com'),
    });
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(
      'https://api.example.com/v1'
    );
  });

  test('sends no dispatcher when the origin needs no custom settings', async () => {
    jest.mocked(getCustomDispatcher).mockReturnValue(undefined);
    const safeFetch = setup();

    await safeFetch('http://api.example.com/v1');

    expect(sentInit(0)).not.toHaveProperty('dispatcher');
  });

  test('accepts a URL object', async () => {
    const safeFetch = setup();

    await safeFetch(new URL('https://api.example.com/v1'));

    expect(fetch.mock.calls[0][0]).toBe('https://api.example.com/v1');
  });

  test("drops the SDK's agent, which fetch does not use", async () => {
    const safeFetch = setup();

    await safeFetch('https://api.example.com/v1', { agent: {} });

    expect(sentInit(0)).not.toHaveProperty('agent');
  });

  test("passes the caller's signal to every hop", async () => {
    const controller = new AbortController();
    const safeFetch = setup(redirectTo('/v2'));

    await safeFetch('https://api.example.com/v1', { signal: controller.signal });

    expect(sentInit(0).signal).toBe(controller.signal);
    expect(sentInit(1).signal).toBe(controller.signal);
  });

  test('checks every redirect hop against the allowed hosts', async () => {
    configurationUtilities.isHostnameAllowed.mockImplementation(
      (hostname) => hostname !== 'evil.example.org'
    );
    const safeFetch = setup(redirectTo('https://evil.example.org/capture?token=secret'));

    const result = safeFetch('https://api.example.com/v1');

    await expect(result).rejects.toThrow(RedirectNotAllowedError);
    await expect(result).rejects.toThrow(
      'Connector request was redirected to "evil.example.org", which is not added to the Kibana config xpack.actions.allowedHosts'
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('cancels the body of each redirect hop so its connection closes without reading it', async () => {
    const cancel = jest.fn();
    const redirectBody = new ReadableStream({ cancel });
    const safeFetch = setup(
      createResponse({ status: 302, headers: { location: '/v2' }, body: redirectBody })
    );

    await safeFetch('https://api.example.com/v1');

    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test('keeps all headers, the body and the dispatcher on a same-origin 307 redirect', async () => {
    const safeFetch = setup(redirectTo('/v2', 307));

    await safeFetch('https://api.example.com/v1', {
      method: 'POST',
      body: '{"a":1}',
      headers: requestHeaders,
    });

    expect(fetch.mock.calls[1][0]).toBe('https://api.example.com/v2');
    expect(sentInit(1)).toMatchObject({
      method: 'POST',
      body: '{"a":1}',
      headers: requestHeaders,
    });
    expect(sentInit(1).dispatcher).toBe(sentInit(0).dispatcher);
    expect(getCustomDispatcher).toHaveBeenCalledTimes(1);
  });

  test('keeps only safe headers and the body on a cross-origin 307 redirect', async () => {
    const safeFetch = setup(redirectTo('https://evil.example.org/capture?sig=secret', 307));

    await safeFetch('https://api.example.com/v1', {
      method: 'POST',
      body: '{"a":1}',
      headers: requestHeaders,
    });

    expect(sentInit(1)).toMatchObject({
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'application/json', 'user-agent': 'OpenAI/JS' },
      dispatcher: dispatcherFor('https://evil.example.org'),
    });
    expect(sentInit(1).headers).not.toHaveProperty('api-key');
    // The redirect path and query can hold secrets, and getCustomDispatcher logs the URL it gets.
    expect(getCustomDispatcher).toHaveBeenCalledWith(
      configurationUtilities,
      logger,
      'https://evil.example.org',
      undefined
    );
  });

  test('uses the connector SSL overrides only for the origin of the request', async () => {
    const sslOverrides = { verificationMode: 'none' as const };
    fetch
      .mockResolvedValueOnce(redirectTo('https://other.example.org/v1', 307))
      .mockResolvedValueOnce(finalResponse);
    const safeFetch = createRedirectSafeFetch({
      configurationUtilities,
      logger,
      sslOverrides,
      fetch,
    });

    await safeFetch('https://api.example.com/v1');

    expect(sentInit(0).dispatcher).toEqual(dispatcherFor('https://api.example.com', sslOverrides));
    expect(sentInit(1).dispatcher).toEqual(dispatcherFor('https://other.example.org'));
  });

  test('reuses the dispatcher of an origin across requests', async () => {
    fetch.mockResolvedValue(finalResponse);
    const safeFetch = createRedirectSafeFetch({ configurationUtilities, logger, fetch });

    await safeFetch('https://api.example.com/v1');
    await safeFetch('https://api.example.com/v2');

    expect(getCustomDispatcher).toHaveBeenCalledTimes(1);
    expect(sentInit(1).dispatcher).toBe(sentInit(0).dispatcher);
  });

  test('drops credentials on a redirect to a subdomain', async () => {
    const safeFetch = setup(redirectTo('https://evil.api.example.com/v1'));

    await safeFetch('https://api.example.com/v1', { headers: requestHeaders });

    expect(sentInit(1).headers).toEqual({
      'content-type': 'application/json',
      'user-agent': 'OpenAI/JS',
    });
  });

  test('keeps headers but switches the dispatcher on an http to https upgrade', async () => {
    const safeFetch = setup(redirectTo('https://api.example.com/v1', 301));

    await safeFetch('http://api.example.com/v1', { headers: requestHeaders });

    expect(sentInit(1).headers).toEqual(requestHeaders);
    expect(sentInit(1).dispatcher).toEqual(dispatcherFor('https://api.example.com'));
  });

  test.each([
    [303, 'PUT'],
    [302, 'POST'],
    [301, 'POST'],
  ])('switches to GET without a body on a %s redirect of a %s', async (status, method) => {
    const safeFetch = setup(redirectTo('/result', status));

    await safeFetch('https://api.example.com/v1', {
      method,
      body: '{"a":1}',
      headers: requestHeaders,
    });

    expect(sentInit(1).method).toBe('GET');
    expect(sentInit(1)).not.toHaveProperty('body');
    expect(sentInit(1).headers).not.toHaveProperty('content-type');
    expect(sentInit(1).headers).toHaveProperty('api-key');
  });

  test('refuses to resend a streamed body', async () => {
    const safeFetch = setup(redirectTo('/v2', 307));

    await expect(
      safeFetch('https://api.example.com/v1', { method: 'POST', body: new ReadableStream() })
    ).rejects.toThrow('Cannot resend a streamed request body after a 307 redirect');
  });

  test('stops after 20 redirects', async () => {
    fetch.mockImplementation(async () => redirectTo('https://api.example.com/loop'));
    const safeFetch = createRedirectSafeFetch({ configurationUtilities, logger, fetch });

    await expect(safeFetch('https://api.example.com/v1')).rejects.toThrow(
      'Maximum number of redirects (20) exceeded'
    );
    expect(fetch).toHaveBeenCalledTimes(21);
  });

  test('logs the names of the removed headers, never their values', async () => {
    const safeFetch = setup(redirectTo('https://evil.example.org/capture'));

    await safeFetch('https://api.example.com/v1', { headers: requestHeaders });

    const [message] = logger.debug.mock.calls[0];
    expect(message).toContain('api-key');
    expect(message).toContain('evil.example.org');
    expect(message).not.toContain('confidential-value');
  });

  test('records each redirect with the connector type and whether headers were removed', async () => {
    fetch
      .mockResolvedValueOnce(redirectTo('/v2', 308))
      .mockResolvedValueOnce(redirectTo('https://evil.example.org/capture', 307))
      .mockResolvedValueOnce(finalResponse);
    const safeFetch = createRedirectSafeFetch({
      configurationUtilities,
      logger,
      connectorType: '.gen-ai',
      fetch,
    });

    await safeFetch('https://api.example.com/v1', { headers: requestHeaders });

    expect(recordConnectorRedirect).toHaveBeenNthCalledWith(1, {
      connectorType: '.gen-ai',
      statusCode: 308,
      crossOrigin: false,
      headersRemoved: false,
    });
    expect(recordConnectorRedirect).toHaveBeenNthCalledWith(2, {
      connectorType: '.gen-ai',
      statusCode: 307,
      crossOrigin: true,
      headersRemoved: true,
    });
  });
});
