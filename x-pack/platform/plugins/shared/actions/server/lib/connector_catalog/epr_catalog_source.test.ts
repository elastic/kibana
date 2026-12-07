/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { createCatalogZip } from './__fixtures__/create_catalog_zip';
import { createCatalogHttpClient } from './catalog_http_client';
import { createEprCatalogSource } from './epr_catalog_source';

jest.mock('./catalog_http_client');

const sha256 = 'a'.repeat(64);
const definition = {
  id: '.example',
  version: '1.0',
  path: 'specs/.example/1.0.yaml',
  contentHash: `sha256:${sha256}`,
};
const asset = { sha256, path: 'icons/example.svg' };
const icon = Buffer.from([0, 0xff]);
const searchResult = [
  {
    name: 'kibana_connector_specs',
    version: '0.1.0',
    download: '/epr/kibana_connector_specs/kibana_connector_specs-0.1.0.zip',
  },
];

describe('createEprCatalogSource', () => {
  const logger = loggingSystemMock.createLogger();
  const get = jest.fn();
  let zip: Buffer;

  const getSource = () =>
    createEprCatalogSource({
      registryUrl: 'https://epr.test',
      packageName: 'kibana_connector_specs',
      kibanaVersion: '9.5.0',
      timeoutMs: 1000,
      maxResponseBytes: 12345,
      configurationUtilities: actionsConfigMock.create(),
      logger,
    });

  beforeAll(async () => {
    zip = await createCatalogZip({
      'catalog.json': '{"name":"café"}',
      [definition.path]: 'id: .example',
      [asset.path]: icon,
    });
  });

  beforeEach(() => {
    get.mockReset();
    get.mockImplementation(async (url: URL) =>
      url.pathname === '/search' ? Buffer.from(JSON.stringify(searchResult)) : zip
    );
    jest.mocked(createCatalogHttpClient).mockReturnValue({ get });
  });

  it('reads the manifest, a definition, and an asset from one download', async () => {
    const source = getSource();

    await expect(source.getManifest()).resolves.toBe('{"name":"café"}');
    await expect(source.getDefinition(definition)).resolves.toBe('id: .example');
    await expect(source.getAsset(asset)).resolves.toEqual(icon);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][0].href).toBe(
      'https://epr.test/epr/kibana_connector_specs/kibana_connector_specs-0.1.0.zip'
    );
    expect(logger.debug).toHaveBeenCalledTimes(1);
  });

  it('returns the latest version from the search', async () => {
    await expect(getSource().getLatestVersion()).resolves.toBe('0.1.0');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('searches only once when the package is read after the version', async () => {
    const source = getSource();

    await source.getLatestVersion();
    await source.getManifest();

    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls.filter(([url]) => url.pathname === '/search')).toHaveLength(1);
  });

  it('retries a failed search', async () => {
    const source = getSource();
    get.mockRejectedValueOnce(new Error('network down'));

    await expect(source.getLatestVersion()).rejects.toThrow('network down');
    await expect(source.getLatestVersion()).resolves.toBe('0.1.0');
  });

  it('shares one load between concurrent first calls', async () => {
    const source = getSource();

    await Promise.all([source.getManifest(), source.getDefinition(definition)]);

    expect(get).toHaveBeenCalledTimes(2);
  });

  it('names the file and package when a file is missing', async () => {
    await expect(
      getSource().getDefinition({ ...definition, path: 'specs/none.yaml' })
    ).rejects.toThrow(
      'Connector catalog file "specs/none.yaml" is missing from package kibana_connector_specs-0.1.0'
    );
  });

  it('throws a clear error when catalog.json is missing', async () => {
    const otherZip = await createCatalogZip({ 'other.json': '{}' });
    get.mockImplementation(async (url: URL) =>
      url.pathname === '/search' ? Buffer.from(JSON.stringify(searchResult)) : otherZip
    );

    await expect(getSource().getManifest()).rejects.toThrow('"catalog.json" is missing');
  });

  it('does not cache a failed load', async () => {
    const source = getSource();
    get.mockRejectedValueOnce(new Error('network down'));

    await expect(source.getManifest()).rejects.toThrow('network down');
    await expect(source.getManifest()).resolves.toBe('{"name":"café"}');
  });
});
