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
import { createCatalogZip } from '../lib/connector_catalog/__fixtures__/create_catalog_zip';
import { createEprCatalogSource } from '../lib/connector_catalog/epr_catalog_source';

const host = '127.0.0.1';
const manifest = '{"catalogVersion":"0.1.0","connectors":[]}';
const yaml = 'description: café';
const icon = Buffer.from([0, 0xff]);
const sha256 = 'a'.repeat(64);
const definition = {
  id: '.example',
  version: '1.0',
  path: 'specs/.example/1.0.yaml',
  contentHash: `sha256:${sha256}`,
};
const asset = { sha256, path: 'icons/icon.svg' };
const downloadPath = '/epr/kibana_connector_specs/kibana_connector_specs-0.1.0.zip';

describe('EPR catalog source over HTTP', () => {
  const defaultAdapter = axios.defaults.adapter;
  const logger = loggingSystemMock.createLogger();
  const paths: string[] = [];
  const proxyRequests = jest.fn();
  const proxyServer = proxy.createProxy(createServer());
  let zip: Buffer;
  let searchHandler: 'ok' | 'slow' | 'redirect' = 'ok';
  const registryServer = createServer(({ url }, res) => {
    paths.push(url ?? '');
    const { pathname } = new URL(url ?? '/', 'http://localhost');
    if (pathname === '/registry/search' && searchHandler === 'slow') {
      // The client must time out without receiving any response.
      return;
    }
    if (pathname === '/registry/search' && searchHandler === 'redirect') {
      res.writeHead(302, { Location: '/registry/target' }).end();
      return;
    }
    if (pathname === '/registry/search') {
      res.end(
        JSON.stringify([
          { name: 'kibana_connector_specs', version: '0.1.0', download: downloadPath },
        ])
      );
      return;
    }
    if (pathname === `/registry${downloadPath}`) {
      res.end(zip);
      return;
    }
    res.writeHead(404).end();
  });
  let registryUrl: string;
  let proxyUrl: string;

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    zip = await createCatalogZip({
      'catalog.json': manifest,
      [definition.path]: yaml,
      [asset.path]: icon,
    });
    proxyServer.on('request', proxyRequests);
    proxyServer.on('connect', proxyRequests);
    const [registryPort, proxyPort] = await Promise.all([getPort({ host }), getPort({ host })]);
    registryUrl = `http://${host}:${registryPort}/registry`;
    proxyUrl = `http://${host}:${proxyPort}`;
    await Promise.all([
      once(registryServer.listen(registryPort, host), 'listening'),
      once(proxyServer.listen(proxyPort, host), 'listening'),
    ]);
  });

  beforeEach(() => {
    searchHandler = 'ok';
    paths.length = 0;
    proxyRequests.mockClear();
  });

  afterAll(async () => {
    axios.defaults.adapter = defaultAdapter;
    await Promise.all(
      [proxyServer, registryServer].map(
        (server) => new Promise<void>((resolve) => server.close(() => resolve()))
      )
    );
  });

  const getSource = ({ maxResponseBytes = 1_000_000, timeoutMs = 5000, useProxy = false } = {}) =>
    createEprCatalogSource({
      registryUrl,
      packageName: 'kibana_connector_specs',
      kibanaVersion: '9.5.0',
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
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('/registry/search?');
    expect(paths[1]).toBe(`/registry${downloadPath}`);
  });

  it('rejects responses larger than the size limit', async () => {
    await expect(getSource({ maxResponseBytes: 8 }).getManifest()).rejects.toThrow(/size limit/);
  });

  it('times out a registry that does not respond before the deadline', async () => {
    searchHandler = 'slow';

    await expect(getSource({ timeoutMs: 100 }).getManifest()).rejects.toThrow(/timed out/);
  });

  it('rejects a redirect without requesting its target', async () => {
    searchHandler = 'redirect';
    await expect(getSource().getManifest()).rejects.toThrow(/HTTP 302/);
    expect(paths).not.toContain('/registry/target');
  });

  it('reports a missing file in the package', async () => {
    await expect(
      getSource().getDefinition({ ...definition, path: 'specs/none.yaml' })
    ).rejects.toThrow(/specs\/none\.yaml.*kibana_connector_specs-0\.1\.0/);
  });

  it('uses the Actions proxy for registry requests', async () => {
    await expect(getSource({ useProxy: true }).getManifest()).resolves.toBe(manifest);
    expect(proxyRequests).toHaveBeenCalledTimes(2);
  });
});
