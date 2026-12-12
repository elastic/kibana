/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import { createServer } from 'http';
import { createHttpReader } from './http_reader';
import type { RecordingProxy } from './test_helpers';
import { close, createRecordingProxy, listen } from './test_helpers';

describe('createHttpReader', () => {
  let registry: Server;
  let proxy: RecordingProxy;
  let registryUrl: string;
  let proxyUrl: string;

  const read = (options: { proxyUrl?: string; timeoutMs?: number } = {}) =>
    createHttpReader({ timeoutMs: 5000, maxResponseBytes: 100, ...options });

  beforeAll(async () => {
    registry = createServer((request, response) => {
      if (request.url === '/file') {
        response.end('content');
      } else if (request.url === '/authorization') {
        response.end(request.headers.authorization ?? '');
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
    proxy = createRecordingProxy();
    [registryUrl, proxyUrl] = await Promise.all([listen(registry), listen(proxy.server)]);
  });

  afterAll(async () => {
    await Promise.all([close(registry), close(proxy.server)]);
  });

  beforeEach(() => {
    proxy.requests.length = 0;
  });

  it('reads a file directly', async () => {
    await expect(read()(`${registryUrl}/file`)).resolves.toEqual(Buffer.from('content'));
    expect(proxy.requests).toEqual([]);
  });

  it('reads a file through the proxy', async () => {
    await expect(read({ proxyUrl })(`${registryUrl}/file`)).resolves.toEqual(
      Buffer.from('content')
    );
    expect(proxy.requests).toEqual([`${registryUrl}/file`]);
  });

  it('sends the user name and password in the URL as Basic authorization', async () => {
    const withCredentials = registryUrl.replace('http://', 'http://user:p%40ss@');

    await expect(read()(`${withCredentials}/authorization`)).resolves.toEqual(
      Buffer.from(`Basic ${Buffer.from('user:p@ss').toString('base64')}`)
    );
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
    // Nothing listens on port 1.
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
