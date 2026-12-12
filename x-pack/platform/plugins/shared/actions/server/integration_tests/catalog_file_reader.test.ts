/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import http from 'http';
import https from 'https';
import { resolve as resolvePath } from 'path';
import type { AddressInfo } from 'net';
import * as proxy from 'proxy';
import { duration as momentDuration } from 'moment';
import { ByteSizeValue } from '@kbn/config-schema';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ActionsConfig } from '../config';
import { defaultInboundEventsLimitConfigs } from '../config';
import { getActionsConfigurationUtilities } from '../actions_config';
import { resolveCustomHosts } from '../lib/custom_host_settings';
import { createCatalogFileReader } from '../lib/connector_catalog';
import {
  DEFAULT_MICROSOFT_EXCHANGE_URL,
  DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
  DEFAULT_MICROSOFT_GRAPH_API_URL,
} from '../../common';

const logger = loggingSystemMock.create().get();

// Kibana's development certificate, for the HTTPS mirror.
const CERT_DIR = resolvePath(
  __dirname,
  '../../../../../../../src/platform/packages/shared/kbn-dev-utils/certs'
);

const baseConfig: ActionsConfig = {
  allowedHosts: ['*'],
  enabledActionTypes: ['*'],
  preconfiguredAlertHistoryEsIndex: false,
  preconfigured: {},
  ssl: { proxyVerificationMode: 'full', verificationMode: 'full' },
  maxResponseContentLength: ByteSizeValue.parse('1mb'),
  responseTimeout: momentDuration(1000 * 30),
  enableFooterInEmail: true,
  microsoftGraphApiUrl: DEFAULT_MICROSOFT_GRAPH_API_URL,
  microsoftGraphApiScope: DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
  microsoftExchangeUrl: DEFAULT_MICROSOFT_EXCHANGE_URL,
  auth: {
    oauth_authorization_code: {
      rate_limits: {
        authorize: { lookbackWindow: '1h', limit: 100 },
        callback: { lookbackWindow: '1h', limit: 100 },
      },
    },
  },
  inboundEvents: {
    enabled: false,
    maxBodyBytes: new ByteSizeValue(1024 * 1024),
    maxEmitted: 25,
    ...defaultInboundEventsLimitConfigs,
  },
  connectorSigningKeys: { enabled: false },
  catalog: {
    enabled: false,
    epr: {
      packageName: 'kibana_connector_specs',
      maxPackageSize: ByteSizeValue.parse('10mb'),
      includePrerelease: false,
    },
  },
};

const listen = async (server: http.Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
};

const close = (server: http.Server) =>
  server.listening ? new Promise((resolve) => server.close(resolve)) : undefined;

