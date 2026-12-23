/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from 'http';
import { createServer, request as httpRequest } from 'http';
import type { AddressInfo } from 'net';
import { request as httpsRequest } from 'https';
import {
  getRequestKey,
  normalizeRequestBody,
  toPathTemplate,
  type DistributorRecording,
  type RecordedExchange,
} from '@kbn/streams-plugin/test/fixtures_support/distributor/recording';

/** `POST` here asks `record` to end an open-ended recording. The proxy itself keeps running. */
export const RECORD_STOP_PATH = '/_record/stop';

const UNIT_PATH_PATTERN = /^\/v1\/units\/([^/]+)$/;

/** PEM contents of the client certificate the real distributor expects, when it uses mTLS. */
export interface RecordingProxyTls {
  certificate?: string;
  key?: string;
  certificateAuthorities?: string;
}

export interface RecordingProxy {
  readonly port: number;
  /** Everything captured since the proxy started. */
  getRecording: () => DistributorRecording;
  close: () => Promise<void>;
}

/** The only response headers a replay needs. */
const RECORDED_RESPONSE_HEADERS: readonly string[] = ['content-type', 'etag'];
/** Headers that describe one connection, so they are not passed on to the other side. */
const CONNECTION_HEADERS: readonly string[] = [
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
];

interface UpstreamResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

const readBody = (message: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    message.on('data', (chunk: Buffer) => chunks.push(chunk));
    message.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    message.on('error', reject);
  });

const withoutConnectionHeaders = (headers: IncomingHttpHeaders): IncomingHttpHeaders =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => !CONNECTION_HEADERS.includes(name.toLowerCase()))
  );

const pickRecordedHeaders = (headers: IncomingHttpHeaders): Record<string, string> =>
  Object.fromEntries(
    RECORDED_RESPONSE_HEADERS.flatMap((name) => {
      const value = headers[name];
      return typeof value === 'string' ? [[name, value]] : [];
    })
  );

/**
 * A pass-through in front of the real streams-config-distributor that records what Kibana asked
 * and what the distributor answered, from the moment it starts. Kibana talks to it over plain
 * `http`, and the proxy presents the client certificate to the distributor, so the dev stack
 * changes only the distributor URL. With `unitId`, it keeps only the PUTs of that unit, because
 * Kibana republishes every stored unit on a schedule.
 */
export const startRecordingProxy = async ({
  targetUrl,
  tls = {},
  port = 0,
  unitId,
  onStopRequested,
}: {
  targetUrl: string;
  tls?: RecordingProxyTls;
  port?: number;
  unitId?: string;
  onStopRequested?: () => void;
}): Promise<RecordingProxy> => {
  const target = new URL(targetUrl);
  const sendRequest = target.protocol === 'https:' ? httpsRequest : httpRequest;

  const exchanges: RecordedExchange[] = [];

  const forward = ({
    method,
    path,
    headers,
    body,
  }: {
    method: string;
    path: string;
    headers: IncomingHttpHeaders;
    body: string;
  }): Promise<UpstreamResponse> =>
    new Promise((resolve, reject) => {
      const upstream = sendRequest(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port,
          method,
          path,
          headers: {
            ...withoutConnectionHeaders(headers),
            'content-length': Buffer.byteLength(body),
          },
          cert: tls.certificate,
          key: tls.key,
          ca: tls.certificateAuthorities,
        },
        (response) => {
          readBody(response).then(
            (text) =>
              resolve({
                status: response.statusCode ?? 502,
                headers: response.headers,
                body: text,
              }),
            reject
          );
        }
      );
      upstream.on('error', reject);
      upstream.end(body);
    });

  const capture = ({
    method,
    path,
    body,
    response,
  }: {
    method: string;
    path: string;
    body: string;
    response: UpstreamResponse;
  }): void => {
    // A replay answers 304 from the recorded `etag`, so a 304 is not an exchange of its own.
    if (response.status === 304) {
      return;
    }

    // Kibana republishes every stored unit on a schedule. Those PUTs are not part of this run.
    const putUnitId = method === 'PUT' ? UNIT_PATH_PATTERN.exec(path)?.[1] : undefined;
    if (unitId !== undefined && putUnitId !== undefined && putUnitId !== unitId) {
      return;
    }

    const pathTemplate = toPathTemplate({ method, path });
    const requestKey = getRequestKey(body);
    const isRepeat = exchanges.some(
      (exchange) =>
        exchange.method === method &&
        exchange.pathTemplate === pathTemplate &&
        exchange.requestKey === requestKey
    );
    if (isRepeat) {
      return;
    }

    const request = normalizeRequestBody(body);
    exchanges.push({
      method,
      pathTemplate,
      requestKey,
      ...(request !== undefined ? { request } : {}),
      status: response.status,
      headers: pickRecordedHeaders(response.headers),
      body: response.body,
    });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    const { pathname, search } = new URL(req.url ?? '/', 'http://proxy.invalid');

    if (method === 'POST' && pathname === RECORD_STOP_PATH) {
      res.writeHead(202).end();
      onStopRequested?.();
      return;
    }

    const body = await readBody(req);
    try {
      const response = await forward({
        method,
        path: `${pathname}${search}`,
        headers: req.headers,
        body,
      });
      capture({ method, path: pathname, body, response });
      res.writeHead(response.status, withoutConnectionHeaders(response.headers)).end(response.body);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      res
        .writeHead(502, { 'content-type': 'application/json' })
        .end(
          JSON.stringify({ message: `Recording proxy could not reach ${targetUrl}: ${reason}` })
        );
    }
  };

  const server: Server = createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    getRecording: () => ({ version: 1, exchanges: [...exchanges] }),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      ),
  };
};
