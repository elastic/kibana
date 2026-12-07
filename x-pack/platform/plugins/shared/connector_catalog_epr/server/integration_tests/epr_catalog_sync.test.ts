/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import { readFileSync } from 'fs';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import type { Server } from 'http';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import * as proxy from 'proxy';
import { tmpdir } from 'os';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  getSupertest,
} from '@kbn/core-test-helpers-kbn-server';
import type { SigningKey } from '../test_utils/signed_package';
import { buildCatalogPackageZip, generateSigningKey, signZip } from '../test_utils/signed_package';

const PACKAGE_NAME = 'kibana_connector_specs';
const CATALOG_INDEX = '.kibana_connector_type_catalog';
// The shipped spec already registers .abuseipdb, and the loader skips ids that exist.
const CATALOG_TYPE_ID = '.abuseipdb-epr';
const CONNECTOR_ID = 'epr-catalog-connector';

const abuseIpdbYaml = readFileSync(
  join(
    REPO_ROOT,
    'x-pack/platform/plugins/shared/actions/server/lib/declarative_connectors/__fixtures__/abuseipdb-1.1.yaml'
  ),
  'utf8'
).replace('id: .abuseipdb', `id: ${CATALOG_TYPE_ID}`);

type Root = ReturnType<typeof createRootWithCorePlugins>;

interface ServedPackage {
  version: string;
  zip: Buffer;
  signature: string;
}

