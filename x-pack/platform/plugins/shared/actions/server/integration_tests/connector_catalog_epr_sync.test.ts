/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { once } from 'events';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { ActionsPlugin, PluginStartContract } from '../plugin';
import { createConnectorCatalogStorage } from '../lib/connector_catalog';
import { createCatalogZip } from '../lib/connector_catalog/__fixtures__/create_catalog_zip';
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

const id = '.declarative-abuseipdb';
const version = '1.1';
const definitionUrl = 'specs/.declarative-abuseipdb/1.1.yaml';
const catalogVersion = '0.1.0';
const packageVersion = catalogVersion;
const downloadPath = `/epr/kibana_connector_specs/kibana_connector_specs-${packageVersion}.zip`;
const contentHash = `sha256:${'a'.repeat(64)}`;
const yaml = loadFixture('abuseipdb-1.1.yaml').replace('id: .abuseipdb', `id: ${id}`);
const raw = JSON.stringify({
  catalogVersion,
  connectors: [{ id, version, definitionUrl, contentHash }],
});

describe('Connector catalog EPR sync at start', () => {
  const defaultAdapter = axios.defaults.adapter;
  const paths: string[] = [];
  let zip: Buffer;
  const registryServer = createServer(({ url }, res) => {
    paths.push(url ?? '');
    const { pathname } = new URL(url ?? '/', 'http://localhost');
    if (pathname === '/registry/search') {
      res.end(
        JSON.stringify([
          { name: 'kibana_connector_specs', version: packageVersion, download: downloadPath },
        ])
      );
    } else if (pathname === `/registry${downloadPath}`) {
      res.end(zip);
    } else {
      res.writeHead(404).end();
    }
  });
  let servers: Awaited<ReturnType<typeof setupTestServers>> | undefined;

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    zip = await createCatalogZip({ 'catalog.json': raw, [definitionUrl]: yaml });
    await once(registryServer.listen(0, '127.0.0.1'), 'listening');
    const { port } = registryServer.address() as AddressInfo;
    servers = await setupTestServers(
      {
        xpack: {
          // SLO's resource installer can retry after Elasticsearch shuts down.
          slo: { enabled: false },
          actions: { catalog: { enabled: true, registryUrl: `http://127.0.0.1:${port}/registry` } },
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
      ]);
    }
  });

  it('fetches, stores, and registers a new connector type from an empty index', async () => {
    if (!servers || !mockCaptured.start) {
      throw new Error('The Actions start contract and test servers are required');
    }
    const actionsStart = mockCaptured.start;

    await actionsStart.whenCatalogReady();

    expect(actionsStart.getAllTypes()).toContain(id);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('/registry/search?');
    expect(paths[1]).toBe(`/registry${downloadPath}`);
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
