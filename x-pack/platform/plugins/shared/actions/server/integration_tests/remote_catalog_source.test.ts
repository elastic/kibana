/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { once } from 'events';
import { createServer } from 'http';
import axios from 'axios';
import getPort from 'get-port';
import * as proxy from 'proxy';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { getActionsConfigurationUtilities } from '../actions_config';
import { configSchema } from '../config';
import { createRemoteCatalogSource } from '../lib/connector_catalog/remote_catalog_source';

const host = '127.0.0.1';
const manifest = '{"catalogVersion":"1","connectors":[]}';
const yaml = 'description: café';
const icon = Buffer.from([0, 0xff]);
const sha256 = 'a'.repeat(64);
const definition = {
  id: '.example',
  version: '1.0',
  path: 'example.yaml',
  contentHash: `sha256:${sha256}`,
};
const asset = { sha256, path: 'icon.svg' };

describe('remote catalog source over HTTP', () => {
  const defaultAdapter = axios.defaults.adapter;
  const logger = loggingSystemMock.createLogger();
  const paths: string[] = [];
  const proxyRequests = jest.fn();
  const proxyServer = proxy.createProxy(createServer());
  const catalogServer = createServer(({ url }, res) => {
    paths.push(url ?? '');
    switch (url) {
      case '/catalog/manifest.json':
        res.end(manifest);
        break;
      case '/catalog/example.yaml':
        res.end(yaml);
        break;
      case '/catalog/icon.svg':
        res.end(icon);
        break;
      case '/catalog/slow':
        // The client must time out without receiving any response.
        break;
      case '/catalog/redirect':
        res.writeHead(302, { Location: '/catalog/target' }).end();
        break;
      default:
        res.writeHead(404).end();
    }
  });
  let url: string;
  let proxyUrl: string;

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    proxyServer.on('request', proxyRequests);
    proxyServer.on('connect', proxyRequests);
    const [catalogPort, proxyPort] = await Promise.all([getPort({ host }), getPort({ host })]);
    url = `http://${host}:${catalogPort}/catalog`;
    proxyUrl = `http://${host}:${proxyPort}`;
    await Promise.all([
      once(catalogServer.listen(catalogPort, host), 'listening'),
      once(proxyServer.listen(proxyPort, host), 'listening'),
    ]);
  });

  afterAll(async () => {
    axios.defaults.adapter = defaultAdapter;
    await Promise.all(
      [proxyServer, catalogServer].map(
        (server) => new Promise<void>((resolve) => server.close(() => resolve()))
      )
    );
  });

  const getSource = ({ maxResponseBytes = 1024, timeoutMs = 5000, useProxy = false } = {}) =>
    createRemoteCatalogSource({
      url,
      maxResponseBytes,
      timeoutMs,
      configurationUtilities: getActionsConfigurationUtilities(
        configSchema.validate(useProxy ? { proxyUrl } : {})
      ),
      logger,
    });

  it('reads the manifest and definition as UTF-8 and preserves asset bytes', async () => {
    const source = getSource();

    await expect(source.getManifest()).resolves.toBe(manifest);
    await expect(source.getDefinition(definition)).resolves.toBe(yaml);
    await expect(source.getAsset(asset)).resolves.toEqual(icon);
  });

  it('rejects responses larger than the catalog size limit', async () => {
    await expect(getSource({ maxResponseBytes: 8 }).getManifest()).rejects.toThrow(
      /manifest\.json.*size limit/
    );
  });

  it('times out a server that does not respond before the catalog deadline', async () => {
    await expect(
      getSource({ timeoutMs: 100 }).getDefinition({ ...definition, path: 'slow' })
    ).rejects.toThrow(/slow.*timed out/);
    expect(paths).toContain('/catalog/slow');
  });

  it('reports the HTTP status when a file is missing', async () => {
    await expect(getSource().getDefinition({ ...definition, path: 'missing' })).rejects.toThrow(
      /missing.*HTTP 404/
    );
  });

  it('rejects a redirect without requesting its target', async () => {
    await expect(getSource().getDefinition({ ...definition, path: 'redirect' })).rejects.toThrow(
      /redirect.*HTTP 302/
    );
    expect(paths).not.toContain('/catalog/target');
  });

  it('uses the Actions proxy for catalog requests', async () => {
    await expect(getSource({ useProxy: true }).getManifest()).resolves.toBe(manifest);
    expect(proxyRequests).toHaveBeenCalledTimes(1);
  });
});
