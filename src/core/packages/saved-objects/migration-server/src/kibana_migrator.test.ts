/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { take } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import type { SavedObjectsType } from '@kbn/core-saved-objects-server';
import {
  type MigrationResult,
  SavedObjectTypeRegistry,
} from '@kbn/core-saved-objects-base-server/internal';
import { KibanaMigrator, type KibanaMigratorOptions } from './kibana_migrator';
import { DocumentMigrator } from './document_migrator';
import { ByteSizeValue } from '@kbn/config-schema';
import { docLinksServiceMock } from '@kbn/core-doc-links-server/mocks';
import { lastValueFrom } from 'rxjs';
import { runV2Migration } from './run_v2_migration';
import { runZeroDowntimeMigration } from './zdt';
import { cleanupOutdatedIndices } from './cleanup_outdated_indices';

const V2_SUCCESSFUL_MIGRATION_RESULT: MigrationResult[] = [
  {
    sourceIndex: '.my_index_pre8.2.3_001',
    destIndex: '.my_index_8.2.3_001',
    elapsedMs: 14,
    status: 'migrated',
  },
];

const ZDT_SUCCESSFUL_MIGRATION_RESULT: MigrationResult[] = [
  {
    sourceIndex: '.my_index_8.8.0_001',
    destIndex: '.my_index_8.8.1_001',
    elapsedMs: 14,
    status: 'migrated',
  },
  {
    destIndex: '.other_index_8.8.0_001',
    elapsedMs: 128,
    status: 'patched',
  },
];

jest.mock('./run_v2_migration', () => {
  return {
    runV2Migration: jest.fn((options): Promise<MigrationResult[]> => {
      options.logger.info('Running v2 migrations');
      return Promise.resolve(V2_SUCCESSFUL_MIGRATION_RESULT);
    }),
  };
});

jest.mock('./zdt', () => {
  return {
    runZeroDowntimeMigration: jest.fn((): Promise<MigrationResult[]> =>
      Promise.resolve(ZDT_SUCCESSFUL_MIGRATION_RESULT)
    ),
  };
});

jest.mock('./cleanup_outdated_indices', () => ({
  cleanupOutdatedIndices: jest.fn(() => Promise.resolve({ outdated: [], failed: [], kept: [] })),
}));

const createRegistry = (types: Array<Partial<SavedObjectsType>>) => {
  const registry = new SavedObjectTypeRegistry();
  types.forEach((type) =>
    registry.registerType({
      name: 'unknown',
      hidden: false,
      namespaceType: 'single',
      mappings: { properties: {} },
      migrations: {},
      ...type,
    })
  );
  return registry;
};

const mockRunV2Migration = runV2Migration as jest.MockedFunction<typeof runV2Migration>;
const mockRunZeroDowntimeMigration = runZeroDowntimeMigration as jest.MockedFunction<
  typeof runZeroDowntimeMigration
>;
const mockCleanupOutdatedIndices = cleanupOutdatedIndices as jest.MockedFunction<
  typeof cleanupOutdatedIndices
>;

