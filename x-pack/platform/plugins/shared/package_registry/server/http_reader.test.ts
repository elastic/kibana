/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { Server } from 'http';
import { createServer } from 'http';
import { createServer as createHttpsServer } from 'https';
import type { Server as HttpsServer } from 'https';
import type { AddressInfo } from 'net';
import {
  CA_CERT_PATH,
  KBN_CERT_PATH,
  KBN_KEY_PATH,
  PKI_UNTRUSTED_CA_CERT_PATH,
} from '@kbn/dev-utils';
import type { HttpReaderTlsOptions } from './http_reader';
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

describe('createHttpReader over https', () => {
  // The test certificate names localhost, not 127.0.0.1.
  const ca = readFileSync(CA_CERT_PATH, 'utf8');
  const untrustedCa = readFileSync(PKI_UNTRUSTED_CA_CERT_PATH, 'utf8');
  let registry: HttpsServer;
  let proxy: RecordingProxy;
  let proxyUrl: string;
  let port: number;
  let connects: string[];

  const read = (options: { proxyUrl?: string; tls?: HttpReaderTlsOptions } = {}) =>
    createHttpReader({ timeoutMs: 5000, maxResponseBytes: 100, ...options });

  beforeAll(async () => {
    registry = createHttpsServer(
      { key: readFileSync(KBN_KEY_PATH), cert: readFileSync(KBN_CERT_PATH) },
      (request, response) => {
        response.end('content');
      }
    );
    await new Promise<void>((resolve) => registry.listen(0, '127.0.0.1', resolve));
    port = (registry.address() as AddressInfo).port;
    proxy = createRecordingProxy();
    proxy.server.on('connect', (request) => connects.push(request.url ?? ''));
    proxyUrl = await listen(proxy.server);
  });

  afterAll(async () => {
    registry.closeAllConnections();
    await new Promise((resolve) => registry.close(resolve));
    await close(proxy.server);
  });

  beforeEach(() => {
    connects = [];
  });

  it('reads from a registry whose certificate a configured authority signed', async () => {
    await expect(
      read({ tls: { certificateAuthorities: [ca] } })(`https://localhost:${port}/file`)
    ).resolves.toEqual(Buffer.from('content'));
  });

  it('rejects a certificate that no trusted authority signed', async () => {
    const url = `https://localhost:${port}/file`;

    // The Node default trust store does not hold the test authority.
    await expect(read()(url)).rejects.toThrow(`Failed to read ${url}`);
    await expect(read({ tls: { certificateAuthorities: [untrustedCa] } })(url)).rejects.toThrow(
      `Failed to read ${url}`
    );
  });

  it('checks the host name with full verification, and not with certificate verification', async () => {
    const url = `https://127.0.0.1:${port}/file`;

    await expect(
      read({ tls: { certificateAuthorities: [ca], verificationMode: 'full' } })(url)
    ).rejects.toThrow(`Failed to read ${url}`);
    await expect(
      read({ tls: { certificateAuthorities: [ca], verificationMode: 'certificate' } })(url)
    ).resolves.toEqual(Buffer.from('content'));
    // The chain is still checked.
    await expect(
      read({ tls: { certificateAuthorities: [untrustedCa], verificationMode: 'certificate' } })(url)
    ).rejects.toThrow(`Failed to read ${url}`);
  });

  it('checks nothing with verification mode none', async () => {
    await expect(
      read({ tls: { verificationMode: 'none' } })(`https://127.0.0.1:${port}/file`)
    ).resolves.toEqual(Buffer.from('content'));
  });

  it('applies the authorities through a proxy', async () => {
    const url = `https://localhost:${port}/file`;

    await expect(read({ proxyUrl, tls: { certificateAuthorities: [ca] } })(url)).resolves.toEqual(
      Buffer.from('content')
    );
    expect(connects).toEqual([`localhost:${port}`]);
    await expect(read({ proxyUrl })(url)).rejects.toThrow(`Failed to read ${url}`);
  });

  it('checks nothing at the registry with verification mode none, through a proxy', async () => {
    await expect(
      read({ proxyUrl, tls: { verificationMode: 'none' } })(`https://127.0.0.1:${port}/file`)
    ).resolves.toEqual(Buffer.from('content'));
    expect(connects).toEqual([`127.0.0.1:${port}`]);
  });

  describe('through an https proxy', () => {
    let httpsProxy: RecordingProxy;
    let httpsProxyUrl: string;

    beforeAll(async () => {
      // The proxy holds the same test certificate as the registry.
      httpsProxy = createRecordingProxy(
        createHttpsServer({ key: readFileSync(KBN_KEY_PATH), cert: readFileSync(KBN_CERT_PATH) })
      );
      httpsProxy.server.on('connect', (request) => connects.push(request.url ?? ''));
      // The test certificate names localhost, not 127.0.0.1.
      httpsProxyUrl = (await listen(httpsProxy.server)).replace(
        'http://127.0.0.1',
        'https://localhost'
      );
    });

    afterAll(async () => {
      await close(httpsProxy.server);
    });

    it('checks the proxy against the default trust store, whatever the ssl options are', async () => {
      const url = `https://localhost:${port}/file`;
      // The authority that signed the registry is configured, and does not extend to the proxy.
      await expect(
        read({ proxyUrl: httpsProxyUrl, tls: { certificateAuthorities: [ca] } })(url)
      ).rejects.toThrow(`Failed to read ${url}`);
      // Verification mode none is for the registry, not for the proxy.
      await expect(
        read({ proxyUrl: httpsProxyUrl, tls: { verificationMode: 'none' } })(url)
      ).rejects.toThrow(`Failed to read ${url}`);
      // Neither request got as far as the proxy's CONNECT.
      expect(connects).toEqual([]);
    });
  });
});
