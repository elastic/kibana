/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import http2 from 'http2';
import type { IncomingHttpHeaders } from 'http2';
import https from 'https';

import { CA_CERT_PATH } from '@kbn/dev-utils';
import { apiTest as baseApiTest } from '@kbn/scout';

/** A client certificate: PEM chain plus key, or a password-less PKCS#12 bundle. */
export type ClientCertificate = { cert: string; key: string } | { pfx: Buffer };

export interface ClientCertificateResponse {
  statusCode: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/**
 * Scout's `apiClient` cannot present a client certificate, so this opens one HTTP/2 connection to Kibana
 * that does. Every request on the connection carries the certificate, which is what PKI needs.
 * The Kibana server must run with `http2: true`.
 */
export class ClientCertificateHttp2Client {
  private constructor(private readonly session: http2.ClientHttp2Session) {}

  static async connect(kibanaUrl: string, certificate: ClientCertificate) {
    const session = http2.connect(kibanaUrl, {
      ...certificate,
      // A PKCS#12 bundle from the test fixtures has an empty password.
      ...('pfx' in certificate ? { passphrase: '' } : {}),
      ca: readFileSync(CA_CERT_PATH),
    });
    await new Promise<void>((resolve, reject) => {
      session.once('connect', () => resolve());
      session.once('error', reject);
    });
    return new ClientCertificateHttp2Client(session);
  }

  get(path: string, headers: Record<string, string> = {}) {
    return this.request('GET', path, headers);
  }

  /** Posts `body` as JSON. */
  post(path: string, body: unknown, headers: Record<string, string> = {}) {
    return this.request(
      'POST',
      path,
      { 'content-type': 'application/json', ...headers },
      JSON.stringify(body)
    );
  }

  close() {
    this.session.close();
  }

  private request(
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string>,
    payload?: string
  ): Promise<ClientCertificateResponse> {
    return new Promise((resolve, reject) => {
      // HTTP/2 rejects a space in the path, while `apiClient` encodes it for the caller.
      const stream = this.session.request({
        ':method': method,
        ':path': path.replaceAll(' ', '%20'),
        ...headers,
      });
      let responseHeaders: IncomingHttpHeaders = {};
      let body = '';

      stream.on('response', (h) => (responseHeaders = h));
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => (body += chunk));
      stream.on('end', () =>
        resolve({ statusCode: Number(responseHeaders[':status']), headers: responseHeaders, body })
      );
      stream.on('error', reject);
      stream.end(payload);
    });
  }
}

export interface ClientCertificateRequest {
  method: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  /** Sent as JSON. */
  body?: unknown;
}

/**
 * Sends one request over HTTP/1.1 with TLS, and presents the client certificate. The HTTP/2 listener of
 * Kibana also serves HTTP/1.1 clients, and Kibana reads the client certificate from a different socket
 * for each protocol, so a spec that covers PKI can send the same request over both.
 */
export function requestOverHttp1(
  kibanaUrl: string,
  certificate: ClientCertificate,
  { method, path, headers = {}, body }: ClientCertificateRequest
): Promise<ClientCertificateResponse> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = https.request(
      // HTTP rejects a space in the path, while `apiClient` encodes it for the caller.
      new URL(path.replaceAll(' ', '%20'), kibanaUrl),
      {
        method,
        headers: {
          ...(payload === undefined
            ? {}
            : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
          ...headers,
        },
        ...certificate,
        // A PKCS#12 bundle from the test fixtures has an empty password.
        ...('pfx' in certificate ? { passphrase: '' } : {}),
        ca: readFileSync(CA_CERT_PATH),
        // A new connection for each request, so that the certificate is read from the HTTP/1.1 socket.
        agent: false,
      },
      (response) => {
        let responseBody = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (responseBody += chunk));
        response.on('end', () =>
          resolve({
            statusCode: response.statusCode ?? 0,
            headers: response.headers,
            body: responseBody,
          })
        );
      }
    );
    request.on('error', reject);
    request.end(payload);
  });
}

export interface ClientCertificateApiTestFixtures {
  /** Opens a new TLS connection to Kibana that presents the given client certificate. */
  connectWithClientCertificate: (
    certificate: ClientCertificate
  ) => Promise<ClientCertificateHttp2Client>;
}

/** `apiTest` plus a fixture that opens connections that present a client certificate. */
export const apiTest = baseApiTest.extend<ClientCertificateApiTestFixtures>({
  connectWithClientCertificate: async ({ config }, use) => {
    const clients: ClientCertificateHttp2Client[] = [];
    await use(async (certificate) => {
      const client = await ClientCertificateHttp2Client.connect(config.hosts.kibana, certificate);
      clients.push(client);
      return client;
    });
    clients.forEach((client) => client.close());
  },
});
