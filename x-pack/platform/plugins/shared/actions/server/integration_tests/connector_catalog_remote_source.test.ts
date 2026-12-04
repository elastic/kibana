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
const definitionUrl = 'definitions/abuseipdb.yaml';
const catalogVersion = '2026.11.1';
const contentHash = `sha256:${'a'.repeat(64)}`;
const yaml = loadFixture('abuseipdb-1.1.yaml').replace('id: .abuseipdb', `id: ${id}`);
const raw = JSON.stringify({
  catalogVersion,
  connectors: [{ id, version, definitionUrl, contentHash }],
});

describe('Connector catalog remote sync at start', () => {
  const defaultAdapter = axios.defaults.adapter;
  const paths: string[] = [];
  const catalogServer = createServer(({ url }, res) => {
    paths.push(url ?? '');
    if (url === '/catalog/manifest.json') {
      res.end(raw);
    } else if (url === `/catalog/${definitionUrl}`) {
      res.end(yaml);
    } else {
      res.writeHead(404).end();
    }
  });
  let servers: Awaited<ReturnType<typeof setupTestServers>> | undefined;

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    await once(catalogServer.listen(0, '127.0.0.1'), 'listening');
    const { port } = catalogServer.address() as AddressInfo;
    servers = await setupTestServers(
      {
        xpack: {
          // SLO's resource installer can retry after Elasticsearch shuts down.
          slo: { enabled: false },
          actions: { catalog: { enabled: true, url: `http://127.0.0.1:${port}/catalog` } },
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
        new Promise<void>((resolve) => catalogServer.close(() => resolve())),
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
    expect(paths).toEqual(['/catalog/manifest.json', `/catalog/${definitionUrl}`]);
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
