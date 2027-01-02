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
import { buildCatalogPackageZip, getIconMetadataYaml } from './test_helpers/catalog_package';

const REGISTRY_URL = 'http://registry.test';
const PACKAGE_NAME = 'kibana_connector_type_catalog';

const icon = Buffer.from('<svg/>');
const definitionYaml = `id: .abuseipdb\nversion: "1.1.0"\n${getIconMetadataYaml(icon)}`;

describe('createEprCatalogSource', () => {
  // The actions unit tests run under jsdom, where openpgp fails to load without this.
  beforeAll(preloadOpenpgp);

  let keys: SigningKey;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let served: ServedPackage[];
  let read: jest.Mock;

  const servePackage = async (
    version: string,
    { signer = keys }: { signer?: SigningKey } = {}
  ): Promise<ServedPackage> => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version,
      definitions: [{ id: '.abuseipdb', version: '1.1.0', yaml: definitionYaml }],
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
      `Loaded ${PACKAGE_NAME}-1.10.0 from ${REGISTRY_URL}: 2 catalog file(s), package signed by key ${keys.publicKey.getKeyID().toHex()}`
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
    const { connectors, typeMetadata } = JSON.parse(raw);
    const [{ id, version, definitionUrl, contentHash }] = connectors;

    const yaml = await source.getDefinition({ id, version, path: definitionUrl, contentHash });
    const asset = await source.getAsset({ path: 'abuseipdb/icon.svg', sha256: sha256(icon) });

    expect(definitionUrl).toBe('abuseipdb/1.1.0.yaml');
    expect(typeMetadata).toEqual({
      '.abuseipdb': { icon: { path: 'abuseipdb/icon.svg', contentHash: `sha256:${sha256(icon)}` } },
    });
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
      source.getAsset({ path: 'abuseipdb/icon.svg', sha256: sha256(icon) })
    ).rejects.toThrow('Read the connector catalog manifest before its files');
  });

  it('refuses a package without a signature, unlike Fleet', async () => {
    delete (await servePackage('1.0.0')).signature;

    await expect(createSource().getManifest()).rejects.toThrow(
      `${PACKAGE_NAME}-1.0.0 has no signature file`
    );
  });

  it('builds the manifest from every version of every connector, in a stable order', async () => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version: '1.0.0',
      definitions: [
        { id: '.virustotal', version: '2.0.0', yaml: 'id: .virustotal\nversion: "2.0.0"\n' },
        { id: '.abuseipdb', version: '1.10.0', yaml: 'id: .abuseipdb\nversion: 1.10.0\n' },
        {
          id: '.abuseipdb',
          version: '1.2.0',
          yaml: `id: .abuseipdb\nversion: "1.2.0"\n${getIconMetadataYaml(icon)}`,
        },
      ],
      icons: { '.abuseipdb': icon },
    });
    served.push({ name: PACKAGE_NAME, version: '1.0.0', zip, signature: await signZip(zip, keys) });

    const { connectors, typeMetadata } = JSON.parse(await createSource().getManifest());

    expect(
      connectors.map(({ id, version }: { id: string; version: string }) => `${id}@${version}`)
    ).toEqual(['.abuseipdb@1.10.0', '.abuseipdb@1.2.0', '.virustotal@2.0.0']);
    // The icon comes from the newest definition of the connector, which pins none here.
    expect(typeMetadata).toEqual({});
  });

  it('refuses a definition whose id does not match its folder', async () => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version: '1.0.0',
      definitions: [{ id: '.abuseipdb', version: '1.0.0', yaml: 'id: .other\nversion: "1.0.0"\n' }],
    });
    served.push({ name: PACKAGE_NAME, version: '1.0.0', zip, signature: await signZip(zip, keys) });

    await expect(createSource().getManifest()).rejects.toThrow(
      'The connector type definition "kibana/connector_type/abuseipdb/1.0.0.yaml" must have the id ".abuseipdb", got ".other"'
    );
  });

  it('ignores files outside kibana/connector_type, and non-definition files in it', async () => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version: '1.0.0',
      definitions: [
        { id: '.virustotal', version: '1.0.0', yaml: 'id: .virustotal\nversion: "1.0.0"\n' },
      ],
      icons: { '.virustotal': icon },
    });
    served.push({ name: PACKAGE_NAME, version: '1.0.0', zip, signature: await signZip(zip, keys) });

    const { connectors } = JSON.parse(await createSource().getManifest());

    expect(connectors.map(({ id }: { id: string }) => id)).toEqual(['.virustotal']);
  });

  it.each([
    ['a version that is not MAJOR.MINOR.PATCH', '.abuseipdb', '1.0'],
    ['a version with a prerelease tag', '.abuseipdb', '1.0.0-beta'],
    ['an id with a dash', '.foo-bar', '1.0.0'],
  ])('refuses a definition file with %s instead of dropping it', async (_name, id, version) => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version: '1.0.0',
      definitions: [{ id, version, yaml: `id: ${id}\nversion: "1.0.0"\n` }],
    });
    served.push({ name: PACKAGE_NAME, version: '1.0.0', zip, signature: await signZip(zip, keys) });

    await expect(createSource().getManifest()).rejects.toThrow(
      `The connector type definition "kibana/connector_type/${id.slice(1)}/${version}.yaml" must be named`
    );
  });

  it('names the MAJOR.MINOR.PATCH format when a definition file has a 2-part version', async () => {
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version: '1.0.0',
      definitions: [{ id: '.abuseipdb', version: '1.5', yaml: 'id: .abuseipdb\nversion: "1.5"\n' }],
    });
    served.push({ name: PACKAGE_NAME, version: '1.0.0', zip, signature: await signZip(zip, keys) });

    await expect(createSource().getManifest()).rejects.toThrow('<MAJOR.MINOR.PATCH>.yaml');
  });

  it('takes the icon from the highest version of a connector, comparing the patch as a number', async () => {
    const olderIcon = Buffer.from('<svg id="older"/>');
    const zip = await buildCatalogPackageZip({
      packageName: PACKAGE_NAME,
      version: '1.0.0',
      definitions: [
        {
          id: '.abuseipdb',
          version: '1.5.10',
          yaml: `id: .abuseipdb\nversion: "1.5.10"\n${getIconMetadataYaml(icon)}`,
        },
        {
          id: '.abuseipdb',
          version: '1.5.9',
          yaml: `id: .abuseipdb\nversion: "1.5.9"\n${getIconMetadataYaml(olderIcon)}`,
        },
      ],
      icons: { '.abuseipdb': icon },
    });
    served.push({ name: PACKAGE_NAME, version: '1.0.0', zip, signature: await signZip(zip, keys) });

    const { typeMetadata } = JSON.parse(await createSource().getManifest());

    expect(typeMetadata).toEqual({
      '.abuseipdb': { icon: { path: 'abuseipdb/icon.svg', contentHash: `sha256:${sha256(icon)}` } },
    });
  });

  it('reads each definition once from the package, so the size limit counts it once', async () => {
    await servePackage('1.0.0');
    // Room for the definition and the icon once each.
    const source = createSource(Buffer.byteLength(definitionYaml) + icon.length);
    const { connectors } = JSON.parse(await source.getManifest());
    const [{ id, version, definitionUrl, contentHash }] = connectors;

    await expect(
      source.getDefinition({ id, version, path: definitionUrl, contentHash })
    ).resolves.toBe(definitionYaml);
    await expect(
      source.getAsset({ path: 'abuseipdb/icon.svg', sha256: sha256(icon) })
    ).resolves.toEqual(icon);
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
        version: '1.0.0',
        path: 'abuseipdb/9.9.yaml',
        contentHash: '',
      })
    ).rejects.toThrow(`${PACKAGE_NAME}-1.0.0 has no catalog file "abuseipdb/9.9.yaml"`);
    await expect(source.getAsset({ path: '../docs/README.md', sha256: '' })).rejects.toThrow(
      'has no catalog file'
    );
  });
});
