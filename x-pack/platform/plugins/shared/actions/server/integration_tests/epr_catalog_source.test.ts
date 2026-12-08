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
import type { ServedPackage, SigningKey } from '@kbn/package-registry-plugin/server/test_helpers';
import {
  buildPackageZip,
  createFakeRegistryReader,
  createTestRegistryClient,
  generateSigningKey,
  preloadOpenpgp,
  signZip,
} from '@kbn/package-registry-plugin/server/test_helpers';
import { getActionsConfigurationUtilities } from '../actions_config';
import { configSchema } from '../config';
import { CATALOG_PACKAGE_ROOT } from '../lib/connector_catalog/constants';
import { createCatalogRegistryReader } from '../lib/connector_catalog/catalog_http_client';
import { createEprCatalogSource } from '../lib/connector_catalog/epr_catalog_source';

const host = '127.0.0.1';
const packageName = 'kibana_connector_specs';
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
const zipPath = `/epr/${packageName}/${packageName}-0.1.0.zip`;

const buildCatalogPackage = (files: Record<string, string | Buffer>) =>
  buildPackageZip({
    name: packageName,
    version: '0.1.0',
    files: Object.fromEntries(
      Object.entries(files).map(([path, content]) => [`${CATALOG_PACKAGE_ROOT}/${path}`, content])
    ),
  });

describe('EPR catalog source over HTTP, through the package registry plugin', () => {
  const defaultAdapter = axios.defaults.adapter;
  const logger = loggingSystemMock.createLogger();
  const paths: string[] = [];
  const proxyRequests = jest.fn();
  const proxyServer = proxy.createProxy(createServer());
  let key: SigningKey;
  let served: ServedPackage[];
  let searchHandler: 'ok' | 'slow' | 'redirect' = 'ok';
  // Serves the fake registry under /registry, as EPR serves its paths.
  const registryServer = createServer(({ url = '/' }, res) => {
    paths.push(url);
    const { pathname } = new URL(url, 'http://localhost');
    if (pathname === '/registry/search' && searchHandler === 'slow') {
      // The client must time out without receiving any response.
      return;
    }
    if (pathname === '/registry/search' && searchHandler === 'redirect') {
      res.writeHead(302, { Location: '/registry/target' }).end();
      return;
    }
    if (!pathname.startsWith('/registry/')) {
      res.writeHead(404).end();
      return;
    }
    createFakeRegistryReader(served)(`http://registry.test${url.slice('/registry'.length)}`).then(
      (body) => res.end(body),
      () => res.writeHead(404).end()
    );
  });
  let registryUrl: string;
  let proxyUrl: string;

  const servePackage = async (
    files: Record<string, string | Buffer>,
    { signingKey }: { signingKey?: SigningKey } = {}
  ): Promise<ServedPackage> => {
    const zip = await buildCatalogPackage(files);
    return {
      name: packageName,
      version: '0.1.0',
      zip,
      ...(signingKey && { signature: await signZip(zip, signingKey) }),
    };
  };

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    await preloadOpenpgp();
    key = await generateSigningKey();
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

  beforeEach(async () => {
    searchHandler = 'ok';
    paths.length = 0;
    proxyRequests.mockClear();
    served = [
      await servePackage(
        { 'catalog.json': manifest, [definition.path]: yaml, [asset.path]: icon },
        { signingKey: key }
      ),
    ];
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
      client: createTestRegistryClient({
        registryUrl,
        armoredPublicKey: key.publicKey.armor(),
        allowUnverified: false,
        read: createCatalogRegistryReader({
          timeoutMs,
          maxResponseBytes,
          configurationUtilities: getActionsConfigurationUtilities(
            configSchema.validate(useProxy ? { proxyUrl } : {})
          ),
          logger,
        }),
      }),
      packageName,
      maxUnpackedBytes: 1_000_000,
      logger,
    });

  it('reads the manifest and definition as UTF-8 and preserves asset bytes, from a verified package', async () => {
    const source = getSource();

    await expect(source.getManifest()).resolves.toBe(manifest);
    await expect(source.getDefinition(definition)).resolves.toBe(yaml);
    await expect(source.getAsset(asset)).resolves.toEqual(icon);
    expect(paths[0]).toContain('/registry/search?');
    expect(paths).toContain(`/registry${zipPath}`);
    expect(paths).toContain(`/registry${zipPath}.sig`);
    expect(paths.filter((path) => path === `/registry${zipPath}`)).toHaveLength(1);
  });

  it('refuses a package without a signature, without downloading it', async () => {
    served = [await servePackage({ 'catalog.json': manifest })];

    await expect(getSource().getManifest()).rejects.toThrow();
    expect(paths).not.toContain(`/registry${zipPath}`);
  });

  it('refuses a package signed with another key', async () => {
    served = [
      await servePackage({ 'catalog.json': manifest }, { signingKey: await generateSigningKey() }),
    ];

    await expect(getSource().getManifest()).rejects.toThrow();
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
    expect(proxyRequests).toHaveBeenCalledTimes(paths.length);
  });
});
