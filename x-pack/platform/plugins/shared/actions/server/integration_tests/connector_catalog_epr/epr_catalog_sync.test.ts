/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import type { Server } from 'http';
import { createServer } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  getSupertest,
} from '@kbn/core-test-helpers-kbn-server';
import { kibanaPackageJson } from '@kbn/repo-info';
import type { RecordingProxy, SigningKey } from '@kbn/package-registry-plugin/server/test_helpers';
import {
  close,
  createRecordingProxy,
  generateSigningKey,
  listen,
  sha256,
  signZip,
} from '@kbn/package-registry-plugin/server/test_helpers';
import { buildCatalogPackageZip } from '../../lib/connector_catalog/epr/test_helpers/catalog_package';

const PACKAGE_NAME = 'kibana_connector_type_catalog';
const CATALOG_INDEX = '.kibana_connector_type_catalog';
// The shipped spec already registers .abuseipdb, and the loader skips ids that exist.
const CATALOG_TYPE_ID = '.abuseipdb_epr';
const CONNECTOR_ID = 'epr-catalog-connector';

const ICON = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');

const abuseIpdbYaml = readFileSync(
  join(
    REPO_ROOT,
    'x-pack/platform/plugins/shared/actions/server/lib/declarative_connectors/__fixtures__/abuseipdb-1.1.0.yaml'
  ),
  'utf8'
)
  .replace('id: .abuseipdb', `id: ${CATALOG_TYPE_ID}`)
  // The package keeps the icon next to the definition, as icon.svg.
  .replace('path: 1.1.svg', 'path: icon.svg')
  .replace(/contentHash: sha256:[a-f0-9]{64}/, `contentHash: sha256:${sha256(ICON)}`);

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
  // Every registry request must go through xpack.packageRegistry.proxyUrl.
  let proxy: RecordingProxy;
  let proxyUrl: string;
  let keyDir: string;
  // Stands in for Elastic's GPG key: it signs the packages, and Kibana reads its public half
  // from xpack.packageRegistry.gpgKeyPath, as Fleet reads its key.
  let signingKey: SigningKey;
  let served: ServedPackage[] = [];
  const registryRequests: string[] = [];
  const apiRequests: string[] = [];

  const servePackage = async (
    version: string,
    { signer = signingKey }: { signer?: SigningKey } = {}
  ) => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version,
      definitions: [{ id: CATALOG_TYPE_ID, version: '1.1.0', yaml: abuseIpdbYaml }],
      icons: { [CATALOG_TYPE_ID]: ICON },
      // The source checks the running Kibana against this range in the signed package.
      kibanaVersionRange: `^${kibanaPackageJson.version.split('-')[0]}`,
    });
    served = [{ version, zip, signature: await signZip(zip, signer) }];
  };

  const startKibana = async (registryUrl: string, apiUrl: string): Promise<Root> => {
    const kibana = createRootWithCorePlugins(
      {
        xpack: {
          actions: {
            catalog: { enabled: true },
            preconfigured: {
              [CONNECTOR_ID]: {
                name: 'Connector from the EPR catalog',
                actionTypeId: CATALOG_TYPE_ID,
                config: { baseUrl: apiUrl },
                secrets: { authType: 'api_key_header', Key: 'test-key' },
              },
            },
          },
          packageRegistry: {
            registryUrl,
            proxyUrl,
            gpgKeyPath: join(keyDir, 'GPG-KEY-elasticsearch'),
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
    const { found, _source: source } = await esServer.es
      .getClient()
      .get({ index: CATALOG_INDEX, id: 'manifest' }, { ignore: [404] });
    if (!found) {
      return undefined;
    }
    const { raw } = source as { raw: string };
    return JSON.parse(raw).catalogVersion;
  };

  beforeAll(async () => {
    signingKey = await generateSigningKey();
    keyDir = await mkdtemp(join(tmpdir(), 'epr-catalog-'));
    await writeFile(join(keyDir, 'GPG-KEY-elasticsearch'), signingKey.publicKey.armor());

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
    proxy = createRecordingProxy();
    proxyUrl = await listen(proxy.server);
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

  afterAll(async () => {
    await root?.shutdown().catch(() => {});
    await esServer?.stop().catch(() => {});
    await close(registry);
    await close(mockApi);
    await close(proxy?.server);
    if (keyDir) {
      await rm(keyDir, { recursive: true, force: true });
    }
  });

  it('registers a type from a signed package, runs it, skips the sync when a catalog is stored, and refuses an untrusted package', async () => {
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
    // The registry plugin reads through its own proxy setting, so the proxy saw each request.
    expect(proxy.requests.map((url) => new URL(url).pathname)).toEqual(
      expect.arrayContaining(firstPackageRequests)
    );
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

    // Second start: a catalog is stored, so start sends no request, even with a newer package.
    // Updates are left to the refresh task.
    await servePackage('1.2.0');
    registryRequests.length = 0;
    const second = await startKibana(registryUrl, apiUrl);
    await waitForType(second);

    expect(registryRequests).toEqual([]);
    expect(await getStoredCatalogVersion()).toBe('1.1.0');

    await second.shutdown();
    root = undefined;

    // Third start, with no catalog stored: a package signed by a key Kibana does not trust is
    // refused, and nothing is stored.
    await esServer.es.getClient().delete({ index: CATALOG_INDEX, id: 'manifest', refresh: true });
    await servePackage('1.3.0', { signer: await generateSigningKey() });
    registryRequests.length = 0;
    const third = await startKibana(registryUrl, apiUrl);
    const signaturePath = `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.3.0.zip.sig`;
    await waitFor(
      async () => (registryRequests.includes(signaturePath) ? true : undefined),
      'the signature request'
    );
    // Requests wait for the catalog load, which runs after the sync.
    const typeIds = await waitFor(() => getTypeIds(third), 'the connector types');

    expect(typeIds).not.toContain(CATALOG_TYPE_ID);
    expect(await getStoredCatalogVersion()).toBeUndefined();
  });
});
