/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsRepositoryMock, savedObjectsServiceMock } from '@kbn/core/server/mocks';
import { createSystemEventsDashboardClient } from './install_dashboard';
import { SYSTEM_EVENTS_DASHBOARD_VERSION } from './system_events_dashboard';

const LATEST_INDEX = '.entities.v2.latest.default-00001';

const setup = (installed?: { managed: boolean; version: number; panelsJSON: string }) => {
  const repository = savedObjectsRepositoryMock.create();
  if (installed) {
    repository.get.mockResolvedValue({
      id: 'entity-store-system-events-default',
      type: 'dashboard',
      references: [],
      managed: installed.managed,
      attributes: { version: installed.version, panelsJSON: installed.panelsJSON },
    });
  } else {
    repository.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
  }
  const importer = {
    import: jest.fn().mockResolvedValue({ success: true, warnings: [], successCount: 1 }),
  };
  const savedObjects = savedObjectsServiceMock.createStartContract();
  savedObjects.createInternalRepository.mockReturnValue(repository);
  savedObjects.getTypeRegistry().getType = jest.fn().mockReturnValue({ name: 'dashboard' });
  savedObjects.createImporter.mockReturnValue(importer as never);
  const client = createSystemEventsDashboardClient({
    savedObjects,
    namespace: 'default',
    logger: loggerMock.create(),
  });
  return { client, repository, importer };
};

describe('createSystemEventsDashboardClient', () => {
  it('installs the dashboard when it is missing', async () => {
    const { client, importer } = setup();

    await expect(client.install(LATEST_INDEX)).resolves.toBe(true);
    expect(importer.import).toHaveBeenCalledWith(expect.objectContaining({ overwrite: true }));
  });

  it('keeps a current dashboard', async () => {
    const { client, importer } = setup({
      managed: true,
      version: SYSTEM_EVENTS_DASHBOARD_VERSION,
      panelsJSON: `FROM ${LATEST_INDEX}`,
    });

    await expect(client.install(LATEST_INDEX)).resolves.toBe(true);
    expect(importer.import).not.toHaveBeenCalled();
  });

  it('reinstalls a current dashboard that reads another latest index', async () => {
    const { client, importer } = setup({
      managed: true,
      version: SYSTEM_EVENTS_DASHBOARD_VERSION,
      panelsJSON: 'FROM .entities.v2.latest.security_default-00001',
    });

    await expect(client.install(LATEST_INDEX)).resolves.toBe(true);
    expect(importer.import).toHaveBeenCalled();
  });

  it('neither overwrites nor deletes a dashboard that Entity Store does not manage', async () => {
    const { client, repository, importer } = setup({ managed: false, version: 0, panelsJSON: '' });

    await expect(client.install(LATEST_INDEX)).resolves.toBe(false);
    await client.uninstall();

    expect(importer.import).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('deletes its own dashboard', async () => {
    const { client, repository } = setup({ managed: true, version: 1, panelsJSON: '' });

    await client.uninstall();

    expect(repository.delete).toHaveBeenCalledWith(
      'dashboard',
      'entity-store-system-events-default',
      expect.objectContaining({ force: true })
    );
  });
});
