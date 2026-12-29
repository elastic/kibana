/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Server } from 'http';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { fetchText, fetchTextWith } from './fetch_text';
import { HttpStatusError } from './http_status_error';

describe('fetchText', () => {
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      switch (request.url) {
        case '/spec':
          response.end('openapi: 3.0.3');
          break;
        case '/headers':
          response.end(request.headers.authorization ?? 'none');
          break;
        case '/chunks':
          // Without a content-length, so only the bytes read tell its size.
          response.write('12345');
          response.end('67890');
          break;
        case '/hangs':
          break;
        default:
          response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('reads a document, without credentials', async () => {
    await expect(fetchText(`${origin}/spec`)).resolves.toBe('openapi: 3.0.3');
    await expect(fetchText(`${origin}/headers`)).resolves.toBe('none');
  });

  it('sends the headers it is given', async () => {
    const headers = { authorization: 'Bearer token' };
    await expect(fetchTextWith(`${origin}/headers`, { headers })).resolves.toBe('Bearer token');
  });

  it('fails with the status of an error response', async () => {
    await expect(fetchText(`${origin}/missing`)).rejects.toThrow(HttpStatusError);
  });

  it.each(['/spec', '/chunks'])('refuses a document over the limit: %s', async (path) => {
    await expect(fetchTextWith(`${origin}${path}`, { maxBytes: 8 })).rejects.toThrow(
      'is larger than 8 bytes'
    );
  });

  it('gives up on a host that does not answer', async () => {
    await expect(fetchTextWith(`${origin}/hangs`, { timeoutMs: 50 })).rejects.toThrow();
  });
});