describe('KibanaMigrator', () => {
  beforeEach(() => {
    mockRunV2Migration.mockClear();
    mockRunZeroDowntimeMigration.mockClear();
    mockCleanupOutdatedIndices.mockClear();
  });
  describe('getActiveMappings', () => {
    it('returns full index mappings w/ core properties', () => {
      const options = mockOptions();
      options.typeRegistry = createRegistry([
        {
          name: 'amap',
          mappings: {
            properties: { field: { type: 'text' } },
          },
        },
        {
          name: 'bmap',
          indexPattern: '.other_index',
          mappings: {
            properties: { field: { type: 'text' } },
          },
        },
      ]);

      const mappings = new KibanaMigrator(options).getActiveMappings();
      expect(mappings).toMatchSnapshot();
    });
  });

  describe('migrateDocument', () => {
    it('throws an error if documentMigrator.prepareMigrations is not called previously', () => {
      const options = mockOptions();
      const kibanaMigrator = new KibanaMigrator(options);
      const doc = {} as any;
      expect(() => kibanaMigrator.migrateDocument(doc)).toThrow(
        /Migrations are not ready. Make sure prepareMigrations is called first./i
      );
    });

    // TODO check if it applies
    it('calls documentMigrator.migrate', () => {
      const options = mockOptions();
      const kibanaMigrator = new KibanaMigrator(options);
      jest.spyOn(DocumentMigrator.prototype, 'migrate').mockImplementation((doc) => doc);
      const doc = {} as any;

      expect(() => kibanaMigrator.migrateDocument(doc)).not.toThrow();
      expect(DocumentMigrator.prototype.migrate).toHaveBeenCalledTimes(1);
    });
  });

  describe('runMigrations', () => {
    it("calls runV2Migration with the right params when the migration algorithm is 'v2'", async () => {
      const options = mockOptions();
      const migrator = new KibanaMigrator(options);
      migrator.prepareMigrations();
      const res = await migrator.runMigrations();

      expect(runV2Migration).toHaveBeenCalledTimes(1);
      expect(runZeroDowntimeMigration).not.toHaveBeenCalled();
      expect(runV2Migration).toHaveBeenCalledWith(
        expect.objectContaining({
          kibanaVersion: '8.2.3',
          kibanaIndexPrefix: '.my_index',
          migrationConfig: options.soMigrationsConfig,
          waitForMigrationCompletion: false,
        })
      );
      expect(res).toEqual(V2_SUCCESSFUL_MIGRATION_RESULT);
    });

    it("calls runZeroDowntimeMigration with the right params when the migration algorithm is 'zdt'", async () => {
      const options = mockOptions('zdt');
      const migrator = new KibanaMigrator(options);
      migrator.prepareMigrations();
      const res = await migrator.runMigrations();

      expect(runZeroDowntimeMigration).toHaveBeenCalledTimes(1);
      expect(runV2Migration).not.toHaveBeenCalled();
      expect(runZeroDowntimeMigration).toHaveBeenCalledWith(
        expect.objectContaining({
          kibanaVersion: '8.2.3',
          kibanaIndexPrefix: '.my_index',
          migrationConfig: options.soMigrationsConfig,
        })
      );
      expect(res).toEqual(ZDT_SUCCESSFUL_MIGRATION_RESULT);
    });

    it('only runs migrations once if called multiple times', async () => {
      const options = mockOptions();
      const migrator = new KibanaMigrator(options);
      migrator.prepareMigrations();
      await migrator.runMigrations();
      await migrator.runMigrations();
      await migrator.runMigrations();

      // indices.get is called twice during a single migration
      expect(runV2Migration).toHaveBeenCalledTimes(1);
    });

    it('emits v2 results on getMigratorResult$()', async () => {
      const options = mockOptions();
      const migrator = new KibanaMigrator(options);
      const migratorStatus = lastValueFrom(migrator.getStatus$().pipe(take(3)));
      migrator.prepareMigrations();
      await migrator.runMigrations();

      const { status, result } = await migratorStatus;
      expect(status).toEqual('completed');
      expect(result).toEqual(V2_SUCCESSFUL_MIGRATION_RESULT);
    });

    it('emits zdt results on getMigratorResult$()', async () => {
      const options = mockOptions('zdt');
      const migrator = new KibanaMigrator(options);
      const migratorStatus = lastValueFrom(migrator.getStatus$().pipe(take(3)));
      migrator.prepareMigrations();
      await migrator.runMigrations();

      const { status, result } = await migratorStatus;
      expect(status).toEqual('completed');
      expect(result).toEqual(ZDT_SUCCESSFUL_MIGRATION_RESULT);
    });

    it('rejects when the v2 migrator algorithm rejects', async () => {
      const options = mockOptions();
      const migrator = new KibanaMigrator(options);

      const fatal = new Error(
        `Unable to complete saved object migrations for the [${options.kibanaIndex}] index: Something went horribly wrong`
      );
      mockRunV2Migration.mockRejectedValueOnce(fatal);

      migrator.prepareMigrations();
      expect(migrator.runMigrations()).rejects.toEqual(fatal);
    });

    it('rejects when the zdt migrator algorithm rejects', async () => {
      const options = mockOptions('zdt');
      const migrator = new KibanaMigrator(options);

      const fatal = new Error(
        `Unable to complete saved object migrations for the [${options.kibanaIndex}] index: Something went terribly wrong`
      );
      mockRunZeroDowntimeMigration.mockRejectedValueOnce(fatal);

      migrator.prepareMigrations();
      expect(migrator.runMigrations()).rejects.toEqual(fatal);
    });

    it('does not log intermediate steps when `useCumulativeLogger: true`', async () => {
      const options = mockOptions();
      (options.soMigrationsConfig.useCumulativeLogger as boolean) = true; // casting because soMigrationsConfig are readonly
      const migrator = new KibanaMigrator(options);
      migrator.prepareMigrations();
      await migrator.runMigrations();

      expect(options.logger.info).toHaveBeenCalledTimes(0);
      expect(options.logger.warn).toHaveBeenCalledTimes(0);
      expect(options.logger.error).toHaveBeenCalledTimes(0);
    });

    it('logs the intermediate steps when `useCumulativeLogger: false`', async () => {
      const options = mockOptions();
      (options.soMigrationsConfig.useCumulativeLogger as boolean) = false; // casting because soMigrationsConfig are readonly
      const migrator = new KibanaMigrator(options);
      migrator.prepareMigrations();
      await migrator.runMigrations();

      expect(options.logger.info).toHaveBeenCalledTimes(1);
      expect(options.logger.warn).toHaveBeenCalledTimes(0);
      expect(options.logger.error).toHaveBeenCalledTimes(0);
      expect(options.logger.info).toHaveBeenNthCalledWith(1, 'Running v2 migrations');
    });

    describe('outdated indices cleanup', () => {
      const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

      const createMigrator = ({
        mode = 'warn',
        algorithm = 'v2',
        waitForMigrationCompletion = false,
      }: {
        mode?: boolean | 'warn';
        algorithm?: 'v2' | 'zdt';
        waitForMigrationCompletion?: boolean;
      } = {}) => {
        const options = mockOptions(algorithm);
        const migrator = new KibanaMigrator({
          ...options,
          waitForMigrationCompletion,
          soMigrationsConfig: { ...options.soMigrationsConfig, cleanupOutdatedIndices: mode },
        });
        migrator.prepareMigrations();
        return { options, migrator };
      };

      it('starts the cleanup once the migrations complete, with a short timeout client', async () => {
        const { options, migrator } = createMigrator();
        await migrator.runMigrations();

        expect(mockCleanupOutdatedIndices).toHaveBeenCalledTimes(1);
        expect(mockCleanupOutdatedIndices).toHaveBeenCalledWith({
          client: options.client,
          logger: options.logger,
          mode: 'warn',
          indexPrefixes: [
            '.kibana',
            '.kibana_task_manager',
            '.kibana_alerting_cases',
            '.kibana_ingest',
            '.kibana_security_solution',
            '.kibana_analytics',
            '.kibana_usage_counters',
            '.kibana_search_solution',
          ],
          kibanaVersion: '8.2.3',
          minAgeDays: 30,
        });
        expect(options.client.child).toHaveBeenCalledWith({
          requestTimeout: 30_000,
          maxRetries: 1,
        });
      });

      it('does not wait for the cleanup to finish', async () => {
        mockCleanupOutdatedIndices.mockReturnValueOnce(new Promise(() => {}));
        const { migrator } = createMigrator();

        await expect(migrator.runMigrations()).resolves.toEqual(V2_SUCCESSFUL_MIGRATION_RESULT);
      });

      it('logs a warning, without an unhandled rejection, when the cleanup rejects', async () => {
        const unhandledRejection = jest.fn();
        process.on('unhandledRejection', unhandledRejection);
        try {
          mockCleanupOutdatedIndices.mockRejectedValueOnce(new Error('boom'));
          const { options, migrator } = createMigrator();

          await expect(migrator.runMigrations()).resolves.toEqual(V2_SUCCESSFUL_MIGRATION_RESULT);
          await flushPromises();

          expect(options.logger.warn).toHaveBeenCalledWith(
            'Failed to clean up outdated saved object indices: boom'
          );
          expect(unhandledRejection).not.toHaveBeenCalled();
        } finally {
          process.removeListener('unhandledRejection', unhandledRejection);
        }
      });

      it('runs once per process and skips reruns', async () => {
        const { migrator } = createMigrator();
        await migrator.runMigrations({ rerun: true });
        expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();

        await migrator.runMigrations({ rerun: true });
        await migrator.runMigrations();
        await migrator.runMigrations({ rerun: true });
        expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();
      });

      it('runs only once when migrations are run several times', async () => {
        const { migrator } = createMigrator();
        await migrator.runMigrations();
        await migrator.runMigrations();
        await migrator.runMigrations({ rerun: true });

        expect(mockCleanupOutdatedIndices).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['the setting is false', { mode: false }],
        ['the algorithm is zdt', { algorithm: 'zdt' as const }],
        ['the node waits for another instance to migrate', { waitForMigrationCompletion: true }],
      ])('does not clean up when %s', async (_, params) => {
        const { migrator } = createMigrator(params);
        await migrator.runMigrations();

        expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();
      });

      it('does not clean up when the migration fails', async () => {
        mockRunV2Migration.mockRejectedValueOnce(new Error('migration failed'));
        const { migrator } = createMigrator();

        await expect(migrator.runMigrations()).rejects.toThrow('migration failed');
        expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();
      });
    });
  });
});

