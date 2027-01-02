/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Agent, ProxyAgent, type Dispatcher } from 'undici';
import { envProxyDispatcher } from './env_proxy';

const PROXY_VARIABLES = ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'].flatMap((name) => [
  name,
  name.toUpperCase(),
]);

describe('envProxyDispatcher', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    for (const name of PROXY_VARIABLES) {
      delete process.env[name];
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  const proxyOf = (url: string) => envProxyDispatcher.getProxyAgent(new URL(url));

  it('sends a request directly when no proxy variable is set', () => {
    expect(proxyOf('https://telemetry.elastic.co/v3/send')).toBeUndefined();
  });

  it('uses HTTPS_PROXY for https and HTTP_PROXY for http, like axios', () => {
    process.env.HTTP_PROXY = 'http://http-proxy.test:3128';
    process.env.HTTPS_PROXY = 'http://https-proxy.test:3128';
    expect(proxyOf('https://telemetry.elastic.co/')).toBeInstanceOf(ProxyAgent);
    expect(proxyOf('https://telemetry.elastic.co/')).not.toBe(proxyOf('http://cdn.test/'));
  });

  it('does not use HTTP_PROXY for https, like axios', () => {
    process.env.HTTP_PROXY = 'http://http-proxy.test:3128';
    expect(proxyOf('https://telemetry.elastic.co/')).toBeUndefined();
    expect(proxyOf('http://cdn.test/')).toBeInstanceOf(ProxyAgent);
  });

  it('falls back to ALL_PROXY, like axios', () => {
    process.env.ALL_PROXY = 'http://all-proxy.test:3128';
    expect(proxyOf('https://telemetry.elastic.co/')).toBeInstanceOf(ProxyAgent);
  });

  it('skips the hosts in NO_PROXY', () => {
    process.env.HTTPS_PROXY = 'http://https-proxy.test:3128';
    process.env.NO_PROXY = '.elastic.co';
    expect(proxyOf('https://telemetry.elastic.co/')).toBeUndefined();
  });

  it('accepts a proxy without a scheme, like axios', () => {
    process.env.HTTPS_PROXY = 'proxy.test:3128';
    expect(proxyOf('https://telemetry.elastic.co/')).toBeInstanceOf(ProxyAgent);
  });

  it('reuses one agent per proxy URL', () => {
    process.env.HTTPS_PROXY = 'http://https-proxy.test:3128';
    expect(proxyOf('https://a.test/')).toBe(proxyOf('https://b.test/'));
  });

  it('chooses the route for each dispatched origin, so each redirect hop gets its own', () => {
    process.env.HTTPS_PROXY = 'http://https-proxy.test:3128';
    process.env.NO_PROXY = 'direct.test';
    const viaProxy = jest.spyOn(ProxyAgent.prototype, 'dispatch').mockReturnValue(true);
    const direct = jest.spyOn(Agent.prototype, 'dispatch').mockReturnValue(true);
    const handler = {} as Dispatcher.DispatchHandler;

    envProxyDispatcher.dispatch({ origin: 'https://cdn.test', path: '/a', method: 'GET' }, handler);
    envProxyDispatcher.dispatch(
      { origin: 'https://direct.test', path: '/b', method: 'GET' },
      handler
    );

    expect(viaProxy).toHaveBeenCalledTimes(1);
    expect(viaProxy.mock.calls[0][0]).toMatchObject({ origin: 'https://cdn.test' });
    expect(direct).toHaveBeenCalledTimes(1);
    expect(direct.mock.calls[0][0]).toMatchObject({ origin: 'https://direct.test' });
  });

  it('chooses the route from the origin, not from a path that starts with two slashes', () => {
    process.env.HTTPS_PROXY = 'http://https-proxy.test:3128';
    process.env.NO_PROXY = 'cdn.test';
    const viaProxy = jest.spyOn(ProxyAgent.prototype, 'dispatch').mockReturnValue(true);
    const direct = jest.spyOn(Agent.prototype, 'dispatch').mockReturnValue(true);

    envProxyDispatcher.dispatch(
      { origin: 'https://cdn.test', path: '//downloads/manifest.zip', method: 'GET' },
      {} as Dispatcher.DispatchHandler
    );

    expect(direct).toHaveBeenCalledTimes(1);
    expect(viaProxy).not.toHaveBeenCalled();
  });
});
