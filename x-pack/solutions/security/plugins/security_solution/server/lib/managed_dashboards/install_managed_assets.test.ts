/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsImporter, SavedObject } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import type { Readable } from 'stream';

import type { ManagedAssetTemplate } from './install_managed_assets';
import { installManagedAssets, resolvePlaceholders } from './install_managed_assets';

// Retries without backoff delays, to keep the tests fast
jest.mock('p-retry', () => {
  const actual = jest.requireActual('p-retry');
  const pRetry = actual.default ?? actual;
  return {
    __esModule: true,
    default: (operation: unknown, options: object) =>
      pRetry(operation, { ...options, minTimeout: 0, maxTimeout: 0 }),
  };
});

const readStream = async (stream: Readable): Promise<SavedObject[]> => {
  const objects: SavedObject[] = [];
  for await (const object of stream) {
    objects.push(object);
  }
  return objects;
};

const createImporter = (
  results: Array<{ success: boolean; errors?: object[] }> = [{ success: true }]
) => {
  const imported: SavedObject[][] = [];
  const importer = {
    import: jest.fn(async ({ readStream: stream }) => {
      imported.push(await readStream(stream));
      const result = results[Math.min(imported.length - 1, results.length - 1)];
      return { successCount: 0, warnings: [], ...result };
    }),
    resolveImportErrors: jest.fn(),
  };
  return { importer: importer as unknown as ISavedObjectsImporter, imported, mock: importer };
};

const dashboardTemplate: ManagedAssetTemplate = {
  id: 'security-test-<spaceId>',
  type: 'dashboard',
  managed: true,
  references: [
    { type: 'tag', id: 'security-solution-<spaceId>', name: 'tag-ref-security-solution' },
  ],
  attributes: {
    title: 'Test',
    panelsJSON: JSON.stringify([{ query: 'FROM <alertsIndex> | LIMIT 1' }]),
  },
};

describe('installManagedAssets', () => {
  it('imports the shared tags first, then the assets, into the space namespace', async () => {
    const { importer, imported, mock } = createImporter();

    await installManagedAssets({
      savedObjectsImporter: importer,
      logger: loggerMock.create(),
      spaceId: 'my-space',
      assets: [dashboardTemplate],
      placeholders: { '<alertsIndex>': '.alerts-security.alerts-my-space' },
    });

    expect(mock.import).toHaveBeenCalledWith(
      expect.objectContaining({
        managed: true,
        overwrite: true,
        createNewCopies: false,
        namespace: 'my-space',
      })
    );
    expect(imported[0].map(({ type, id }) => `${type}:${id}`)).toEqual([
      'tag:fleet-managed-my-space',
      'tag:security-solution-my-space',
      'dashboard:security-test-my-space',
    ]);
  });

  it('resolves placeholders in ids, references and stringified attributes', async () => {
    const { importer, imported } = createImporter();

    await installManagedAssets({
      savedObjectsImporter: importer,
      logger: loggerMock.create(),
      spaceId: 'my-space',
      assets: [dashboardTemplate],
      placeholders: { '<alertsIndex>': '.alerts-security.alerts-my-space' },
    });

    const dashboard = imported[0][2];
    expect(dashboard.references).toEqual([
      { type: 'tag', id: 'security-solution-my-space', name: 'tag-ref-security-solution' },
    ]);
    expect(JSON.parse((dashboard.attributes as { panelsJSON: string }).panelsJSON)).toEqual([
      { query: 'FROM .alerts-security.alerts-my-space | LIMIT 1' },
    ]);
    expect(JSON.stringify(imported[0])).not.toMatch(/<\w+>/);
  });

  it('imports into the default namespace for the default space', async () => {
    const { importer, mock } = createImporter();

    await installManagedAssets({
      savedObjectsImporter: importer,
      logger: loggerMock.create(),
      spaceId: 'default',
      assets: [],
    });

    expect(mock.import).toHaveBeenCalledWith(expect.objectContaining({ namespace: undefined }));
  });

  it('retries a failed import', async () => {
    const { importer, mock } = createImporter([
      { success: false, errors: [{ type: 'dashboard', id: 'x', error: { type: 'unknown' } }] },
      { success: true },
    ]);

    await installManagedAssets({
      savedObjectsImporter: importer,
      logger: loggerMock.create(),
      spaceId: 'default',
      assets: [],
    });

    expect(mock.import).toHaveBeenCalledTimes(2);
  });

  it('throws the first import error once retries are exhausted', async () => {
    const { importer, mock } = createImporter([
      { success: false, errors: [{ type: 'dashboard', id: 'x', error: { type: 'conflict' } }] },
    ]);

    await expect(
      installManagedAssets({
        savedObjectsImporter: importer,
        logger: loggerMock.create(),
        spaceId: 'default',
        assets: [],
      })
    ).rejects.toThrow(`Couldn't import "dashboard:x": {"type":"conflict"}`);
    expect(mock.import).toHaveBeenCalledTimes(3);
  });
});

describe('resolvePlaceholders', () => {
  it('rejects values that would need JSON escaping', () => {
    expect(() => resolvePlaceholders([{ a: '<x>' }], { '<x>': 'a"b' })).toThrow(
      'Invalid value for placeholder "<x>"'
    );
  });
});
