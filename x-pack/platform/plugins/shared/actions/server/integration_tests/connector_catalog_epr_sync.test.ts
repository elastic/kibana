/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { once } from 'events';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import axios from 'axios';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { ServedPackage } from '@kbn/package-registry-plugin/server/test_helpers';
import {
  buildPackageZip,
  createFakeRegistryReader,
  generateSigningKey,
  preloadOpenpgp,
  signZip,
} from '@kbn/package-registry-plugin/server/test_helpers';
import type { ActionsPlugin, PluginStartContract } from '../plugin';
import { createConnectorCatalogStorage } from '../lib/connector_catalog';
import { CATALOG_PACKAGE_ROOT } from '../lib/connector_catalog/constants';
import { loadFixture } from '../lib/declarative_connectors/__fixtures__/load_fixture';
import { setupTestServers } from './lib';

const mockCaptured: { start?: PluginStartContract } = {};

jest.mock('../plugin', () => {
  const actual = jest.requireActual<typeof import('../plugin')>('../plugin');
  class CapturingActionsPlugin extends actual.ActionsPlugin {
    public override start(...args: Parameters<ActionsPlugin['start']>): PluginStartContract {
      const contract = super.start(...args);
      mockCaptured.start = contract;
      return contract;
    }
  }
  return { ...actual, ActionsPlugin: CapturingActionsPlugin };
});

const packageName = 'kibana_connector_specs';
const id = '.declarative-abuseipdb';
const version = '1.1';
const definitionUrl = 'specs/.declarative-abuseipdb/1.1.yaml';
const catalogVersion = '0.1.0';
const zipPath = `/epr/${packageName}/${packageName}-${catalogVersion}.zip`;
const contentHash = `sha256:${'a'.repeat(64)}`;
const yaml = loadFixture('abuseipdb-1.1.yaml').replace('id: .abuseipdb', `id: ${id}`);
const raw = JSON.stringify({
  catalogVersion,
  connectors: [{ id, version, definitionUrl, contentHash }],
});

describe('Connector catalog EPR sync at start, through the package registry plugin', () => {
  const defaultAdapter = axios.defaults.adapter;
  const paths: string[] = [];
  let served: ServedPackage[] = [];
  // Serves a fake EPR under /registry.
  const registryServer = createServer(({ url = '/' }, res) => {
    paths.push(url);
    if (!url.startsWith('/registry/')) {
      res.writeHead(404).end();
      return;
    }
    createFakeRegistryReader(served)(`http://registry.test${url.slice('/registry'.length)}`).then(
      (body) => res.end(body),
      () => res.writeHead(404).end()
    );
  });
  let keyFolder: string | undefined;
  let servers: Awaited<ReturnType<typeof setupTestServers>> | undefined;

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    // Kibana runs in this process, so the plugin's signature check uses this openpgp.
    await preloadOpenpgp();
    const key = await generateSigningKey();
    const zip = await buildPackageZip({
      name: packageName,
      version: catalogVersion,
      kibanaVersionRange: '>=9.0.0',
      files: {
        [`${CATALOG_PACKAGE_ROOT}/catalog.json`]: raw,
        [`${CATALOG_PACKAGE_ROOT}/${definitionUrl}`]: yaml,
      },
    });
    served = [
      { name: packageName, version: catalogVersion, zip, signature: await signZip(zip, key) },
    ];
    keyFolder = await mkdtemp(join(tmpdir(), 'connector-catalog-key-'));
    const gpgKeyPath = join(keyFolder, 'GPG-KEY-test');
    await writeFile(gpgKeyPath, key.publicKey.armor());

    await once(registryServer.listen(0, '127.0.0.1'), 'listening');
    const { port } = registryServer.address() as AddressInfo;
    servers = await setupTestServers(
      {
        xpack: {
          // SLO's resource installer can retry after Elasticsearch shuts down.
          slo: { enabled: false },
          packageRegistry: { registryUrl: `http://127.0.0.1:${port}/registry`, gpgKeyPath },
          actions: { catalog: { enabled: true } },
        },
      },
      { dev: true }
    );
  });

  afterAll(async () => {
    try {
      await servers?.kibanaServer.stop();
    } finally {
      axios.defaults.adapter = defaultAdapter;
      await Promise.all([
        servers?.esServer.stop(),
        new Promise<void>((resolve) => registryServer.close(() => resolve())),
        keyFolder ? rm(keyFolder, { recursive: true, force: true }) : undefined,
      ]);
    }
  });

  it('fetches a verified package, stores it, and registers a new connector type from an empty index', async () => {
    if (!servers || !mockCaptured.start) {
      throw new Error('The Actions start contract and test servers are required');
    }
    const actionsStart = mockCaptured.start;

    await actionsStart.whenCatalogReady();

    expect(actionsStart.getAllTypes()).toContain(id);
    expect(paths[0]).toContain('/registry/search?');
    expect(paths).toContain(`/registry${zipPath}.sig`);
    expect(paths.filter((path) => path === `/registry${zipPath}`)).toHaveLength(1);

    const storage = createConnectorCatalogStorage({
      esClient: servers.esServer.es.getClient(),
      logger: loggingSystemMock.createLogger(),
    });
    await expect(storage.getManifest()).resolves.toMatchObject({ raw });
    await expect(storage.getDefinitions([{ id, version }])).resolves.toEqual([
      { connectorId: id, version, yaml, contentHash, catalogVersion },
    ]);
  });
});
