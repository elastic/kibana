/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readDistributorSslPaths, resolveProxyOptions } from './proxy_command';

const DEV_CONFIG = `
xpack.streams.canvas.enabled: true
xpack.streams.distributor.url: https://localhost:18443
xpack.streams.distributor.ssl.certificate: /certs/client.crt
xpack.streams.distributor.ssl.key: /certs/client.key
xpack.streams.distributor.ssl.certificateAuthorities: /certs/ca.crt
`;

describe('readDistributorSslPaths', () => {
  it.each([
    [
      'the three paths in the dev config',
      DEV_CONFIG,
      {
        certificate: '/certs/client.crt',
        key: '/certs/client.key',
        certificateAuthorities: '/certs/ca.crt',
      },
    ],
    ['a config without distributor settings', 'xpack.streams.canvas.enabled: true', {}],
    ['an empty config', '', {}],
    ['a value that is not a string', 'xpack.streams.distributor.ssl.key: 7', {}],
  ])('reads %s', (_name, text, expected) => {
    expect(readDistributorSslPaths(text)).toEqual(expected);
  });
});

describe('resolveProxyOptions', () => {
  it('uses the dev defaults and the dev config certificate paths', () => {
    expect(resolveProxyOptions({ flags: {}, devConfigText: DEV_CONFIG })).toEqual({
      port: 18444,
      targetUrl: 'https://localhost:18443',
      tlsPaths: {
        certificate: '/certs/client.crt',
        key: '/certs/client.key',
        certificateAuthorities: '/certs/ca.crt',
      },
    });
  });

  it('lets a flag win over the dev config', () => {
    expect(
      resolveProxyOptions({
        flags: { port: 19000, target: 'https://other:1', certificate: '/mine/client.crt' },
        devConfigText: DEV_CONFIG,
      })
    ).toEqual({
      port: 19000,
      targetUrl: 'https://other:1',
      tlsPaths: {
        certificate: '/mine/client.crt',
        key: '/certs/client.key',
        certificateAuthorities: '/certs/ca.crt',
      },
    });
  });

  it('has no certificate paths without a dev config or flags', () => {
    expect(resolveProxyOptions({ flags: {} }).tlsPaths).toEqual({});
  });
});
