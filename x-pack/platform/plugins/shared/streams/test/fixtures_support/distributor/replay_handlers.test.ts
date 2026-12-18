/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AddressInfo } from 'net';
import { createServer } from '@msw/serve';
import { getRequestKey, type DistributorRecording } from './recording';
import { createDistributorReplayHandlers } from './replay_handlers';

const UNIT_YAML = 'sources: []';
const VALIDATE_BODY = JSON.stringify({ unit_yaml: UNIT_YAML });

const recording: DistributorRecording = {
  version: 1,
  exchanges: [
    {
      method: 'POST',
      pathTemplate: '/v1/units/validate',
      requestKey: getRequestKey(VALIDATE_BODY),
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: '{"valid":true,"compiled_config":"receivers: {}"}',
    },
    {
      method: 'PUT',
      pathTemplate: '/v1/units/{id}',
      requestKey: getRequestKey(JSON.stringify({ unit_yaml: UNIT_YAML, config_hash: 'x' })),
      status: 204,
      headers: {},
      body: '',
    },
    {
      method: 'GET',
      pathTemplate: '/v1/components',
      requestKey: '',
      status: 200,
      headers: { 'content-type': 'application/json', etag: '"rev-1"' },
      body: '{"components":[]}',
    },
  ],
};

describe('createDistributorReplayHandlers', () => {
  const server = createServer(...createDistributorReplayHandlers(recording));
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  });

  it('answers a validate request with the recorded verdict', async () => {
    const response = await fetch(`${baseUrl}/v1/units/validate`, {
      method: 'POST',
      body: JSON.stringify({ unit_yaml: UNIT_YAML, credentials: [{ name: 'k', ciphertext: 'n' }] }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ valid: true, compiled_config: 'receivers: {}' });
  });

  it('answers a PUT for any unit id with the recorded status', async () => {
    const response = await fetch(`${baseUrl}/v1/units/a-run-unique-id`, {
      method: 'PUT',
      body: JSON.stringify({ unit_yaml: UNIT_YAML, config_hash: 'another' }),
    });

    expect(response.status).toBe(204);
  });

  it('answers the catalogue with its ETag, and 304 when the caller holds it', async () => {
    const first = await fetch(`${baseUrl}/v1/components`);
    const second = await fetch(`${baseUrl}/v1/components`, {
      headers: { 'if-none-match': '"rev-1"' },
    });

    expect(first.status).toBe(200);
    expect(first.headers.get('etag')).toBe('"rev-1"');
    expect(second.status).toBe(304);
  });

  it('fails a request that has no recorded answer, and names the key', async () => {
    const body = JSON.stringify({ unit_yaml: 'sources: [unrecorded]' });
    const response = await fetch(`${baseUrl}/v1/units/validate`, { method: 'POST', body });
    const { message } = (await response.json()) as { message: string };

    expect(response.status).toBe(500);
    expect(message).toContain('POST /v1/units/validate');
    expect(message).toContain(getRequestKey(body));
    expect(message).toContain('streams_fixtures.js record');
  });
});
