/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createAcceptAllCatalogVerifier } from './catalog_verifier';
import { syncConnectorCatalog } from './sync_connector_catalog';
import type {
  CatalogSource,
  CheckCatalogManifestUpdate,
  ConnectorCatalogStorage,
  CatalogVerifier,
} from './types';

const id = '.example';
const version = '1.0';
const catalogVersion = '2026.11.1';
const sha256 = 'a'.repeat(64);
const contentHash = `sha256:${sha256}`;
const definitionUrl = 'definitions/example.yaml';
const iconPath = 'icons/example.svg';
const yaml = 'id: .example';
const icon = Buffer.from('<svg/>');
const manifest = JSON.stringify({
  catalogVersion,
  connectors: [{ id, version, definitionUrl, contentHash }],
  typeMetadata: { [id]: { icon: { path: iconPath, contentHash } } },
});

const storedManifest = { raw: manifest, seqNo: 0, primaryTerm: 1 };

describe('syncConnectorCatalog', () => {
  let source: jest.Mocked<CatalogSource>;
  let storage: jest.Mocked<ConnectorCatalogStorage>;
  let verifier: jest.Mocked<CatalogVerifier>;
  let controller: AbortController;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  const run = (maxManifestEntries = 10, checkManifestUpdate?: CheckCatalogManifestUpdate) =>
    syncConnectorCatalog({
      source,
      storage,
      verifier,
      checkManifestUpdate,
      maxManifestEntries,
      logger,
      signal: controller.signal,
    });

  beforeEach(() => {
    controller = new AbortController();
    logger = loggingSystemMock.createLogger();
    source = {
      getManifest: jest.fn().mockResolvedValue(manifest),
      getDefinition: jest.fn().mockResolvedValue(yaml),
      getAsset: jest.fn().mockResolvedValue(icon),
    };
    storage = {
      getManifest: jest.fn().mockResolvedValue(undefined),
      getDefinitions: jest.fn(),
      getMissingDefinitions: jest.fn().mockImplementation(async (refs) => refs),
      getMissingAssets: jest.fn().mockImplementation(async (hashes) => hashes),
      createDefinition: jest.fn().mockResolvedValue({ created: true }),
      createAsset: jest.fn().mockResolvedValue({ created: true }),
      replaceManifest: jest.fn().mockResolvedValue({ replaced: true }),
    };
    const acceptAll = createAcceptAllCatalogVerifier();
    verifier = {
      verifyManifest: jest.fn(acceptAll.verifyManifest),
      verifyDefinition: jest.fn(acceptAll.verifyDefinition),
      verifyAsset: jest.fn(acceptAll.verifyAsset),
    };
  });

  it('copies missing entries and replaces the manifest last', async () => {
    await expect(run()).resolves.toEqual({
      definitionsCreated: 1,
      assetsCreated: 1,
      manifestReplaced: true,
      manifestUpdateSkipped: false,
    });
    const options = { signal: controller.signal };
    const definition = { id, version, path: definitionUrl, contentHash };
    const asset = { sha256, path: iconPath };
    expect(source.getManifest).toHaveBeenCalledWith(options);
    expect(verifier.verifyManifest).toHaveBeenCalledWith(manifest, undefined);
    expect(storage.getManifest).toHaveBeenCalledWith(options);
    expect(storage.getMissingDefinitions).toHaveBeenCalledWith([{ id, version }], options);
    expect(storage.getMissingAssets).toHaveBeenCalledWith([sha256], options);
    expect(source.getDefinition).toHaveBeenCalledWith(definition, options);
    expect(verifier.verifyDefinition).toHaveBeenCalledWith(definition, yaml);
    expect(storage.createDefinition).toHaveBeenCalledWith({
      connectorId: id,
      version,
      yaml,
      contentHash,
      catalogVersion,
    });
    expect(source.getAsset).toHaveBeenCalledWith(asset, options);
    expect(verifier.verifyAsset).toHaveBeenCalledWith(asset, icon);
    expect(storage.createAsset).toHaveBeenCalledWith({ sha256, content: icon.toString('base64') });
    expect(storage.replaceManifest).toHaveBeenCalledWith({ raw: manifest }, undefined);

    const callOrder = [
      storage.getManifest,
      source.getManifest,
      verifier.verifyManifest,
      storage.getMissingDefinitions,
      storage.getMissingAssets,
      source.getDefinition,
      verifier.verifyDefinition,
      storage.createDefinition,
      source.getAsset,
      verifier.verifyAsset,
      storage.createAsset,
      storage.replaceManifest,
    ].map(({ mock }) => mock.invocationCallOrder[0]);
    expect(callOrder).toEqual([...callOrder].sort((first, second) => first - second));
  });

  it('only downloads the manifest when all of the current catalog is stored', async () => {
    storage.getManifest.mockResolvedValue(storedManifest);
    storage.getMissingDefinitions.mockResolvedValue([]);
    storage.getMissingAssets.mockResolvedValue([]);

    await expect(run()).resolves.toEqual({
      definitionsCreated: 0,
      assetsCreated: 0,
      manifestReplaced: false,
      manifestUpdateSkipped: false,
    });
    expect(source.getManifest).toHaveBeenCalledTimes(1);
    expect(source.getDefinition).not.toHaveBeenCalled();
    expect(source.getAsset).not.toHaveBeenCalled();
    expect(storage.createDefinition).not.toHaveBeenCalled();
    expect(storage.createAsset).not.toHaveBeenCalled();
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  it('only downloads and creates the new version of an existing id', async () => {
    const newVersion = '2.0';
    source.getManifest.mockResolvedValue(
      JSON.stringify({
        catalogVersion,
        connectors: [
          { id, version, definitionUrl, contentHash },
          { id, version: newVersion, definitionUrl: 'definitions/example-v2.yaml', contentHash },
        ],
      })
    );
    storage.getManifest.mockResolvedValue(storedManifest);
    storage.getMissingDefinitions.mockResolvedValue([{ id, version: newVersion }]);

    await run();

    expect(source.getDefinition).toHaveBeenCalledTimes(1);
    expect(source.getDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ version: newVersion }),
      { signal: controller.signal }
    );
    expect(storage.createDefinition).toHaveBeenCalledTimes(1);
    expect(storage.createDefinition).toHaveBeenCalledWith(
      expect.objectContaining({ version: newVersion })
    );
  });

  it('retries an interrupted catalog without downloading documents already created', async () => {
    source.getAsset.mockRejectedValueOnce(new Error('download failed'));

    await expect(run()).rejects.toThrow('download failed');
    expect(storage.createDefinition).toHaveBeenCalledTimes(1);
    expect(storage.createAsset).not.toHaveBeenCalled();
    expect(storage.replaceManifest).not.toHaveBeenCalled();

    storage.getMissingDefinitions.mockResolvedValue([]);
    await expect(run()).resolves.toEqual({
      definitionsCreated: 0,
      assetsCreated: 1,
      manifestReplaced: true,
      manifestUpdateSkipped: false,
    });
    expect(source.getDefinition).toHaveBeenCalledTimes(1);
    expect(source.getAsset).toHaveBeenCalledTimes(2);
    expect(storage.replaceManifest).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, storedManifest])(
    'stores valid documents without publishing when a definition row is skipped (stored: %j)',
    async (previousManifest) => {
      storage.getManifest.mockResolvedValue(previousManifest);
      source.getManifest.mockResolvedValue(
        JSON.stringify({
          catalogVersion,
          connectors: [
            { id, version: '2.0', definitionUrl: '/invalid.yaml', contentHash },
            { id: '.other', version, definitionUrl, contentHash },
          ],
          typeMetadata: { '.other': { icon: { path: iconPath, contentHash } } },
        })
      );

      await expect(run()).resolves.toEqual({
        definitionsCreated: 1,
        assetsCreated: 1,
        manifestReplaced: false,
        manifestUpdateSkipped: true,
      });
      expect(storage.createDefinition).toHaveBeenCalledWith(
        expect.objectContaining({ connectorId: '.other' })
      );
      expect(storage.createAsset).toHaveBeenCalledWith({
        sha256,
        content: icon.toString('base64'),
      });
      expect(storage.replaceManifest).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(id));
      expect(logger.warn).toHaveBeenCalledWith(
        'Skipped publishing the new connector catalog manifest because it contains invalid definitions or icons.'
      );
    }
  );

  it('stores valid documents without publishing when an icon is skipped', async () => {
    storage.getManifest.mockResolvedValue(storedManifest);
    source.getManifest.mockResolvedValue(
      JSON.stringify({
        catalogVersion,
        connectors: [{ id, version, definitionUrl, contentHash }],
        typeMetadata: {
          [id]: { icon: { path: '/invalid.svg', contentHash: `sha256:${'b'.repeat(64)}` } },
          '.other': { icon: { path: iconPath, contentHash } },
        },
      })
    );

    await expect(run()).resolves.toEqual({
      definitionsCreated: 1,
      assetsCreated: 1,
      manifestReplaced: false,
      manifestUpdateSkipped: true,
    });
    expect(source.getAsset).toHaveBeenCalledTimes(1);
    expect(source.getAsset).toHaveBeenCalledWith(
      { sha256, path: iconPath },
      { signal: controller.signal }
    );
    expect(storage.replaceManifest).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Skipped publishing the new connector catalog manifest because it contains invalid definitions or icons.'
    );
  });

  it('reports a skipped update when another writer changed the manifest during sync', async () => {
    const previousManifest = { ...storedManifest, raw: '{}' };
    storage.getManifest.mockResolvedValue(previousManifest);
    storage.replaceManifest.mockResolvedValue({ replaced: false });

    await expect(run()).resolves.toEqual({
      definitionsCreated: 1,
      assetsCreated: 1,
      manifestReplaced: false,
      manifestUpdateSkipped: true,
    });
    expect(storage.getManifest).toHaveBeenCalledTimes(1);
    expect(storage.replaceManifest).toHaveBeenCalledTimes(1);
    expect(storage.replaceManifest).toHaveBeenCalledWith({ raw: manifest }, previousManifest);
  });

  it('rejects a manifest over the entry limit before looking up or writing its documents', async () => {
    await expect(run(1)).rejects.toThrow('entry limit');
    expect(storage.getMissingDefinitions).not.toHaveBeenCalled();
    expect(storage.getMissingAssets).not.toHaveBeenCalled();
    expect(storage.createDefinition).not.toHaveBeenCalled();
    expect(storage.createAsset).not.toHaveBeenCalled();
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  it('stops before looking up, downloading or writing documents if manifest verification fails', async () => {
    verifier.verifyManifest.mockRejectedValue(new Error('invalid manifest'));

    await expect(run()).rejects.toThrow('invalid manifest');
    expect(storage.getMissingDefinitions).not.toHaveBeenCalled();
    expect(storage.getMissingAssets).not.toHaveBeenCalled();
    expect(source.getDefinition).not.toHaveBeenCalled();
    expect(source.getAsset).not.toHaveBeenCalled();
    expect(storage.createDefinition).not.toHaveBeenCalled();
    expect(storage.createAsset).not.toHaveBeenCalled();
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  it('does not create a rejected definition or replace the manifest', async () => {
    verifier.verifyDefinition.mockRejectedValue(new Error('invalid definition'));

    await expect(run()).rejects.toThrow('invalid definition');
    expect(storage.createDefinition).not.toHaveBeenCalled();
    expect(source.getAsset).not.toHaveBeenCalled();
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  it('allows another writer to create the same documents first', async () => {
    storage.createDefinition.mockResolvedValue({ created: false });
    storage.createAsset.mockResolvedValue({ created: false });

    await expect(run()).resolves.toEqual({
      definitionsCreated: 0,
      assetsCreated: 0,
      manifestReplaced: true,
      manifestUpdateSkipped: false,
    });
    expect(storage.replaceManifest).toHaveBeenCalledWith({ raw: manifest }, undefined);
  });

  it('stops before the next download when aborted after a create', async () => {
    storage.createDefinition.mockImplementation(async () => {
      controller.abort();
      return { created: true };
    });

    await expect(run()).rejects.toThrow(/aborted/i);
    expect(source.getAsset).not.toHaveBeenCalled();
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  it('stops before replacing the manifest when aborted after the last create', async () => {
    storage.createAsset.mockImplementation(async () => {
      controller.abort();
      return { created: true };
    });

    await expect(run()).rejects.toThrow(/aborted/i);
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  it('repairs a missing document without replacing the identical manifest', async () => {
    storage.getManifest.mockResolvedValue(storedManifest);
    storage.getMissingDefinitions.mockResolvedValue([]);

    await expect(run()).resolves.toEqual({
      definitionsCreated: 0,
      assetsCreated: 1,
      manifestReplaced: false,
      manifestUpdateSkipped: false,
    });
    expect(storage.createAsset).toHaveBeenCalledTimes(1);
    expect(storage.replaceManifest).not.toHaveBeenCalled();
  });

  describe('checkManifestUpdate', () => {
    it('gets the parsed stored and incoming manifests before any lookup', async () => {
      storage.getManifest.mockResolvedValue(storedManifest);
      const check = jest.fn<void, Parameters<CheckCatalogManifestUpdate>>();

      await run(10, check);

      expect(check).toHaveBeenCalledWith({
        stored: { raw: manifest, parsed: expect.objectContaining({ catalogVersion }) },
        incoming: { raw: manifest, parsed: expect.objectContaining({ catalogVersion }) },
      });
      expect(check.mock.invocationCallOrder[0]).toBeLessThan(
        storage.getMissingDefinitions.mock.invocationCallOrder[0]
      );
    });

    it('gives no stored manifest when the index has none or it no longer parses', async () => {
      const check = jest.fn<void, Parameters<CheckCatalogManifestUpdate>>();
      await run(10, check);
      expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ stored: undefined }));

      storage.getManifest.mockResolvedValue({ ...storedManifest, raw: '{' });
      await run(10, check);
      expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ stored: undefined }));
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('The stored connector catalog manifest cannot be parsed')
      );
    });

    it('writes nothing when the check throws', async () => {
      await expect(
        run(10, () => {
          throw new Error('older catalog');
        })
      ).rejects.toThrow('older catalog');
      expect(storage.getMissingDefinitions).not.toHaveBeenCalled();
      expect(source.getDefinition).not.toHaveBeenCalled();
      expect(storage.createDefinition).not.toHaveBeenCalled();
      expect(storage.createAsset).not.toHaveBeenCalled();
      expect(storage.replaceManifest).not.toHaveBeenCalled();
    });
  });

  describe('manifest signature', () => {
    it('verifies the manifest with the signature from the source and stores both', async () => {
      source.getManifestSignature = jest.fn().mockResolvedValue('signature');

      await run();

      expect(verifier.verifyManifest).toHaveBeenCalledWith(manifest, 'signature');
      expect(storage.replaceManifest).toHaveBeenCalledWith(
        { raw: manifest, signature: 'signature' },
        undefined
      );
    });

    it('stores a new signature for the stored manifest', async () => {
      storage.getManifest.mockResolvedValue({ ...storedManifest, signature: 'old' });
      source.getManifestSignature = jest.fn().mockResolvedValue('new');

      await run();

      expect(storage.replaceManifest).toHaveBeenCalledWith(
        { raw: manifest, signature: 'new' },
        { ...storedManifest, signature: 'old' }
      );
    });

    it('writes nothing when the signature does not verify', async () => {
      source.getManifestSignature = jest.fn().mockResolvedValue('forged');
      verifier.verifyManifest.mockRejectedValue(new Error('signature does not verify'));

      await expect(run()).rejects.toThrow('signature does not verify');
      expect(storage.createDefinition).not.toHaveBeenCalled();
      expect(storage.replaceManifest).not.toHaveBeenCalled();
    });
  });
});
