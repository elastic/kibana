/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProxyAgent } from 'undici';

import { getProxyDispatcher, getProxyDispatcherOptions } from './proxy';

describe('getProxyDispatcher', () => {
  test('returns a ProxyAgent for the proxy url', () => {
    const dispatcher = getProxyDispatcher({ proxyUrl: 'https://proxyhost' });
    expect(dispatcher instanceof ProxyAgent).toBeTruthy();
  });

  test('reuses the dispatcher for the same proxy settings', () => {
    const settings = { proxyUrl: 'http://proxyhost:8080' };
    expect(getProxyDispatcher(settings)).toBe(getProxyDispatcher({ ...settings }));
    expect(getProxyDispatcher(settings)).not.toBe(
      getProxyDispatcher({ ...settings, proxyRejectUnauthorizedCertificates: false })
    );
  });
});

describe('getProxyDispatcherOptions', () => {
  test('uses the proxy url as the uri', () => {
    expect(getProxyDispatcherOptions({ proxyUrl: 'https://12.34.56.78:910' })).toEqual({
      uri: 'https://12.34.56.78:910',
      proxyTunnel: false,
      proxyTls: { rejectUnauthorized: undefined },
    });
  });

  test('keeps the credentials in the uri, so undici sends them as Proxy-Authorization', () => {
    expect(
      getProxyDispatcherOptions({ proxyUrl: 'http://user:pass@example.com:8080/p/a/t/h' })
    ).toEqual({
      uri: 'http://user:pass@example.com:8080/p/a/t/h',
      proxyTunnel: false,
      proxyTls: { rejectUnauthorized: undefined },
    });
  });

  test('passes the proxy headers and the certificate verification setting', () => {
    expect(
      getProxyDispatcherOptions({
        proxyUrl: 'https://example.com:8080',
        proxyHeaders: { 'x-proxy': 'value' },
        proxyRejectUnauthorizedCertificates: false,
      })
    ).toEqual({
      uri: 'https://example.com:8080',
      headers: { 'x-proxy': 'value' },
      proxyTunnel: false,
      proxyTls: { rejectUnauthorized: false },
    });
  });
});
