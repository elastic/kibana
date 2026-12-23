/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import type { DistributorRecording, RecordedExchange } from '@kbn/streams-recordings';
import {
  PROXY_NOT_REACHED_MESSAGE,
  findClientCertificateProblem,
  probeRecordingProxy,
  readDistributorSslPaths,
} from './proxy_setup';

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

describe('findClientCertificateProblem', () => {
  it('accepts a certificate and a key', () => {
    expect(findClientCertificateProblem(parse(SSL))).toBeUndefined();
  });

  it.each([
    ['no distributor settings', ''],
    ['a certificate without a key', 'xpack.streams.distributor.ssl.certificate: /certs/client.crt'],
    ['a key without a certificate', 'xpack.streams.distributor.ssl.key: /certs/client.key'],
  ])('asks for the client certificate given %s', (_name, text) => {
    expect(findClientCertificateProblem(parse(text))).toContain('client certificate');
  });
});

describe('probeRecordingProxy', () => {
  const exchange = (method: string, pathTemplate: string): RecordedExchange => ({
    method,
    pathTemplate,
    requestKey: 'key',
    status: 200,
    headers: {},
    body: '{}',
  });
  const recordingOf = (...exchanges: RecordedExchange[]): DistributorRecording => ({
    version: 1,
    exchanges,
  });

  it('accepts a proxy that saw the validation call', async () => {
    const validate = jest.fn().mockResolvedValue({ valid: true });

    const problem = await probeRecordingProxy({
      validate,
      getRecording: () => recordingOf(exchange('POST', '/v1/units/validate')),
    });

    expect([problem, validate.mock.calls.length]).toStrictEqual([undefined, 1]);
  });

  it.each([
    ['no call', recordingOf()],
    ['only other calls', recordingOf(exchange('GET', '/v1/components'))],
    ['a PUT and no validation', recordingOf(exchange('PUT', '/v1/units/{id}'))],
  ])('says how to point Kibana at the proxy when it saw %s', async (_name, recording) => {
    const problem = await probeRecordingProxy({
      validate: async () => ({ valid: true }),
      getRecording: () => recording,
    });

    expect(problem).toBe(PROXY_NOT_REACHED_MESSAGE);
  });

  it('names both ways to set the URL', () => {
    expect(PROXY_NOT_REACHED_MESSAGE).toContain(
      'xpack.streams.distributor.url: "http://localhost:18444"'
    );
    expect(PROXY_NOT_REACHED_MESSAGE).toContain(
      '--xpack.streams.distributor.url=http://localhost:18444'
    );
  });

  it('passes on a validation that fails', async () => {
    await expect(
      probeRecordingProxy({
        validate: async () => {
          throw new Error('Kibana answered 503');
        },
        getRecording: () => recordingOf(),
      })
    ).rejects.toThrow('Kibana answered 503');
  });
});
