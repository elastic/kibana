/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { EprCatalogSourceOptions } from './epr_catalog_source';
import { createEprCatalogSource } from './epr_catalog_source';
import type { SigningKey } from './test_utils/signed_package';
import {
  buildCatalogPackageZip,
  generateSigningKey,
  sha256,
  signZip,
} from './test_utils/signed_package';

const REGISTRY_URL = 'http://registry.test';
const PACKAGE_NAME = 'kibana_connector_specs';
const KIBANA_VERSION = '9.5.0';

const definitionYaml = 'id: .abuseipdb\nversion: "1.1"\n';
const icon = Buffer.from('<svg/>');

const buildZip = (
  version: string,
  catalogVersion = version,
  kibanaVersionRange?: string | null
): Promise<Buffer> =>
  buildCatalogPackageZip({
    packageName: PACKAGE_NAME,
    version,
    catalogVersion,
    kibanaVersionRange,
    definitions: [{ id: '.abuseipdb', version: '1.1', yaml: definitionYaml }],
    icons: { '.abuseipdb': icon },
  });

interface ServedPackage {
  version: string;
  zip: Buffer;
  signature?: string;
  download?: string;
}

describe('createEprCatalogSource', () => {
  let keys: SigningKey;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let served: ServedPackage[];
  let readMock: jest.Mock<Promise<Buffer>, [string, { signal?: AbortSignal }?]>;

  const servePackage = async (
    version: string,
    {
      catalogVersion = version,
      signer = keys,
      kibanaVersionRange,
    }: { catalogVersion?: string; signer?: SigningKey; kibanaVersionRange?: string | null } = {}
  ): Promise<ServedPackage> => {
    const zip = await buildZip(version, catalogVersion, kibanaVersionRange);
    const pkg = { version, zip, signature: await signZip(zip, signer) };
    served.push(pkg);
    return pkg;
  };

  const createSource = (overrides: Partial<EprCatalogSourceOptions> = {}) =>
    createEprCatalogSource({
      registryUrl: REGISTRY_URL,
      packageName: PACKAGE_NAME,
      kibanaVersion: KIBANA_VERSION,
      readPublicKey: async () => keys.publicKey.armor(),
      read: readMock,
      maxUnpackedBytes: 1024 * 1024,
      logger,
      ...overrides,
    });

  beforeAll(async () => {
    keys = await generateSigningKey();
  });

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    served = [];
    // Stands in for the actions reader, which applies the proxy, TLS and allowedHosts settings.
    readMock = jest.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === '/search') {
        return Buffer.from(
          JSON.stringify(
            served.map(({ version, signature, download }) => ({
              name: PACKAGE_NAME,
              version,
              download: download ?? `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-${version}.zip`,
              ...(signature && {
                signature_path: `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-${version}.zip.sig`,
              }),
            }))
          )
        );
      }
      for (const { version, zip, signature } of served) {
        const zipPath = `/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-${version}.zip`;
        if (url.pathname === zipPath) {
          return zip;
        }
        if (url.pathname === `${zipPath}.sig` && signature) {
          return Buffer.from(signature);
        }
      }
      throw new Error(`Failed to read connector catalog file ${input}: HTTP 404`);
    });
  });

  it('serves the catalog of the highest compatible version, filtered by the Kibana version', async () => {
    await servePackage('1.2.0');
    await servePackage('1.10.0');
    await servePackage('1.9.0');
    const source = createSource();

    const raw = await source.getManifest();

    expect(JSON.parse(raw).catalogVersion).toBe('1.10.0');
    const searchUrl = new URL(readMock.mock.calls[0][0]);
    expect(searchUrl.searchParams.get('package')).toBe(PACKAGE_NAME);
    expect(searchUrl.searchParams.get('kibana.version')).toBe(KIBANA_VERSION);
    expect(readMock).toHaveBeenCalledWith(
      `${REGISTRY_URL}/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.10.0.zip`,
      expect.anything()
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining(
        `Loaded ${PACKAGE_NAME}-1.10.0 from ${REGISTRY_URL}: 3 catalog file(s), package signed by key ${keys.publicKey.getKeyID().toHex()}`
      )
    );
  });

  it('serves the manifest, definitions and assets from the same verified package', async () => {
    await servePackage('1.0.0');
    const source = createSource();
    const raw = await source.getManifest();
    const [{ id, version, definitionUrl, contentHash }] = JSON.parse(raw).connectors;

    const yaml = await source.getDefinition({ id, version, path: definitionUrl, contentHash });
    const asset = await source.getAsset({ path: 'icons/abuseipdb.svg', sha256: sha256(icon) });

    expect(contentHash).toBe(`sha256:${sha256(definitionYaml)}`);
    expect(yaml).toBe(definitionYaml);
    expect(asset.equals(icon)).toBe(true);
  });

  it('refuses the catalog when the key cannot be read, unlike Fleet', async () => {
    await servePackage('1.0.0');
    const source = createSource({
      readPublicKey: async () => {
        throw new Error('Unable to read the GPG key');
      },
    });

    await expect(source.getManifest()).rejects.toThrow('Unable to read the GPG key');
    await expect(
      source.getAsset({ path: 'icons/abuseipdb.svg', sha256: sha256(icon) })
    ).rejects.toThrow('Read the connector catalog manifest before its files');
  });

  it('rejects a package signed by another key and serves none of its files', async () => {
    await servePackage('1.0.0', { signer: await generateSigningKey() });
    const source = createSource();

    await expect(source.getManifest()).rejects.toThrow(
      `The signature of ${PACKAGE_NAME}-1.0.0 does not verify`
    );
    await expect(
      source.getAsset({ path: 'icons/abuseipdb.svg', sha256: sha256(icon) })
    ).rejects.toThrow('Read the connector catalog manifest before its files');
  });

  it('rejects a package changed after signing', async () => {
    const pkg = await servePackage('1.0.0');
    pkg.zip = Buffer.concat([pkg.zip, Buffer.from([0])]);

    await expect(createSource().getManifest()).rejects.toThrow('does not verify');
  });

  it('rejects a package without a signature file before downloading it, unlike Fleet', async () => {
    const pkg = await servePackage('1.0.0');
    delete pkg.signature;

    await expect(createSource().getManifest()).rejects.toThrow(
      `${PACKAGE_NAME}-1.0.0 has no signature file`
    );
    expect(readMock).not.toHaveBeenCalledWith(expect.stringMatching(/\.zip$/), expect.anything());
  });

  it('sends the Kibana version without a build suffix, as Fleet does', async () => {
    await servePackage('1.0.0');

    await createSource({ kibanaVersion: `${KIBANA_VERSION}-SNAPSHOT` }).getManifest();

    const searchUrl = new URL(readMock.mock.calls[0][0]);
    expect(searchUrl.searchParams.get('kibana.version')).toBe(KIBANA_VERSION);
  });

  it('checks the Kibana version range in the signed package again, and serves none of its files', async () => {
    // EPR listed it, but the package manifest does not support this Kibana.
    await servePackage('1.0.0', { kibanaVersionRange: '^9.6.0' });
    const source = createSource();

    await expect(source.getManifest()).rejects.toThrow(
      `${PACKAGE_NAME}-1.0.0 supports Kibana ^9.6.0, not ${KIBANA_VERSION}`
    );
    await expect(
      source.getAsset({ path: 'icons/abuseipdb.svg', sha256: sha256(icon) })
    ).rejects.toThrow('Read the connector catalog manifest before its files');
  });

  it('rejects a package without a Kibana version range', async () => {
    await servePackage('1.0.0', { kibanaVersionRange: null });

    await expect(createSource().getManifest()).rejects.toThrow(
      `${PACKAGE_NAME}-1.0.0 has no valid Kibana version range in conditions.kibana.version`
    );
  });

  it('rejects a manifest whose catalogVersion is not the package version', async () => {
    await servePackage('1.1.0', { catalogVersion: '1.0.0' });

    await expect(createSource().getManifest()).rejects.toThrow(
      `The catalogVersion of ${PACKAGE_NAME}-1.1.0 must be "1.1.0", got "1.0.0"`
    );
  });

  it('fails when no version supports this Kibana', async () => {
    await expect(createSource().getManifest()).rejects.toThrow(
      `No version of ${PACKAGE_NAME} on ${REGISTRY_URL} supports Kibana ${KIBANA_VERSION}`
    );
  });

  it('does not download a package from another host', async () => {
    const pkg = await servePackage('1.0.0');
    pkg.download = 'https://elsewhere.test/package.zip';

    await expect(createSource().getManifest()).rejects.toThrow('is outside the registry');
    expect(readMock).not.toHaveBeenCalledWith(
      'https://elsewhere.test/package.zip',
      expect.anything()
    );
  });

  it('rejects a package that unpacks over the size limit', async () => {
    await servePackage('1.0.0');

    await expect(createSource({ maxUnpackedBytes: 100 }).getManifest()).rejects.toThrow(
      'The package files exceed the limit of 100 bytes'
    );
  });

  it('passes the abort signal to every read', async () => {
    await servePackage('1.0.0');
    const { signal } = new AbortController();

    await createSource().getManifest({ signal });

    expect(readMock.mock.calls.length).toBeGreaterThan(1);
    for (const [, options] of readMock.mock.calls) {
      expect(options).toEqual({ signal });
    }
  });

  it('reads files from the package of the last manifest only', async () => {
    await servePackage('1.0.0');
    const source = createSource();
    await source.getManifest();

    await expect(
      source.getDefinition({
        id: '.x',
        version: '1.0',
        path: 'definitions/x.yaml',
        contentHash: '',
      })
    ).rejects.toThrow(`${PACKAGE_NAME}-1.0.0 has no catalog file "definitions/x.yaml"`);
    // Files outside the catalog folder are not served.
    await expect(source.getAsset({ path: '../docs/README.md', sha256: '' })).rejects.toThrow(
      'has no catalog file'
    );
  });
});
