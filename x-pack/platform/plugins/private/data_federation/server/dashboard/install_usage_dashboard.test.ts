/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import type { ISavedObjectsImporter } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { USAGE_DASHBOARD_ID, USAGE_DASHBOARD_TITLE } from '../../common';
import {
  buildUsageDashboardAssets,
  installUsageDashboard,
  installUsageDashboardIfMissing,
} from './install_usage_dashboard';

const createImporter = (result: object = { success: true, warnings: [] }) => {
  const importer: jest.Mocked<ISavedObjectsImporter> = {
    import: jest.fn().mockResolvedValue(result),
    resolveImportErrors: jest.fn(),
  };
  return importer;
};

describe('buildUsageDashboardAssets', () => {
  it('includes the dashboard under the well-known id with the expected title', () => {
    const dashboard = buildUsageDashboardAssets().find(({ type }) => type === 'dashboard');

    expect(dashboard?.id).toBe(USAGE_DASHBOARD_ID);
    expect(dashboard?.attributes).toMatchObject({ title: USAGE_DASHBOARD_TITLE });
  });

  it('re-keys every other object and keeps references pointing at re-keyed objects', () => {
    const assets = buildUsageDashboardAssets();
    const ids = new Set(assets.map(({ id }) => id));

    assets
      .filter(({ type }) => type !== 'dashboard')
      .forEach(({ id }) => expect(id).toMatch(/^data-fed-query-usage-/));
    assets
      .flatMap(({ references }) => references)
      .forEach(({ id }) => {
        // references to objects outside the bundle are not expected
        expect(ids.has(id)).toBe(true);
      });
  });
});

describe('installUsageDashboard', () => {
  it('imports the assets as managed, overwriting existing ones', async () => {
    const importer = createImporter();

    await installUsageDashboard(importer, loggingSystemMock.createLogger());

    expect(importer.import).toHaveBeenCalledTimes(1);
    const args = importer.import.mock.calls[0][0];
    expect(args).toMatchObject({ managed: true, overwrite: true, createNewCopies: false });
    expect(args.readStream).toBeInstanceOf(Readable);
  });

  it('logs import warnings', async () => {
    const logger = loggingSystemMock.createLogger();
    const importer = createImporter({
      success: true,
      warnings: [{ type: 'simple', message: 'hm' }],
    });

    await installUsageDashboard(importer, logger);

    expect(logger.warn).toHaveBeenCalledWith('hm');
  });

  it('logs and throws the first error when the import fails', async () => {
    const logger = loggingSystemMock.createLogger();
    const importer = createImporter({
      success: false,
      warnings: [],
      errors: [{ type: 'dashboard', id: 'a', error: { type: 'conflict' } }],
    });

    await expect(installUsageDashboard(importer, logger)).rejects.toThrow(
      `Couldn't import "dashboard:a": {"type":"conflict"}`
    );
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('throws a generic error when the import fails without details', async () => {
    const importer = createImporter({ success: false, warnings: [] });

    await expect(installUsageDashboard(importer, loggingSystemMock.createLogger())).rejects.toThrow(
      'Unknown error installing the usage dashboard'
    );
  });
});

describe('installUsageDashboardIfMissing', () => {
  it('does nothing when the dashboard already exists', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockResolvedValue({} as never);
    const importer = createImporter();

    await installUsageDashboardIfMissing(client, importer, loggingSystemMock.createLogger());

    expect(client.get).toHaveBeenCalledWith('dashboard', USAGE_DASHBOARD_ID);
    expect(importer.import).not.toHaveBeenCalled();
  });

  it('installs the dashboard when it is not found', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('dashboard', USAGE_DASHBOARD_ID)
    );
    const importer = createImporter();

    await installUsageDashboardIfMissing(client, importer, loggingSystemMock.createLogger());

    expect(importer.import).toHaveBeenCalledTimes(1);
  });

  it('rethrows unexpected lookup errors without installing', async () => {
    const client = savedObjectsClientMock.create();
    client.get.mockRejectedValue(new Error('boom'));
    const importer = createImporter();

    await expect(
      installUsageDashboardIfMissing(client, importer, loggingSystemMock.createLogger())
    ).rejects.toThrow('boom');
    expect(importer.import).not.toHaveBeenCalled();
  });
});
