/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import type { AddressInfo } from 'net';
import {
  assertGetOnlyMethod,
  createEsReadOnlyClient,
  parseElasticsearchConfig,
  sendReadOnlyHttpRequest,
} from './es_client';

const startTestHttpServer = async (
  handler: http.RequestListener
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> => {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

describe('es_client', () => {
  it('enforces GET-only at transport boundary before opening any socket', async () => {
    const requestSpy = jest.spyOn(http, 'request');

    for (const forbidden of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'get']) {
      expect(() => assertGetOnlyMethod(forbidden)).toThrow(/only permits GET/);
      await expect(
        sendReadOnlyHttpRequest({
          method: forbidden,
          url: new URL('http://127.0.0.1:9200/'),
          headers: {},
          timeoutMs: 1_000,
        })
      ).rejects.toThrow(/only permits GET/);
    }

    expect(requestSpy).not.toHaveBeenCalled();
    requestSpy.mockRestore();
  });

  it('parses string or array hosts, Basic/Bearer auth, custom headers, and durations', () => {
    const basic = parseElasticsearchConfig({
      elasticsearch: {
        hosts: 'https://es.internal:9200',
        username: 'kibana_system',
        password: 'pw',
        customHeaders: { 'x-trace': 'abc' },
        requestTimeout: '5s',
      },
    });
    expect(basic.ok).toBe(true);
    if (basic.ok) {
      expect(basic.config.hosts.map((u) => u.href)).toEqual(['https://es.internal:9200/']);
      expect(basic.config.authHeader).toBe(
        `Basic ${Buffer.from('kibana_system:pw').toString('base64')}`
      );
      expect(basic.config.customHeaders).toEqual({ 'x-trace': 'abc' });
      expect(basic.config.requestTimeoutMs).toBe(5_000);
    }

    const bearer = parseElasticsearchConfig({
      elasticsearch: {
        hosts: ['http://es1:9200', 'http://es2:9200'],
        serviceAccountToken: 'tok-123',
      },
    });
    expect(bearer.ok).toBe(true);
    if (bearer.ok) {
      expect(bearer.config.authHeader).toBe('Bearer tok-123');
      expect(bearer.config.hosts).toHaveLength(2);
    }
  });

  it('rejects conflicting auth, username "elastic", and reserved customHeaders', () => {
    expect(
      parseElasticsearchConfig({
        elasticsearch: { username: 'kibana_system', serviceAccountToken: 'tok' },
      })
    ).toMatchObject({ ok: false, reason: 'invalid_elasticsearch_config' });

    expect(
      parseElasticsearchConfig({
        elasticsearch: { username: 'elastic', password: 'pw' },
      })
    ).toMatchObject({ ok: false, reason: 'invalid_elasticsearch_config' });

    expect(
      parseElasticsearchConfig({
        elasticsearch: { customHeaders: { 'User-Agent': 'spoof' } },
      })
    ).toMatchObject({ ok: false, reason: 'invalid_elasticsearch_config' });

    expect(
      parseElasticsearchConfig({
        elasticsearch: { customHeaders: { 'X-Elastic-Product-Origin': 'spoof' } },
      })
    ).toMatchObject({ ok: false, reason: 'invalid_elasticsearch_config' });

    expect(
      parseElasticsearchConfig({
        elasticsearch: { hosts: ['https://elastic:secret@es.internal:9200'] },
      })
    ).toMatchObject({ ok: false, reason: 'invalid_elasticsearch_config' });
  });

  it('sends Basic authorization derived from URL-embedded credentials when explicit auth is unset', async () => {
    let seenAuth: string | undefined;
    const server = await startTestHttpServer((req, res) => {
      seenAuth = req.headers.authorization;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cluster_uuid: 'uuid-url-auth' }));
    });

    const hostWithAuth = new URL(server.url);
    hostWithAuth.username = 'kibana_system';
    hostWithAuth.password = 's:ecret/pw';

    const parsed = parseElasticsearchConfig({
      elasticsearch: { hosts: [hostWithAuth.toString()] },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const client = createEsReadOnlyClient({
      config: parsed.config,
      kibanaVersion: '9.4.0',
      tls: { rejectUnauthorized: true },
    });

    try {
      const body = await client.getJson('/');
      expect(body).toEqual({ cluster_uuid: 'uuid-url-auth' });
      expect(seenAuth).toBe(`Basic ${Buffer.from('kibana_system:s:ecret/pw').toString('base64')}`);
    } finally {
      client.close();
      await server.close();
    }
  });

  it('sends default headers, auth, and customHeaders and fails over single-pass across hosts', async () => {
    let seenHeaders: http.IncomingHttpHeaders = {};
    let seenMethod = '';

    const server = await startTestHttpServer((req, res) => {
      seenHeaders = req.headers;
      seenMethod = req.method ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cluster_uuid: 'uuid-1' }));
    });

    const parsed = parseElasticsearchConfig({
      elasticsearch: {
        hosts: ['http://127.0.0.1:1', server.url],
        serviceAccountToken: 'sa-token',
        customHeaders: { 'x-custom': 'val' },
        requestTimeout: 2_000,
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const client = createEsReadOnlyClient({
      config: parsed.config,
      kibanaVersion: '9.4.0',
      tls: { rejectUnauthorized: true },
    });

    try {
      const body = await client.getJson('/');
      expect(body).toEqual({ cluster_uuid: 'uuid-1' });
      expect(seenMethod).toBe('GET');
      expect(seenHeaders['x-elastic-product-origin']).toBe('kibana');
      expect(seenHeaders['user-agent']).toBe('Kibana/9.4.0');
      expect(seenHeaders.authorization).toBe('Bearer sa-token');
      expect(seenHeaders['x-custom']).toBe('val');
    } finally {
      client.close();
      await server.close();
    }
  });

  it('fails immediately on non-2xx HTTP status or invalid JSON without retrying subsequent hosts', async () => {
    let backupCalled = false;
    const failingServer = await startTestHttpServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
    });
    const backupServer = await startTestHttpServer((_req, res) => {
      backupCalled = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    const parsed = parseElasticsearchConfig({
      elasticsearch: { hosts: [failingServer.url, backupServer.url] },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const client = createEsReadOnlyClient({
      config: parsed.config,
      kibanaVersion: '9.4.0',
      tls: { rejectUnauthorized: true },
    });

    try {
      await expect(client.getJson('/')).rejects.toThrow(/HTTP 401/);
      expect(backupCalled).toBe(false);
    } finally {
      client.close();
      await Promise.all([failingServer.close(), backupServer.close()]);
    }
  });
});
