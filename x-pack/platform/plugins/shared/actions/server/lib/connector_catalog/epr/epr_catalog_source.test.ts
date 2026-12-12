/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { PackageRegistryClient } from '@kbn/package-registry-plugin/server';
import type { ServedPackage, SigningKey } from '@kbn/package-registry-plugin/server/test_helpers';
import {
  createFakeRegistryReader,
  createTestRegistryClient,
  generateSigningKey,
  preloadOpenpgp,
  sha256,
  signZip,
} from '@kbn/package-registry-plugin/server/test_helpers';
import { createEprCatalogSource } from './epr_catalog_source';
import { buildCatalogPackageZip } from './test_helpers/catalog_package';

const REGISTRY_URL = 'http://registry.test';
const PACKAGE_NAME = 'kibana_connector_specs';

const definitionYaml = 'id: .abuseipdb\nversion: "1.1"\n';
const icon = Buffer.from('<svg/>');

describe('createEprCatalogSource', () => {
  // The actions unit tests run under jsdom, where openpgp fails to load without this.
  beforeAll(preloadOpenpgp);

  let keys: SigningKey;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let served: ServedPackage[];
  let read: jest.Mock;

  const servePackage = async (
    version: string,
    {
      catalogVersion = version,
      signer = keys,
    }: { catalogVersion?: string; signer?: SigningKey } = {}
  ): Promise<ServedPackage> => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version,
      catalogVersion,
      definitions: [{ id: '.abuseipdb', version: '1.1', yaml: definitionYaml }],
      icons: { '.abuseipdb': icon },
    });
    const pkg = { name: PACKAGE_NAME, version, zip, signature: await signZip(zip, signer) };
    served.push(pkg);
    return pkg;
  };

  // The package registry's client, reading from a fake registry.
  const createClient = (): PackageRegistryClient =>
    createTestRegistryClient({
      read,
      armoredPublicKey: keys.publicKey.armor(),
      registryUrl: REGISTRY_URL,
    });

  const createSource = (maxUnpackedBytes = 1024 * 1024, includePrerelease = false) =>
    createEprCatalogSource({
      client: createClient(),
      packageName: PACKAGE_NAME,
      includePrerelease,
      maxUnpackedBytes,
      logger,
    });

  beforeAll(async () => {
    keys = await generateSigningKey();
  });

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    served = [];
    read = jest.fn(createFakeRegistryReader(served));
  });

  it('serves the catalog of the highest compatible version', async () => {
    await servePackage('1.2.0');
    await servePackage('1.10.0');
    await servePackage('1.9.0');

    const raw = await createSource().getManifest();

    expect(JSON.parse(raw).catalogVersion).toBe('1.10.0');
    expect(read).toHaveBeenCalledWith(
      `${REGISTRY_URL}/epr/${PACKAGE_NAME}/${PACKAGE_NAME}-1.10.0.zip`,
      expect.anything()
    );
    expect(logger.info).toHaveBeenCalledWith(
      `Loaded ${PACKAGE_NAME}-1.10.0 from ${REGISTRY_URL}: 3 catalog file(s), package signed by key ${keys.publicKey.getKeyID().toHex()}`
    );
  });

  it('reads the latest version without downloading a package', async () => {
    await servePackage('1.2.0');
    await servePackage('1.10.0');

    await expect(createSource().getLatestVersion?.()).resolves.toBe('1.10.0');
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toMatch(new RegExp(`^${REGISTRY_URL}/search\\?`));
  });

  it('opens the version it listed for the next manifest, without listing again', async () => {
    await servePackage('1.0.0');
    const source = createSource();
    await expect(source.getLatestVersion?.()).resolves.toBe('1.0.0');
    // Published between the version check and the download: the sync compared 1.0.0.
    await servePackage('1.1.0');

    expect(JSON.parse(await source.getManifest()).catalogVersion).toBe('1.0.0');
    expect(read.mock.calls.filter(([url]) => url.includes('/search'))).toHaveLength(1);
    // A later manifest lists again.
    expect(JSON.parse(await source.getManifest()).catalogVersion).toBe('1.1.0');
  });

  it('skips a prerelease version unless includePrerelease is set', async () => {
    await servePackage('1.9.0');
    await servePackage('2.0.0-beta.1');

    expect(JSON.parse(await createSource().getManifest()).catalogVersion).toBe('1.9.0');
    expect(JSON.parse(await createSource(1024 * 1024, true).getManifest()).catalogVersion).toBe(
      '2.0.0-beta.1'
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

  it('requires a verified signature, and serves none of the files of a refused package', async () => {
    await servePackage('1.0.0', { signer: await generateSigningKey() });
    const source = createSource();

    await expect(source.getManifest()).rejects.toThrow(
      `The signature of ${PACKAGE_NAME}-1.0.0 does not verify`
    );
    await expect(
      source.getAsset({ path: 'icons/abuseipdb.svg', sha256: sha256(icon) })
    ).rejects.toThrow('Read the connector catalog manifest before its files');
  });

  it('refuses a package without a signature, unlike Fleet', async () => {
    delete (await servePackage('1.0.0')).signature;

    await expect(createSource().getManifest()).rejects.toThrow(
      `${PACKAGE_NAME}-1.0.0 has no signature file`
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
      `No version of ${PACKAGE_NAME} in ${REGISTRY_URL} supports this Kibana`
    );
  });

  it('bounds the unpacked size of the catalog', async () => {
    await servePackage('1.0.0');

    await expect(createSource(100).getManifest()).rejects.toThrow(
      'The package files exceed the limit of 100 bytes'
    );
  });

  it('passes the abort signal to every read', async () => {
    await servePackage('1.0.0');
    const { signal } = new AbortController();

    await createSource().getManifest({ signal });

    expect(read.mock.calls.length).toBe(3);
    for (const [, options] of read.mock.calls) {
      expect(options).toEqual({ signal });
    }
  });

  it('reads files from the catalog folder of the last manifest only', async () => {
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
    await expect(source.getAsset({ path: '../docs/README.md', sha256: '' })).rejects.toThrow(
      'has no catalog file'
    );
  });
});
