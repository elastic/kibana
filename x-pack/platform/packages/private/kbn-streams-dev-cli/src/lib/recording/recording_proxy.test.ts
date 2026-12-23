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
import { findExchange } from '@kbn/streams-plugin/test/fixtures_support/distributor/recording';
import { RECORD_STOP_PATH, startRecordingProxy, type RecordingProxy } from './recording_proxy';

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
  let distributorUrl: string;
  const proxies: RecordingProxy[] = [];

  /** A fresh proxy per test, because a proxy records from the moment it starts. */
  const startProxy = async (
    options: Partial<Parameters<typeof startRecordingProxy>[0]> = {}
  ): Promise<{
    proxy: RecordingProxy;
    send: (path: string, init?: RequestInit) => Promise<Response>;
  }> => {
    const proxy = await startRecordingProxy({ targetUrl: distributorUrl, ...options });
    proxies.push(proxy);
    return {
      proxy,
      send: (path, init) => fetch(`http://127.0.0.1:${proxy.port}${path}`, init),
    };
  };

  beforeAll(async () => {
    distributor = createHttpServer(distributorAnswer);
    distributorUrl = `http://127.0.0.1:${await listen(distributor)}`;
  });

  afterEach(async () => {
    await Promise.all(proxies.splice(0).map((proxy) => proxy.close()));
  });

  afterAll(async () => {
    await close(distributor);
  });

  it('passes the distributor answer through unchanged', async () => {
    const { send } = await startProxy();

    const response = await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });

    expect([response.status, await response.text()]).toStrictEqual([200, '{"valid":true}']);
  });

  it('records an exchange that the replay lookup finds again', async () => {
    const { proxy, send } = await startProxy();

    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });
    await send('/v1/units/scout-run-7', { method: 'PUT', body: PUT_BODY });
    const recording = proxy.getRecording();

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
    const { proxy, send } = await startProxy({ unitId: 'default' });

    await send('/v1/units/reuse-test', { method: 'PUT', body: '{"unit_yaml":"other"}' });
    await send('/v1/units/default', { method: 'PUT', body: PUT_BODY });

    expect(proxy.getRecording().exchanges.map(({ request }) => request)).toEqual([
      { unit_yaml: 'sources: []' },
    ]);
  });

  it('keeps the request without volatile fields and only the replay headers', async () => {
    const { proxy, send } = await startProxy();

    await send('/v1/units/scout-run-7', { method: 'PUT', body: PUT_BODY });
    await send('/v1/components');

    const [put, components] = proxy.getRecording().exchanges;
    expect(put.request).toEqual({ unit_yaml: 'sources: []' });
    expect(components.headers).toEqual({ 'content-type': 'application/json', etag: ETAG });
  });

  it('keeps one exchange for a repeated request and none for a 304', async () => {
    const { proxy, send } = await startProxy();

    await send('/v1/components');
    await send('/v1/components', { headers: { 'if-none-match': ETAG } });
    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });
    await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });

    expect(
      proxy
        .getRecording()
        .exchanges.map(({ method, pathTemplate, status }) => [method, pathTemplate, status])
    ).toStrictEqual([
      ['GET', '/v1/components', 200],
      ['POST', '/v1/units/validate', 200],
    ]);
  });

  it('answers a stop request without forwarding it, and tells the caller', async () => {
    const onStopRequested = jest.fn();
    const { proxy, send } = await startProxy({ onStopRequested });

    const response = await send(RECORD_STOP_PATH, { method: 'POST' });

    expect([
      response.status,
      onStopRequested.mock.calls.length,
      proxy.getRecording().exchanges,
    ]).toStrictEqual([202, 1, []]);
  });

  it('answers 502 and records nothing when the distributor is unreachable', async () => {
    const { proxy, send } = await startProxy({ targetUrl: 'http://127.0.0.1:1' });

    const response = await send('/v1/units/validate', { method: 'POST', body: VALIDATE_BODY });

    expect([response.status, proxy.getRecording().exchanges]).toStrictEqual([502, []]);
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
