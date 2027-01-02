/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IncomingHttpHeaders, Server } from 'http';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { errors } from '@elastic/elasticsearch';
import { getSupertest } from '@kbn/core-test-helpers-kbn-server';
import type { ElasticsearchClient } from '@kbn/core/server';
import { asSpaceId } from '@kbn/core-spaces-common';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { TestElasticsearchUtils, TestKibanaUtils } from '@kbn/core-test-helpers-kbn-server';
import type { PluginStartContract } from '../plugin';
import {
  CONNECTOR_TYPE_CATALOG_INDEX,
  createConnectorCatalogStorage,
} from '../lib/connector_catalog';
import { loadFixture } from '../lib/declarative_connectors/__fixtures__/load_fixture';
import { retry, setupTestServers } from './lib';

const mockCaptured: { start?: PluginStartContract } = {};

// Captures the real start contract. The plugin loader imports `ActionsPlugin` from './plugin'.
jest.mock('../plugin', () => {
  const actual = jest.requireActual('../plugin');
  class CapturingActionsPlugin extends actual.ActionsPlugin {
    public start(...args: unknown[]) {
      const contract = super.start(...args);
      mockCaptured.start = contract;
      return contract;
    }
  }
  return { ...actual, ActionsPlugin: CapturingActionsPlugin };
});

const CATALOG_TYPE_ID = '.declarative-abuseipdb';
const CONNECTOR_ID = 'catalog-spec-connector';
const PINNED_CONNECTOR_KEY = 'pinned-key';
const EVENT_LOG_INDEX = '.kibana-event-log-*';

interface ReceivedRequest {
  method?: string;
  path: string;
  headers: IncomingHttpHeaders;
}

interface ExecuteEventSource {
  event?: { outcome?: string };
  kibana?: { saved_objects?: Array<{ id?: string }>; action?: { spec_version?: string } };
}