const waitFor = async <T>(read: () => Promise<T | undefined>, what: string): Promise<T> => {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${what}`);
};

describe('Connector catalog synced from an EPR package', () => {
  let esServer: TestElasticsearchUtils;
  let root: Root | undefined;
  let registry: Server;
  let mockApi: Server;
  // Every registry request must go through xpack.actions.proxyUrl.
  let proxyServer: Server;
  let proxyUrl: string;
  const proxyRequests: string[] = [];
  let keyDir: string;
  let signingKey: SigningKey;
  // Stands in for the catalog key in the Kibana build. Dev mode accepts it from config.
  let manifestKey: SigningKey;
  let served: ServedPackage[] = [];
  const registryRequests: string[] = [];
  const apiRequests: string[] = [];

  const listen = async (server: Server): Promise<string> => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  const servePackage = async (
    version: string,
    { manifestSigner = manifestKey }: { manifestSigner?: SigningKey } = {}
  ) => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version,
      definitions: [{ id: CATALOG_TYPE_ID, version: '1.1', yaml: abuseIpdbYaml }],
      manifestSigningKey: manifestSigner,
    });
    served = [{ version, zip, signature: await signZip(zip, signingKey) }];
  };

  const startKibana = async (registryUrl: string, apiUrl: string): Promise<Root> => {
    const kibana = createRootWithCorePlugins(
      {
        xpack: {
          actions: {
            proxyUrl,
            catalog: { enabled: true, devPublicKeys: [manifestKey.publicKey.armor()] },
            preconfigured: {
              [CONNECTOR_ID]: {
                name: 'Connector from the EPR catalog',
                actionTypeId: CATALOG_TYPE_ID,
                config: { baseUrl: apiUrl },
                secrets: { authType: 'api_key_header', Key: 'test-key' },
              },
            },
          },
          connectorCatalogEpr: {
            enabled: true,
            registryUrl,
            publicKeyPath: join(keyDir, 'public.asc'),
          },
        },
        // Logs go to a file, as in Fleet's multi-instance tests. Plugins of the earlier,
        // stopped instances keep retrying for a while; on the console, Jest reports those logs
        // as "Cannot log after tests are done" and fails the run.
        logging: {
          appenders: {
            file: { type: 'file', fileName: join(keyDir, 'kibana.log'), layout: { type: 'json' } },
          },
          loggers: [{ name: 'root', appenders: ['file'] }],
        },
      },
      { oss: false, dev: true }
    );
    root = kibana;
    await kibana.preboot();
    await kibana.setup();
    await kibana.start();
    return kibana;
  };

  const getTypeIds = async (kibana: Root): Promise<string[] | undefined> => {
    const { status, body } = await getSupertest(kibana, 'get', '/api/actions/connector_types');
    return status === 200 ? body.map(({ id }: { id: string }) => id) : undefined;
  };

  const waitForType = (kibana: Root) =>
    waitFor(async () => {
      const ids = await getTypeIds(kibana);
      return ids?.includes(CATALOG_TYPE_ID) ? ids : undefined;
    }, `${CATALOG_TYPE_ID} to be registered`);

  const getStoredCatalogVersion = async (): Promise<string | undefined> => {
    const { _source: source } = await esServer.es
      .getClient()
      .get({ index: CATALOG_INDEX, id: 'manifest' });
    const { raw } = source as { raw: string };
    return JSON.parse(raw).catalogVersion;
  };

  // Under jsdom, axios picks its XHR adapter, which fails with "Cross origin ... forbidden" when
  // the connector calls the mock API. The actions integration tests set the Node adapter the same way.
  const savedAxiosAdapter = axios.defaults.adapter;

  beforeAll(async () => {
    axios.defaults.adapter = 'http';
    [signingKey, manifestKey] = await Promise.all([generateSigningKey(), generateSigningKey()]);
    keyDir = await mkdtemp(join(tmpdir(), 'epr-catalog-'));
    await writeFile(join(keyDir, 'public.asc'), signingKey.publicKey.armor());

    registry = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://registry');
      registryRequests.push(url.pathname);
      if (url.pathname === '/search') {
        response.setHeader('content-type', 'application/json');
        response.end(
          JSON.stringify(
            served.map(({ version }) => ({
              name: PACKAGE_NAME,
              version,
              download: `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-${version}.zip`,
              signature_path: `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-${version}.zip.sig`,
            }))
          )
        );
        return;
      }
      for (const { version, zip, signature } of served) {
        const zipPath = `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-${version}.zip`;
        if (url.pathname === zipPath) {
          response.end(zip);
          return;
        }
        if (url.pathname === `${zipPath}.sig`) {
          response.end(signature);
          return;
        }
      }
      response.statusCode = 404;
      response.end();
    });
    proxyServer = createServer();
    proxy.createProxy(proxyServer);
    // The proxy package forwards plain HTTP requests from this event, with the full target URL.
    proxyServer.prependListener('request', (request) => {
      proxyRequests.push(new URL(request.url ?? '/').pathname);
    });
    proxyUrl = await listen(proxyServer);
    mockApi = createServer((request, response) => {
      apiRequests.push(`${request.method} ${request.url?.split('?')[0]}`);
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ data: { ipAddress: '8.8.8.8', abuseConfidenceScore: 0 } }));
    });

    const { startES } = createTestServers({
      adjustTimeout: (timeout) => jest.setTimeout(timeout),
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
  });

  const close = (server: Server) =>
    server?.listening ? new Promise((resolve) => server.close(resolve)) : undefined;

  afterAll(async () => {
    axios.defaults.adapter = savedAxiosAdapter;
    await root?.shutdown().catch(() => {});
    await esServer?.stop().catch(() => {});
    await close(registry);
    await close(mockApi);
    await close(proxyServer);
    if (keyDir) {
      await rm(keyDir, { recursive: true, force: true });
    }
  });

  it('registers a type from a signed package, runs it, and refuses an older or untrusted catalog', async () => {
    const registryUrl = await listen(registry);
    const apiUrl = await listen(mockApi);

    // First start: the registry serves 1.1.0.
    await servePackage('1.1.0');
    const first = await startKibana(registryUrl, apiUrl);
    await waitForType(first);

    const firstPackageRequests = [
      '/search',
      `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.1.0.zip`,
      `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.1.0.zip.sig`,
    ];
    expect(registryRequests).toEqual(expect.arrayContaining(firstPackageRequests));
    // The EPR source reads through the actions network settings, so the proxy saw each request.
    expect(proxyRequests).toEqual(expect.arrayContaining(firstPackageRequests));
    expect(await getStoredCatalogVersion()).toBe('1.1.0');

    const { status, body } = await getSupertest(
      first,
      'post',
      `/api/actions/connector/${CONNECTOR_ID}/_execute`
    )
      .set('kbn-xsrf', 'true')
      .send({ params: { subAction: 'checkIp', subActionParams: { ipAddress: '8.8.8.8' } } });
    expect({ status, body: { status: body.status } }).toEqual({
      status: 200,
      body: { status: 'ok' },
    });
    expect(apiRequests).toContain('GET /api/v2/check');

    await first.shutdown();
    root = undefined;

    // Second start: the registry only serves an older signed package. The stored catalog stays.
    await servePackage('1.0.0');
    registryRequests.length = 0;
    const second = await startKibana(registryUrl, apiUrl);
    await waitForType(second);

    expect(registryRequests).toContain(`/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.0.0.zip`);
    expect(await getStoredCatalogVersion()).toBe('1.1.0');

    await second.shutdown();
    root = undefined;

    // Third start: a newer package whose manifest is signed by a key Kibana does not trust.
    await servePackage('1.2.0', { manifestSigner: await generateSigningKey() });
    registryRequests.length = 0;
    const third = await startKibana(registryUrl, apiUrl);
    await waitForType(third);

    expect(registryRequests).toContain(`/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.2.0.zip`);
    expect(await getStoredCatalogVersion()).toBe('1.1.0');
  });
});
