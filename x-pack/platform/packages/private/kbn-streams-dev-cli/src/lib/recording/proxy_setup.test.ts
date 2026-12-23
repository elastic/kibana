/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { findProxySetupProblem, readDistributorSslPaths } from './proxy_setup';

const SSL = `
xpack.streams.distributor.ssl.certificate: /certs/client.crt
xpack.streams.distributor.ssl.key: /certs/client.key
xpack.streams.distributor.ssl.certificateAuthorities: /certs/ca.crt
`;

describe('readDistributorSslPaths', () => {
  it.each([
    [
      'the three paths in the dev config',
      SSL,
      {
        certificate: '/certs/client.crt',
        key: '/certs/client.key',
        certificateAuthorities: '/certs/ca.crt',
      },
    ],
    [
      'nested keys',
      'xpack:\n  streams:\n    distributor:\n      ssl:\n        key: /certs/client.key',
      { key: '/certs/client.key' },
    ],
    ['a config without distributor settings', 'xpack.streams.canvas.enabled: true', {}],
    ['an empty config', '', {}],
    ['a value that is not a string', 'xpack.streams.distributor.ssl.key: 7', {}],
  ])('reads %s', (_name, text, expected) => {
    expect(readDistributorSslPaths(parse(text))).toEqual(expected);
  });
});

describe('findProxySetupProblem', () => {
  const proxied = `xpack.streams.distributor.url: http://localhost:18444\n${SSL}`;

  it('accepts Kibana pointed at the proxy with a client certificate', () => {
    expect(findProxySetupProblem(parse(proxied))).toBeUndefined();
  });

  it.each([
    ['the distributor itself', `xpack.streams.distributor.url: https://localhost:18443\n${SSL}`],
    ['no URL', SSL],
    ['an empty config', ''],
  ])('names the line to set when Kibana points at %s', (_name, text) => {
    expect(findProxySetupProblem(parse(text))).toContain(
      'xpack.streams.distributor.url: "http://localhost:18444"'
    );
  });

  it('asks for the client certificate when the proxy URL is set without one', () => {
    expect(
      findProxySetupProblem(parse('xpack.streams.distributor.url: http://localhost:18444'))
    ).toContain('client certificate');
  });
});
