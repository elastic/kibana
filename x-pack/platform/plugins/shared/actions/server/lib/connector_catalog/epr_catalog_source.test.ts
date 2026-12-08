/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type {
  OpenedPackage,
  PackageRegistryClient,
  RegistryPackageVersion,
} from '@kbn/package-registry-plugin/server';
import { CATALOG_PACKAGE_MAX_ENTRIES, CATALOG_PACKAGE_ROOT } from './constants';
import { createEprCatalogSource } from './epr_catalog_source';

const packageName = 'kibana_connector_specs';
const sha256 = 'a'.repeat(64);
const definition = {
  id: '.example',
  version: '1.0',
  path: 'specs/.example/1.0.yaml',
  contentHash: `sha256:${sha256}`,
};
const asset = { sha256, path: 'icons/example.svg' };
const icon = Buffer.from([0, 0xff]);
const manifest = '{"name":"café"}';

const listed = (version: string): RegistryPackageVersion => ({
  name: packageName,
  version,
  locator: { download: `/epr/${packageName}/${packageName}-${version}.zip` },
});

// A package as the registry plugin opens it: paths relative to the package root.
const openedPackage = (version: string, files: Record<string, string | Buffer>): OpenedPackage => ({
  name: packageName,
  version,
  verification: { status: 'verified', keyId: 'd27d666cd88e42b4' },
  listFiles: () => ['manifest.yml', ...Object.keys(files)],
  readFile: async (path) => {
    const content = files[path];
    if (content === undefined) {
      throw new Error(`no file ${path}`);
    }
    return Buffer.from(content);
  },
});

const catalogFiles = (files: Record<string, string | Buffer>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, content]) => [`${CATALOG_PACKAGE_ROOT}/${path}`, content])
  );

describe('createEprCatalogSource', () => {
  const logger = loggingSystemMock.createLogger();
  const client = {
    location: 'https://epr.test',
    listVersions: jest.fn(),
    openPackage: jest.fn(),
    getPackage: jest.fn(),
    verifyPackageSignature: jest.fn(),
  } satisfies jest.Mocked<PackageRegistryClient>;

  const getSource = () =>
    createEprCatalogSource({ client, packageName, maxUnpackedBytes: 12345, logger });

  beforeEach(() => {
    logger.debug.mockClear();
    client.listVersions.mockReset().mockResolvedValue([listed('0.1.0')]);
    client.openPackage.mockReset().mockResolvedValue(
      openedPackage(
        '0.1.0',
        catalogFiles({
          'catalog.json': manifest,
          [definition.path]: 'id: .example',
          [asset.path]: icon,
        })
      )
    );
  });

  it('reads the manifest, a definition, and an asset from one opened package', async () => {
    const source = getSource();

    await expect(source.getManifest()).resolves.toBe(manifest);
    await expect(source.getDefinition(definition)).resolves.toBe('id: .example');
    await expect(source.getAsset(asset)).resolves.toEqual(icon);
    expect(client.listVersions).toHaveBeenCalledTimes(1);
    expect(client.listVersions).toHaveBeenCalledWith(packageName, { signal: undefined });
    expect(client.openPackage).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalledTimes(1);
    expect(logger.debug.mock.calls[0][0]).toContain('signed by key d27d666cd88e42b4');
  });

  it('requires a verified signature and bounds the unpacked size', async () => {
    await getSource().getManifest();

    expect(client.openPackage).toHaveBeenCalledWith(listed('0.1.0'), {
      verification: 'required',
      maxUnpackedBytes: 12345,
      signal: undefined,
    });
  });

  it('passes the abort signal to the registry', async () => {
    const { signal } = new AbortController();

    await getSource().getManifest({ signal });

    expect(client.listVersions).toHaveBeenCalledWith(packageName, { signal });
    expect(client.openPackage).toHaveBeenCalledWith(
      listed('0.1.0'),
      expect.objectContaining({ signal })
    );
  });

  it('returns the latest version without opening the package', async () => {
    client.listVersions.mockResolvedValue([listed('0.2.0'), listed('0.1.0')]);

    await expect(getSource().getLatestVersion()).resolves.toBe('0.2.0');
    expect(client.openPackage).not.toHaveBeenCalled();
  });

  it('names the package and registry when no version supports this Kibana', async () => {
    client.listVersions.mockResolvedValue([]);

    await expect(getSource().getLatestVersion()).rejects.toThrow(
      'No version of package "kibana_connector_specs" in https://epr.test supports this Kibana'
    );
  });

  it('lists versions only once when the package is read after the version', async () => {
    const source = getSource();

    await source.getLatestVersion();
    await source.getManifest();

    expect(client.listVersions).toHaveBeenCalledTimes(1);
  });

  it('retries a failed listing', async () => {
    const source = getSource();
    client.listVersions.mockRejectedValueOnce(new Error('network down'));

    await expect(source.getLatestVersion()).rejects.toThrow('network down');
    await expect(source.getLatestVersion()).resolves.toBe('0.1.0');
  });

  it('shares one load between concurrent first calls', async () => {
    const source = getSource();

    await Promise.all([source.getManifest(), source.getDefinition(definition)]);

    expect(client.openPackage).toHaveBeenCalledTimes(1);
  });

  it('names the file and package when a file is missing', async () => {
    await expect(
      getSource().getDefinition({ ...definition, path: 'specs/none.yaml' })
    ).rejects.toThrow(
      'Connector catalog file "specs/none.yaml" is missing from package kibana_connector_specs-0.1.0'
    );
  });

  it('throws a clear error when catalog.json is missing', async () => {
    client.openPackage.mockResolvedValue(
      openedPackage('0.1.0', catalogFiles({ 'other.json': '{}' }))
    );

    await expect(getSource().getManifest()).rejects.toThrow('"catalog.json" is missing');
  });

  it('reads no file outside the catalog folder of the package', async () => {
    await expect(
      getSource().getDefinition({ ...definition, path: '../manifest.yml' })
    ).rejects.toThrow('is missing from package');
  });

  it('does not cache a failed open, such as a signature that does not verify', async () => {
    const source = getSource();
    client.openPackage.mockRejectedValueOnce(new Error('The package signature does not verify'));

    await expect(source.getManifest()).rejects.toThrow('The package signature does not verify');
    await expect(source.getManifest()).resolves.toBe(manifest);
  });

  it('refuses a package with too many files', async () => {
    const files = Object.fromEntries(
      Array.from({ length: CATALOG_PACKAGE_MAX_ENTRIES + 1 }, (_, index) => [`f${index}`, ''])
    );
    client.openPackage.mockResolvedValue(openedPackage('0.1.0', files));

    await expect(getSource().getManifest()).rejects.toThrow(
      `The connector catalog package has more than ${CATALOG_PACKAGE_MAX_ENTRIES} files`
    );
  });
});
