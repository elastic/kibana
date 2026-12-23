/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { IncomingMessage, Server, ServerResponse } from 'http';
import { createServer as createHttpServer } from 'http';
import type { AddressInfo } from 'net';
import { createServer as createHttpsServer } from 'https';
import { CA_CERT_PATH, KBN_CERT_PATH, KBN_KEY_PATH } from '@kbn/dev-utils';
import {
  findExchange,
  type DistributorRecording,
} from '@kbn/streams-plugin/test/fixtures_support/distributor/recording';
import {
  RECORD_START_PATH,
  RECORD_STOP_PATH,
  RECORD_UNIT_PARAM,
  startRecordingProxy,
  type RecordingProxy,
} from './recording_proxy';

const VALIDATE_BODY = JSON.stringify({ unit_yaml: 'sources: []' });
const PUT_BODY = JSON.stringify({ unit_yaml: 'sources: []', config_hash: 'run-1' });
const ETAG = '"rev-1"';

const distributorAnswer = (req: IncomingMessage, res: ServerResponse): void => {
  const { method, url } = req;
  if (method === 'POST' && url === '/v1/units/validate') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"valid":true}');
  } else if (method === 'PUT' && url?.startsWith('/v1/units/')) {
    res.writeHead(204).end();
  } else if (method === 'GET' && url === '/v1/components') {
    if (req.headers['if-none-match'] === ETAG) {
      res.writeHead(304, { etag: ETAG }).end();
    } else {
      res
        .writeHead(200, { 'content-type': 'application/json', etag: ETAG, 'set-cookie': 'a=b' })
        .end('{"components":[]}');
    }
  } else {
    res.writeHead(404).end();
  }
};

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

const close = (server: Server): Promise<void> =>
  new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );

describe('startRecordingProxy', () => {
  let distributor: Server;
  let proxy: RecordingProxy;
  let proxyUrl: string;

  const send = (path: string, init?: RequestInit) => fetch(`${proxyUrl}${path}`, init);
  const stop = async (): Promise<DistributorRecording> =>
    (await send(RECORD_STOP_PATH, { method: 'POST' })).json();

  beforeAll(async () => {
    distributor = createHttpServer(distributorAnswer);
    const distributorPort = await listen(distributor);
    proxy = await startRecordingProxy({ targetUrl: `http://127.0.0.1:${distributorPort}` });
    proxyUrl = `http://127.0.0.1:${proxy.port}`;
  });

  afterAll(async () => {
    await proxy.close();
    await close(distributor);
  });

  it('passes the distributor answer through unchanged', async () => {
    const response = await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });

    expect([response.status, await response.text()]).toStrictEqual([200, '{"valid":true}']);
  });

  it('records nothing while capture is off', async () => {
    await send(RECORD_START_PATH, { method: 'POST' });
    await stop();

    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });

    expect((await stop()).exchanges).toStrictEqual([]);
  });

  it('records an exchange that the replay lookup finds again', async () => {
    await send(RECORD_START_PATH, { method: 'POST' });
    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });
    await send('/v1/units/scout-run-7', { method: 'PUT', body: PUT_BODY });
    const recording = await stop();

    expect(
      recording.exchanges.map(({ method, pathTemplate, status }) => [method, pathTemplate, status])
    ).toStrictEqual([
      ['POST', '/v1/units/validate', 200],
      ['PUT', '/v1/units/{id}', 204],
    ]);
    expect(
      findExchange(recording, { method: 'PUT', path: '/v1/units/another-id', body: PUT_BODY })
        .exchange?.status
    ).toBe(204);
  });

  it('keeps only the PUTs of the unit it records, not the republish of other units', async () => {
    await send(`${RECORD_START_PATH}?${RECORD_UNIT_PARAM}=default`, { method: 'POST' });
    await send('/v1/units/reuse-test', { method: 'PUT', body: '{"unit_yaml":"other"}' });
    await send('/v1/units/default', { method: 'PUT', body: PUT_BODY });
    const { exchanges } = await stop();

    expect(exchanges.map(({ request }) => request)).toEqual([{ unit_yaml: 'sources: []' }]);
  });

  it('keeps the request without volatile fields and only the replay headers', async () => {
    await send(RECORD_START_PATH, { method: 'POST' });
    await send('/v1/units/scout-run-7', { method: 'PUT', body: PUT_BODY });
    await send('/v1/components');
    const { exchanges } = await stop();

    const [put, components] = exchanges;
    expect(put.request).toEqual({ unit_yaml: 'sources: []' });
    expect(components.headers).toEqual({ 'content-type': 'application/json', etag: ETAG });
  });

  it('keeps one exchange for a repeated request and none for a 304', async () => {
    await send(RECORD_START_PATH, { method: 'POST' });
    await send('/v1/components');
    await send('/v1/components', { headers: { 'if-none-match': ETAG } });
    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });
    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });
    const { exchanges } = await stop();

    expect(
      exchanges.map(({ method, pathTemplate, status }) => [method, pathTemplate, status])
    ).toStrictEqual([
      ['GET', '/v1/components', 200],
      ['POST', '/v1/units/validate', 200],
    ]);
  });

  it('answers 502 and records nothing when the distributor is unreachable', async () => {
    const unreachable = await startRecordingProxy({ targetUrl: 'http://127.0.0.1:1' });
    const url = `http://127.0.0.1:${unreachable.port}`;

    await fetch(`${url}${RECORD_START_PATH}`, { method: 'POST' });
    const response = await fetch(`${url}/v1/units/validate`, {
      method: 'POST',
      body: VALIDATE_BODY,
    });
    const recording: DistributorRecording = await (
      await fetch(`${url}${RECORD_STOP_PATH}`, { method: 'POST' })
    ).json();
    await unreachable.close();

    expect([response.status, recording.exchanges]).toStrictEqual([502, []]);
  });
});

describe('startRecordingProxy with a distributor that requires a client certificate', () => {
  const certificate = readFileSync(KBN_CERT_PATH, 'utf8');
  const key = readFileSync(KBN_KEY_PATH, 'utf8');
  const certificateAuthorities = readFileSync(CA_CERT_PATH, 'utf8');

  let distributor: Server;
  let proxy: RecordingProxy;

  beforeAll(async () => {
    distributor = createHttpsServer(
      {
        cert: certificate,
        key,
        ca: certificateAuthorities,
        requestCert: true,
        rejectUnauthorized: true,
      },
      distributorAnswer
    );
    const distributorPort = await listen(distributor);
    proxy = await startRecordingProxy({
      targetUrl: `https://localhost:${distributorPort}`,
      tls: { certificate, key, certificateAuthorities },
    });
  });

  afterAll(async () => {
    await proxy.close();
    await close(distributor);
  });

  it('presents the client certificate to the distributor', async () => {
    const response = await fetch(`http://127.0.0.1:${proxy.port}/v1/units/validate`, {
      method: 'POST',
      body: VALIDATE_BODY,
    });

    expect(response.status).toBe(200);
  });
});
