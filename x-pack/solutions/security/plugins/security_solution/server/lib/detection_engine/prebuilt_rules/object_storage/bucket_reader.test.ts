/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Server } from 'http';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { createBucketReader } from './bucket_reader';

describe('createBucketReader (http)', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/bucket/v1/channels/main/head.json') {
        res.writeHead(200).end('{"seq":1}');
        return;
      }

      if (req.url === '/bucket/v1/broken') {
        res.writeHead(500).end();
        return;
      }

      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/bucket`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('reads a file relative to the base url with or without a trailing slash', async () => {
    for (const url of [baseUrl, `${baseUrl}/`]) {
      const bytes = await createBucketReader({ url }).read('v1/channels/main/head.json');

      expect(bytes?.toString()).toBe('{"seq":1}');
    }
  });

  it('returns null on 404', async () => {
    const reader = createBucketReader({ url: `${baseUrl}/` });

    expect(await reader.read('v1/missing')).toBeNull();
  });

  it('throws on other HTTP errors', async () => {
    const reader = createBucketReader({ url: baseUrl });

    await expect(reader.read('v1/broken')).rejects.toThrow('HTTP 500');
  });

  it('requires path or url', () => {
    expect(() => createBucketReader({})).toThrow('requires either');
  });
});
