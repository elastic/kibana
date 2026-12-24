/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { config } from '../config';
import { getSecretProviderNetworkSettings } from './network_settings';

const settingsOf = (providers: Record<string, unknown> = {}) =>
  getSecretProviderNetworkSettings(config.schema.validate({ providers }).providers);

describe('xpack.secrets.providers', () => {
  it('connects directly, with full verification and the default limits, when nothing is set', () => {
    expect(settingsOf()).toEqual({
      proxySettings: undefined,
      sslSettings: { verificationMode: 'full' },
      timeoutInMs: 60_000,
      maxResponseContentLengthInBytes: 1024 * 1024,
    });
  });

  it('turns the proxy settings into the proxy rules', () => {
    expect(
      settingsOf({
        proxyUrl: 'https://proxy.example:3128',
        proxyHeaders: { 'Proxy-Authorization': 'Basic abc' },
        proxyBypassHosts: ['STS.EU-WEST-1.AMAZONAWS.COM'],
        ssl: { verificationMode: 'certificate', proxyVerificationMode: 'none' },
        responseTimeout: '5s',
        maxResponseContentLength: '2kb',
      })
    ).toEqual({
      proxySettings: {
        proxyUrl: 'https://proxy.example:3128',
        proxyHeaders: { 'Proxy-Authorization': 'Basic abc' },
        proxyBypassHosts: new Set(['sts.eu-west-1.amazonaws.com']),
        proxyOnlyHosts: undefined,
        proxySSLSettings: { verificationMode: 'none' },
      },
      sslSettings: { verificationMode: 'certificate' },
      timeoutInMs: 5000,
      maxResponseContentLengthInBytes: 2048,
    });
  });

  it('keeps the hosts that are the only ones to go through the proxy', () => {
    expect(
      settingsOf({ proxyUrl: 'http://proxy.example', proxyOnlyHosts: ['A.Example'] }).proxySettings
    ).toMatchObject({ proxyBypassHosts: undefined, proxyOnlyHosts: new Set(['a.example']) });
  });

  it.each([
    ['a proxy URL that is not a URL', { proxyUrl: 'proxy' }, /proxyUrl/],
    ['a proxy URL that is not http or https', { proxyUrl: 'socks5://proxy.example' }, /proxyUrl/],
    [
      'bypass hosts together with only hosts',
      {
        proxyUrl: 'http://proxy.example',
        proxyBypassHosts: ['a.example'],
        proxyOnlyHosts: ['b.example'],
      },
      /proxyBypassHosts and proxyOnlyHosts cannot be used at the same time/,
    ],
    ['a zero response timeout', { responseTimeout: '0s' }, /responseTimeout/],
    [
      'a zero max response content length',
      { maxResponseContentLength: '0b' },
      /maxResponseContentLength/,
    ],
  ])('refuses %s', (_, providers, message) => {
    expect(() => settingsOf(providers)).toThrow(message);
  });
});
