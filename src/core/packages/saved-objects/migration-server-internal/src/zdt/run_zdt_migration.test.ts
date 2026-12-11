/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { docLinksServiceMock } from '@kbn/core-doc-links-server-mocks';
import { SavedObjectTypeRegistry } from '@kbn/core-saved-objects-base-server-internal';
import { createContextMock, createType } from './test_helpers';
import { migrateIndex } from './migrate_index';
import { runZeroDowntimeMigration, type RunZeroDowntimeMigrationOpts } from './run_zdt_migration';

jest.mock('./migrate_index', () => ({
  migrateIndex: jest.fn(),
}));

const migrateIndexMock = migrateIndex as jest.MockedFunction<typeof migrateIndex>;

describe('runZeroDowntimeMigration', () => {
  const createOptions = () => {
    const typeRegistry = new SavedObjectTypeRegistry();
    typeRegistry.registerType(createType({ name: 'foo' }));
    typeRegistry.registerType(createType({ name: 'task', indexPattern: '.kibana_task_manager' }));
    const context = createContextMock();
    const options: RunZeroDowntimeMigrationOpts = {
      kibanaVersion: '9.0.0',
      kibanaIndexPrefix: '.kibana',
      typeRegistry,
      logger: loggingSystemMock.createLogger(),
      documentMigrator: context.documentMigrator,
      migrationConfig: context.migrationConfig,
      docLinks: docLinksServiceMock.createStartContract(),
      serializer: context.serializer,
      elasticsearchClient: context.elasticsearchClient,
      nodeRoles: context.nodeRoles,
      esCapabilities: context.esCapabilities,
      metrics: { recordMigratorRun: jest.fn() },
    };
    return options;
  };

  const successResult = (destIndex: string) => ({
    status: 'patched' as const,
    destIndex,
    elapsedMs: 10,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records the metrics of each migrator with the stats collected during its run', async () => {
    migrateIndexMock.mockImplementation(async ({ indexPrefix, stats }) => {
      if (indexPrefix === '.kibana' && stats) {
        stats.mappingsUpdated = true;
        stats.documentsMigrated = 12;
        stats.modelVersionsPerType = { foo: 1 };
      }
      return successResult(indexPrefix);
    });
    const options = createOptions();

    await runZeroDowntimeMigration(options);

    expect(migrateIndexMock).toHaveBeenCalledTimes(2);
    expect(options.metrics.recordMigratorRun).toHaveBeenCalledTimes(2);
    expect(options.metrics.recordMigratorRun).toHaveBeenCalledWith({
      migrator: '.kibana',
      durationMs: expect.any(Number),
      stats: {
        indexCreated: false,
        mappingsUpdated: true,
        documentsMigrated: 12,
        modelVersionsPerType: { foo: 1 },
      },
    });
    expect(options.metrics.recordMigratorRun).toHaveBeenCalledWith({
      migrator: '.kibana_task_manager',
      durationMs: expect.any(Number),
      stats: {
        indexCreated: false,
        mappingsUpdated: false,
        documentsMigrated: 0,
        modelVersionsPerType: {},
      },
    });
  });

  it('records the metrics with the error when a migrator fails', async () => {
    const error = new Error('Unable to complete saved object migrations');
    migrateIndexMock.mockImplementation(async ({ indexPrefix, stats }) => {
      if (indexPrefix === '.kibana_task_manager') {
        if (stats) {
          stats.documentsMigrated = 5;
        }
        throw error;
      }
      return successResult(indexPrefix);
    });
    const options = createOptions();

    await expect(runZeroDowntimeMigration(options)).rejects.toThrow(error);

    expect(options.metrics.recordMigratorRun).toHaveBeenCalledWith({
      migrator: '.kibana_task_manager',
      durationMs: expect.any(Number),
      stats: expect.objectContaining({ documentsMigrated: 5 }),
      error,
    });
    expect(options.metrics.recordMigratorRun).toHaveBeenCalledWith(
      expect.objectContaining({ migrator: '.kibana' })
    );
  });
});