describe('createCatalogFileReader', () => {
  const body = Buffer.from('catalog file');
  const registryRequests: string[] = [];
  const proxyRequests: string[] = [];
  let registry: http.Server;
  let proxyServer: http.Server;
  let registryUrl: string;
  let proxyUrl: string;

  const createReader = (config: Partial<ActionsConfig> = {}, maxResponseBytes = 1024) =>
    createCatalogFileReader({
      configurationUtilities: getActionsConfigurationUtilities(
        resolveCustomHosts(logger, { ...baseConfig, ...config })
      ),
      logger,
      timeoutMs: 5_000,
      maxResponseBytes,
    });

  beforeAll(async () => {
    registry = http.createServer((req, res) => {
      registryRequests.push(req.url ?? '');
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/file' });
        res.end();
        return;
      }
      if (req.url === '/empty') {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(req.url === '/file' ? 200 : 404);
      res.end(req.url === '/file' ? body : 'not found');
    });
    proxyServer = http.createServer();
    proxy.createProxy(proxyServer);
    // The proxy package forwards plain HTTP requests from this event.
    proxyServer.prependListener('request', (req: http.IncomingMessage) => {
      proxyRequests.push(req.url ?? '');
    });
    [registryUrl, proxyUrl] = await Promise.all([listen(registry), listen(proxyServer)]);
  });

  beforeEach(() => {
    registryRequests.length = 0;
    proxyRequests.length = 0;
  });

  afterAll(async () => {
    await Promise.all([close(registry), close(proxyServer)]);
  });

  it('reads a file directly without a proxy', async () => {
    await expect(createReader()(`${registryUrl}/file`)).resolves.toEqual(body);
    expect(registryRequests).toEqual(['/file']);
    expect(proxyRequests).toEqual([]);
  });

  it('goes through xpack.actions.proxyUrl', async () => {
    await expect(createReader({ proxyUrl })(`${registryUrl}/file`)).resolves.toEqual(body);
    expect(proxyRequests).toEqual([`${registryUrl}/file`]);
    expect(registryRequests).toEqual(['/file']);
  });

  it('skips the proxy for a host in xpack.actions.proxyBypassHosts', async () => {
    const read = createReader({ proxyUrl, proxyBypassHosts: ['localhost'] });

    await expect(read(`${registryUrl}/file`)).resolves.toEqual(body);
    expect(proxyRequests).toEqual([]);
  });

  it('refuses a host outside xpack.actions.allowedHosts before any request', async () => {
    await expect(
      createReader({ allowedHosts: ['epr.elastic.co'] })(`${registryUrl}/file`)
    ).rejects.toThrow('xpack.actions.allowedHosts');
    expect(registryRequests).toEqual([]);
  });

  it('reports an HTTP error, refuses a redirect, and enforces the size limit', async () => {
    await expect(createReader()(`${registryUrl}/missing`)).rejects.toThrow(
      `Failed to read connector catalog file ${registryUrl}/missing: HTTP 404`
    );
    await expect(createReader()(`${registryUrl}/redirect`)).rejects.toThrow('HTTP 302');
    await expect(createReader()(`${registryUrl}/empty`)).rejects.toThrow('HTTP 204');
    await expect(createReader({}, 4)(`${registryUrl}/file`)).rejects.toThrow(
      'response exceeds the size limit of 4 bytes'
    );
  });

  it('sends the user name and password as a header, never in a log', async () => {
    const authorizations: Array<string | undefined> = [];
    const mirror = https.createServer(
      { cert: readFileSync(`${CERT_DIR}/kibana.crt`), key: readFileSync(`${CERT_DIR}/kibana.key`) },
      (req, res) => {
        authorizations.push(req.headers.authorization);
        res.end(body);
      }
    );
    await new Promise<void>((resolve) => mirror.listen(0, 'localhost', resolve));
    const mirrorUrl = `https://localhost:${(mirror.address() as AddressInfo).port}`;
    try {
      // An SSL setting for the host makes the request helpers log the URL they connect to.
      const read = createReader({
        customHostSettings: [{ url: mirrorUrl, ssl: { verificationMode: 'none' } }],
      });
      jest.mocked(logger.debug).mockClear();

      await expect(
        read(`${mirrorUrl.replace('https://', 'https://user:secret@')}/file`)
      ).resolves.toEqual(body);
      expect(authorizations).toEqual([`Basic ${Buffer.from('user:secret').toString('base64')}`]);
      expect(jest.mocked(logger.debug)).toHaveBeenCalledWith(
        `Creating customized connection settings for: ${mirrorUrl}/file`
      );
      expect(JSON.stringify(jest.mocked(logger.debug).mock.calls)).not.toContain('secret');
    } finally {
      mirror.closeAllConnections();
      await new Promise((resolve) => mirror.close(resolve));
    }
  });

  it('leaves the user name and password out of its errors', async () => {
    const withCredentials = registryUrl.replace('http://', 'http://user:secret@');

    const error = await createReader()(`${withCredentials}/missing`).catch((e: Error) => e);

    expect(String(error)).toContain(`${registryUrl}/missing: HTTP 404`);
    expect(String(error)).not.toContain('secret');
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Kibana is stopping'));

    await expect(
      createReader()(`${registryUrl}/file`, { signal: controller.signal })
    ).rejects.toThrow();
    expect(registryRequests).toEqual([]);
  });
});
