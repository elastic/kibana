/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import * as proxy from 'proxy';
import { createHttpReader } from './http_reader';

describe('createHttpReader', () => {
  let registry: Server;
  let proxyServer: Server;
  let registryUrl: string;
  let proxyUrl: string;
  const proxied: string[] = [];

  const listen = async (server: Server): Promise<string> => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  const read = (options: { proxyUrl?: string; timeoutMs?: number } = {}) =>
    createHttpReader({ timeoutMs: 5000, maxResponseBytes: 100, ...options });

  beforeAll(async () => {
    registry = createServer((request, response) => {
      if (request.url === '/file') {
        response.end('content');
      } else if (request.url === '/redirect') {
        response.writeHead(302, { location: '/file' }).end();
      } else if (request.url === '/large') {
        response.end('x'.repeat(1000));
      } else if (request.url === '/slow') {
        setTimeout(() => response.end('late'), 2000);
      } else {
        response.writeHead(404).end();
      }
    });
    proxyServer = createServer();
    proxy.createProxy(proxyServer);
    proxyServer.prependListener('request', (request) => proxied.push(request.url ?? ''));
    [registryUrl, proxyUrl] = await Promise.all([listen(registry), listen(proxyServer)]);
  });

  afterAll(async () => {
    registry.closeAllConnections();
    proxyServer.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => registry.close(resolve)),
      new Promise((resolve) => proxyServer.close(resolve)),
    ]);
  });

  beforeEach(() => {
    proxied.length = 0;
  });

  it('reads a file directly', async () => {
    await expect(read()(`${registryUrl}/file`)).resolves.toEqual(Buffer.from('content'));
    expect(proxied).toEqual([]);
  });

  it('reads a file through the proxy', async () => {
    await expect(read({ proxyUrl })(`${registryUrl}/file`)).resolves.toEqual(
      Buffer.from('content')
    );
    expect(proxied).toEqual([`${registryUrl}/file`]);
  });

  it('rejects a status other than 200, a redirect and a response over the size limit', async () => {
    await expect(read()(`${registryUrl}/missing`)).rejects.toThrow(
      `Failed to read ${registryUrl}/missing: HTTP 404`
    );
    await expect(read()(`${registryUrl}/redirect`)).rejects.toThrow(
      `Failed to read ${registryUrl}/redirect`
    );
    await expect(read()(`${registryUrl}/large`)).rejects.toThrow(
      `Failed to read ${registryUrl}/large`
    );
  });

  it('leaves the user name and password out of its errors', async () => {
    const withCredentials = registryUrl.replace('http://', 'http://user:secret@');

    await expect(read()(`${withCredentials}/missing`)).rejects.toThrow(
      `Failed to read ${registryUrl}/missing: HTTP 404`
    );
    // Nothing listens on port 1: node-fetch names the URL in its error.
    const error = await read()('http://user:secret@127.0.0.1:1/file').catch((e: Error) => e);
    expect(String(error)).toContain('http://127.0.0.1:1/file');
    expect(String(error)).not.toContain('secret');
  });

  it('gives up after the timeout, and when the caller aborts', async () => {
    await expect(read({ timeoutMs: 100 })(`${registryUrl}/slow`)).rejects.toThrow(
      `Failed to read ${registryUrl}/slow: no response after 100 ms`
    );
    const controller = new AbortController();
    const reading = read()(`${registryUrl}/slow`, { signal: controller.signal });
    controller.abort();
    await expect(reading).rejects.toThrow(`Failed to read ${registryUrl}/slow`);
  });
});