describe('Connector catalog at start', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;
  let actionsStart: PluginStartContract;
  let mockApi: Server;
  let savedAxiosDefaultsAdapter: typeof axios.defaults.adapter;
  const receivedRequests: ReceivedRequest[] = [];

  const findSuccessfulExecuteEvents = async (
    connectorId: string = CONNECTOR_ID
  ): Promise<ExecuteEventSource[]> => {
    const esClient: ElasticsearchClient = esServer.es.getClient();
    try {
      const response = await esClient.search<ExecuteEventSource>({
        index: EVENT_LOG_INDEX,
        size: 100,
        query: {
          bool: {
            filter: [
              { term: { 'event.provider': 'actions' } },
              { term: { 'event.action': 'execute' } },
            ],
          },
        },
      });
      return response.hits.hits
        .map(({ _source }) => _source)
        .filter((source): source is ExecuteEventSource => source !== undefined)
        .filter(
          (source) =>
            source.event?.outcome === 'success' &&
            source.kibana?.saved_objects?.some(({ id }) => id === connectorId)
        );
    } catch (error) {
      // The event log index is created lazily.
      if (error instanceof errors.ResponseError && error.statusCode === 404) {
        return [];
      }
      throw error;
    }
  };

  beforeAll(async () => {
    // needed to prevent the dreaded Error: Cross origin http://localhost forbidden
    // see: https://github.com/axios/axios/issues/1754#issuecomment-572778305
    savedAxiosDefaultsAdapter = axios.defaults.adapter;
    axios.defaults.adapter = 'http';

    mockApi = createServer((request, response) => {
      const { method, url = '', headers } = request;
      receivedRequests.push({ method, path: url.split('?')[0], headers });
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ data: { ipAddress: '8.8.8.8', abuseConfidenceScore: 0 } }));
    });
    await new Promise<void>((resolve) => mockApi.listen(0, '127.0.0.1', resolve));
    const { port } = mockApi.address() as AddressInfo;

    const setupResult = await setupTestServers(
      {
        xpack: {
          actions: {
            catalog: { enabled: true },
            preconfigured: {
              [CONNECTOR_ID]: {
                name: 'Catalog spec connector',
                actionTypeId: CATALOG_TYPE_ID,
                config: { baseUrl: `http://127.0.0.1:${port}` },
                secrets: { authType: 'api_key_header', Key: 'test-key' },
              },
            },
          },
        },
      },
      {
        dev: true,
        beforeKibanaStart: async (esClient) => {
          const storage = createConnectorCatalogStorage({
            esClient,
            logger: loggingSystemMock.createLogger(),
          });
          // The adapter creates the template and the index on the first write.
          const yaml11 = loadFixture('abuseipdb-1.1.0.yaml').replace(
            'id: .abuseipdb',
            `id: ${CATALOG_TYPE_ID}`
          );
          // Each stored version calls its own API path so the mock API shows which one ran.
          // 1.0.0 is superseded by 1.0.1, so a connector pinned to 1.0 must never reach /api/v0/.
          const yaml100 = yaml11
            .replace('version: 1.1.0', 'version: 1.0.0')
            .replaceAll('/api/v2/', '/api/v0/');
          const yaml101 = yaml11
            .replace('version: 1.1.0', 'version: 1.0.1')
            .replaceAll('/api/v2/', '/api/v1/');
          await storage.createDefinition({
            connectorId: CATALOG_TYPE_ID,
            version: '1.0.0',
            yaml: yaml100,
            contentHash: 'sha256:abuseipdb-1.0.0',
            catalogVersion: '2026.11.1',
          });
          await storage.createDefinition({
            connectorId: CATALOG_TYPE_ID,
            version: '1.0.1',
            yaml: yaml101,
            contentHash: 'sha256:abuseipdb-1.0.1',
            catalogVersion: '2026.11.1',
          });
          await storage.createDefinition({
            connectorId: CATALOG_TYPE_ID,
            version: '1.1.0',
            yaml: yaml11,
            contentHash: 'sha256:abuseipdb-1.1.0',
            catalogVersion: '2026.11.1',
          });
          await storage.replaceManifest({
            raw: JSON.stringify({
              connectors: [
                { id: CATALOG_TYPE_ID, version: '1.0.0' },
                { id: CATALOG_TYPE_ID, version: '1.0.1' },
                { id: CATALOG_TYPE_ID, version: '1.1.0' },
              ],
            }),
          });
          await esClient.indices.refresh({ index: CONNECTOR_TYPE_CATALOG_INDEX });
        },
      }
    );
    esServer = setupResult.esServer;
    kibanaServer = setupResult.kibanaServer;

    if (!mockCaptured.start) {
      throw new Error('The actions start contract was not captured.');
    }
    actionsStart = mockCaptured.start;
  });

  afterAll(async () => {
    axios.defaults.adapter = savedAxiosDefaultsAdapter;
    if (mockApi) {
      await new Promise((resolve) => mockApi.close(resolve));
    }
    if (kibanaServer) {
      await kibanaServer.stop();
    }
    if (esServer) {
      await esServer.stop();
    }
  });

  it('registers one type for all stored versions and runs the unpinned connector on the newest', async () => {
    await actionsStart.whenCatalogReady();

    expect(actionsStart.getAllTypes().filter((id) => id === CATALOG_TYPE_ID)).toHaveLength(1);

    const response = await actionsStart
      .getUnsecuredActionsClient()
      .bulkEnqueueExecution('functional_tester', [
        {
          id: CONNECTOR_ID,
          params: { subAction: 'checkIp', subActionParams: { ipAddress: '8.8.8.8' } },
        },
      ]);
    expect(response.errors).toBe(false);

    await retry(async () => {
      const events = await findSuccessfulExecuteEvents();
      expect(events.length).toBeGreaterThan(0);
    });

    const checkIpRequests = receivedRequests.filter(
      ({ method, path }) => method === 'GET' && path === '/api/v2/check'
    );
    expect(checkIpRequests.length).toBeGreaterThan(0);
    expect(checkIpRequests[0].headers.key).toBe('test-key');
    expect(receivedRequests.some(({ path }) => path === '/api/v1/check')).toBe(false);
  });

  it('runs a connector pinned to 1.0 on its highest patch 1.0.1 through Task Manager', async () => {
    await actionsStart.whenCatalogReady();

    const { port } = mockApi.address() as AddressInfo;
    const createResponse = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'Pinned catalog spec connector',
        connector_type_id: CATALOG_TYPE_ID,
        spec_version: '1.0',
        config: { baseUrl: `http://127.0.0.1:${port}` },
        secrets: { authType: 'api_key_header', Key: PINNED_CONNECTOR_KEY },
      })
      .expect(200);
    const { id: pinnedConnectorId, spec_version: specVersion } = createResponse.body;
    expect(specVersion).toBe('1.0');

    // Saved connectors cannot run through the unsecured client, which only accepts preconfigured ones.
    const actionsClient = await actionsStart.getActionsClientWithRequest(
      httpServerMock.createKibanaRequest()
    );
    const response = await actionsClient.bulkEnqueueExecution([
      {
        id: pinnedConnectorId,
        actionTypeId: CATALOG_TYPE_ID,
        spaceId: asSpaceId('default'),
        executionId: uuidv4(),
        apiKey: null,
        params: { subAction: 'checkIp', subActionParams: { ipAddress: '8.8.8.8' } },
      },
    ]);
    expect(response.errors).toBe(false);

    await retry(async () => {
      const events = await findSuccessfulExecuteEvents(pinnedConnectorId);
      expect(events.length).toBeGreaterThan(0);
    });

    const pinnedRequests = receivedRequests.filter(
      ({ method, path, headers }) =>
        method === 'GET' && path === '/api/v1/check' && headers.key === PINNED_CONNECTOR_KEY
    );
    expect(pinnedRequests.length).toBeGreaterThan(0);
    // The superseded patch 1.0.0 is never built, so its path is never called.
    expect(receivedRequests.some(({ path }) => path === '/api/v0/check')).toBe(false);

    const [event] = await findSuccessfulExecuteEvents(pinnedConnectorId);
    expect(event.kibana?.action?.spec_version).toBe('1.0.1');
  });

  it('pins the newest minor for a major selector and returns pins, never patch versions', async () => {
    await actionsStart.whenCatalogReady();

    const { port } = mockApi.address() as AddressInfo;
    const createResponse = await getSupertest(kibanaServer.root, 'post', '/api/actions/connector')
      .set('kbn-xsrf', 'kibana')
      .send({
        name: 'Major selector catalog spec connector',
        connector_type_id: CATALOG_TYPE_ID,
        spec_version: '1',
        config: { baseUrl: `http://127.0.0.1:${port}` },
        secrets: { authType: 'api_key_header', Key: PINNED_CONNECTOR_KEY },
      })
      .expect(200);
    expect(createResponse.body.spec_version).toBe('1.1');

    const specResponse = await getSupertest(
      kibanaServer.root,
      'get',
      `/internal/actions/connector_types/${CATALOG_TYPE_ID}/spec?version=1.0`
    )
      .set('kbn-xsrf', 'kibana')
      .set('x-elastic-internal-origin', 'kibana')
      .expect(200);
    expect(specResponse.body.metadata.spec_version).toBe('1.0');
  });
});
