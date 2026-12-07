/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createCatalogZip, createZip } from './__fixtures__/create_catalog_zip';
import { readCatalogPackage } from './read_catalog_package';

const options = {
  packageName: 'kibana_connector_specs',
  version: '0.1.0',
  maxEntries: 100,
  maxUncompressedBytes: 1024,
};

describe('readCatalogPackage', () => {
  it('keeps catalog files with the catalog root stripped and ignores other files', async () => {
    const zip = await createCatalogZip({
      'catalog.json': '{}',
      'specs/.a/1.0.yaml': 'id: .a',
      'icons/a.svg': '<svg/>',
    });

    const files = await readCatalogPackage(zip, options);

    expect([...files.keys()].sort()).toEqual(['catalog.json', 'icons/a.svg', 'specs/.a/1.0.yaml']);
    expect(files.get('icons/a.svg')?.toString()).toBe('<svg/>');
  });

  it('ignores files of another package version', async () => {
    const zip = await createCatalogZip({ 'catalog.json': '{}' }, { version: '0.2.0' });

    expect((await readCatalogPackage(zip, options)).size).toBe(0);
  });

  it('skips directory entries', async () => {
    const zip = await createZip({
      'kibana_connector_specs-0.1.0/img/connector_catalog/specs/': '',
      'kibana_connector_specs-0.1.0/img/connector_catalog/catalog.json': '{}',
    });

    expect([...(await readCatalogPackage(zip, options)).keys()]).toEqual(['catalog.json']);
  });

  it('rejects a package with too many entries', async () => {
    const zip = await createCatalogZip({ 'catalog.json': '{}' });

    await expect(readCatalogPackage(zip, { ...options, maxEntries: 2 })).rejects.toThrow(
      'more than 2 entries'
    );
  });

  it('rejects a package that is too large when uncompressed', async () => {
    const zip = await createCatalogZip({ 'a.bin': 'a'.repeat(600), 'b.bin': 'b'.repeat(600) });

    await expect(readCatalogPackage(zip, options)).rejects.toThrow('too large');
  });

  it('does not count ignored files against the size limit', async () => {
    const zip = await createZip({
      'kibana_connector_specs-0.1.0/docs/big.md': 'a'.repeat(5000),
      'kibana_connector_specs-0.1.0/img/connector_catalog/catalog.json': '{}',
    });

    expect((await readCatalogPackage(zip, options)).size).toBe(1);
  });

  it('rejects a path with a ".." segment', async () => {
    const zip = await createCatalogZip({ 'specs/xx/a.yaml': 'a' });
    // Same length as the original name, so the zip stays valid.
    const bytes = Buffer.from(
      zip.toString('latin1').split('specs/xx/').join('specs/../'),
      'latin1'
    );

    await expect(readCatalogPackage(bytes, options)).rejects.toThrow();
  });

  it('rejects data that is not a zip', async () => {
    await expect(readCatalogPackage(Buffer.from('not a zip'), options)).rejects.toThrow();
  });
});