const mockOptions = (algorithm: 'v2' | 'zdt' = 'v2'): KibanaMigratorOptions => {
  const mockedClient = elasticsearchClientMock.createElasticsearchClient();
  (mockedClient as any).child = jest.fn().mockImplementation(() => mockedClient);

  return {
    logger: loggingSystemMock.create().get(),
    kibanaVersion: '8.2.3',
    waitForMigrationCompletion: false,
    hashToVersionMap: {},
    typeRegistry: createRegistry([
      // typeRegistry depicts an updated index map:
      //   .my_index: ['testtype', 'testtype3'],
      //   .other_index: ['testtype2'],
      //   .task_index': ['testtasktype'],
      {
        name: 'testtype',
        hidden: false,
        namespaceType: 'single',
        mappings: {
          properties: {
            name: { type: 'keyword' },
          },
        },
        migrations: { '8.2.3': jest.fn().mockImplementation((doc) => doc) },
      },
      {
        name: 'testtype2',
        hidden: false,
        namespaceType: 'single',
        // We are moving 'testtype2' from '.my_index' to '.other_index'
        indexPattern: '.other_index',
        mappings: {
          properties: {
            name: { type: 'keyword' },
          },
        },
        migrations: {},
      },
      {
        name: 'testtasktype',
        hidden: false,
        namespaceType: 'single',
        indexPattern: '.task_index',
        mappings: {
          properties: {
            name: { type: 'keyword' },
          },
        },
        migrations: {},
      },
      {
        // We are moving 'testtype3' from '.my_complementary_index' to '.my_index'
        name: 'testtype3',
        hidden: false,
        namespaceType: 'single',
        mappings: {
          properties: {
            name: { type: 'keyword' },
          },
        },
        migrations: {},
      },
    ]),
    kibanaIndex: '.my_index',
    soMigrationsConfig: {
      algorithm,
      batchSize: 20,
      maxBatchSizeBytes: ByteSizeValue.parse('20mb'),
      maxReadBatchSizeBytes: new ByteSizeValue(536870888),
      pollInterval: 20000,
      scrollDuration: '10m',
      skip: false,
      retryAttempts: 20,
      zdt: {
        metaPickupSyncDelaySec: 120,
        runOnRoles: ['migrator'],
      },
      useCumulativeLogger: true,
      cleanupOutdatedIndices: false,
      cleanupOutdatedIndicesMinAgeDays: 30,
    },
    client: mockedClient,
    docLinks: docLinksServiceMock.createSetupContract(),
    nodeRoles: { backgroundTasks: true, ui: true, migrator: true },
    esCapabilities: elasticsearchServiceMock.createCapabilities(),
  };
};
