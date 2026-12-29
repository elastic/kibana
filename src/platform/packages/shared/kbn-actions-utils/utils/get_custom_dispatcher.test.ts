/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Agent, ProxyAgent } from 'undici';
import type { Logger } from '@kbn/logging';
import { getCustomDispatcher } from './get_custom_dispatcher';
import type { CustomHostSettings, ProxySettings, SSLSettings } from './types';

jest.mock('undici', () => ({
  Agent: jest.fn(),
  ProxyAgent: jest.fn(),
}));

const logger = {
  debug: jest.fn(),
  warn: jest.fn(),
} as unknown as Logger;

const targetHost = 'elastic.co';
const targetUrl = `https://${targetHost}/foo/bar/baz`;

const defaultSSLSettings: SSLSettings = { verificationMode: 'full' };

const proxySettings: ProxySettings = {
  proxyUrl: 'http://user:pass@someproxyhost:8080',
  proxyHeaders: { 'x-proxy': 'value' },
  proxySSLSettings: { verificationMode: 'none' },
  proxyBypassHosts: undefined,
  proxyOnlyHosts: undefined,
};

describe('getCustomDispatcher', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('returns no dispatcher for a plain HTTP request without a proxy', () => {
    expect(
      getCustomDispatcher({ logger, sslSettings: defaultSSLSettings, url: 'http://elastic.co' })
    ).toBeUndefined();
    expect(Agent).not.toHaveBeenCalled();
    expect(ProxyAgent).not.toHaveBeenCalled();
  });

  test('returns an agent with the general SSL settings for an HTTPS request', () => {
    const dispatcher = getCustomDispatcher({
      logger,
      sslSettings: { verificationMode: 'none' },
      url: targetUrl,
    });

    expect(dispatcher).toBeInstanceOf(Agent);
    expect(Agent).toHaveBeenCalledWith({ connect: { rejectUnauthorized: false } });
  });

  test('applies the custom host and connector SSL settings', () => {
    const customHostSettings = {
      url: `https://${targetHost}:443`,
      ssl: { verificationMode: 'none', certificateAuthoritiesData: 'ca data here' },
    } as CustomHostSettings;
    const cert = Buffer.from('cert');

    getCustomDispatcher({
      customHostSettings,
      logger,
      sslOverrides: { cert },
      sslSettings: defaultSSLSettings,
      url: targetUrl,
    });

    expect(Agent).toHaveBeenCalledWith({
      connect: expect.objectContaining({
        ca: 'ca data here',
        cert,
        rejectUnauthorized: false,
      }),
    });
  });

  test('returns a proxy agent with the proxy and the target SSL settings', () => {
    const dispatcher = getCustomDispatcher({
      logger,
      proxySettings,
      sslSettings: defaultSSLSettings,
      url: targetUrl,
    });

    expect(dispatcher).toBeInstanceOf(ProxyAgent);
    expect(ProxyAgent).toHaveBeenCalledWith({
      uri: 'http://user:pass@someproxyhost:8080/',
      headers: { 'x-proxy': 'value' },
      proxyTunnel: false,
      proxyTls: { rejectUnauthorized: false },
      requestTls: { rejectUnauthorized: true },
    });
  });

  test('uses the proxy for plain HTTP requests too', () => {
    getCustomDispatcher({
      logger,
      proxySettings,
      sslSettings: defaultSSLSettings,
      url: 'http://elastic.co',
    });

    expect(ProxyAgent).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['in proxyBypassHosts', { proxyBypassHosts: new Set([targetHost]) }],
    ['not in proxyOnlyHosts', { proxyOnlyHosts: new Set(['other.co']) }],
  ])('does not use the proxy for a host %s', (_, hostLists) => {
    const dispatcher = getCustomDispatcher({
      logger,
      proxySettings: { ...proxySettings, ...hostLists },
      sslSettings: defaultSSLSettings,
      url: targetUrl,
    });

    expect(dispatcher).toBeInstanceOf(Agent);
    expect(ProxyAgent).not.toHaveBeenCalled();
  });
});
