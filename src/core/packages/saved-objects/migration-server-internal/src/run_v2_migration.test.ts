/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import buffer from 'buffer';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import {
  type MigrationResult,
  SavedObjectsSerializer,
} from '@kbn/core-saved-objects-base-server-internal';
import { ByteSizeValue } from '@kbn/config-schema';
import { docLinksServiceMock } from '@kbn/core-doc-links-server-mocks';
import type { RunV2MigrationOpts } from './run_v2_migration';
import { runV2Migration } from './run_v2_migration';
import { DocumentMigrator } from './document_migrator';
import { ALLOWED_CONVERT_VERSION } from './kibana_migrator_constants';
import { buildTypesMappings, createIndexMap } from './core';
import { runResilientMigrator } from './run_resilient_migrator';
import {
  hashToVersionMapMock,
  savedObjectTypeRegistryMock,
} from './run_resilient_migrator.fixtures';
import { getIndexDetails } from './core/get_index_details';
import { isMemoryConstrained } from './low_memory';
import { cleanupOutdatedIndices } from './cleanup_outdated_indices';

jest.mock('./cleanup_outdated_indices', () => ({
  cleanupOutdatedIndices: jest.fn(() => Promise.resolve([])),
}));

jest.mock('./low_memory', () => {
  const actual = jest.requireActual('./low_memory');
  return {
    ...actual,
    isMemoryConstrained: jest.fn(() => false),
  };
});

jest.mock('./core', () => {
  const actual = jest.requireActual('./core');
  return {
    ...actual,
    createIndexMap: jest.fn(actual.createIndexMap),
  };
});

jest.mock('./core/get_index_details', () => {
  const actual = jest.requireActual('./core/get_index_details');
  return {
    ...actual,
    getIndexDetails: jest.fn(() =>
      Promise.resolve({
        mappings: {},
        aliases: ['.my_index', '.my_index_9.1.0'],
      })
    ),
  };
});

const V2_SUCCESSFUL_MIGRATION_RESULT: MigrationResult[] = [
  {
    sourceIndex: '.my_index_pre8.2.3_001',
    destIndex: '.my_index_8.2.3_001',
    elapsedMs: 16,
    status: 'migrated',
  },
  {
    sourceIndex: '.other_index_pre8.2.3_001',
    destIndex: '.other_index_8.2.3_001',
    elapsedMs: 8,
    status: 'migrated',
  },
  {
    destIndex: '.task_index_8.2.3_001',
    elapsedMs: 4,
    status: 'patched',
  },
];

jest.mock('./run_resilient_migrator', () => {
  const actual = jest.requireActual('./run_resilient_migrator');
  return {
    ...actual,
    runResilientMigrator: jest.fn(() => Promise.resolve(V2_SUCCESSFUL_MIGRATION_RESULT)),
  };
});

const nextTick = () => new Promise((resolve) => setImmediate(resolve));
const mockCreateIndexMap = createIndexMap as jest.MockedFunction<typeof createIndexMap>;
const mockRunResilientMigrator = runResilientMigrator as jest.MockedFunction<
  typeof runResilientMigrator
>;

const mockGetIndexDetails = getIndexDetails as jest.MockedFunction<typeof getIndexDetails>;
const mockIsMemoryConstrained = isMemoryConstrained as jest.MockedFunction<
  typeof isMemoryConstrained
>;
const mockCleanupOutdatedIndices = cleanupOutdatedIndices as jest.MockedFunction<
  typeof cleanupOutdatedIndices
>;

describe('runV2Migration', () => {
  beforeEach(() => {
    mockCreateIndexMap.mockClear();
    mockRunResilientMigrator.mockReset();
    mockRunResilientMigrator.mockResolvedValue(V2_SUCCESSFUL_MIGRATION_RESULT[0]);
    mockIsMemoryConstrained.mockReset();
    mockIsMemoryConstrained.mockReturnValue(false);
    mockCleanupOutdatedIndices.mockClear();
  });

  it('rejects if prepare migrations has not been called on the documentMigrator', async () => {
    const options = mockOptions();
    await expect(runV2Migration(options)).rejects.toEqual(
      new Error('Migrations are not ready. Make sure prepareMigrations is called first.')
    );
  });

  it('executes normally if the .kibana index does not exist', async () => {
    mockGetIndexDetails.mockRejectedValueOnce({
      meta: {
        statusCode: 404,
      },
    });
    const options = mockOptions();
    options.documentMigrator.prepareMigrations();
    await runV2Migration(options);
  });

  it('rejects if it detects we are upgrading from a version <8.18.0', async () => {
    mockGetIndexDetails.mockResolvedValueOnce({
      mappings: {},
      aliases: ['.kibana', '.kibana_8.17.0'],
    });
    const options = mockOptions('9.1.0');
    options.documentMigrator.prepareMigrations();
    await expect(runV2Migration(options)).rejects.toEqual(
      new Error(
        'Kibana 8.17.0 deployment detected. Please upgrade to Kibana 8.18.0 or newer before upgrading to 9.x series.'
      )
    );
  });

  describe('outdated indices cleanup', () => {
    const withCleanup = (overrides: Partial<RunV2MigrationOpts> = {}) => {
      const options = mockOptions();
      const opts: RunV2MigrationOpts = {
        ...options,
        ...overrides,
        migrationConfig: { ...options.migrationConfig, cleanupOutdatedIndices: true },
      };
      opts.documentMigrator.prepareMigrations();
      return opts;
    };

    it('cleans up the indices of every migrator once all of them complete', async () => {
      const options = withCleanup();
      await runV2Migration(options);
      expect(mockCleanupOutdatedIndices).toHaveBeenCalledTimes(1);
      expect(mockCleanupOutdatedIndices).toHaveBeenCalledWith({
        client: options.elasticsearchClient,
        logger: options.logger,
        indexPrefixes: ['.my_index', '.other_index', '.task_index'],
        kibanaVersion: options.kibanaVersion,
      });
    });

    it('does not clean up when the setting is disabled', async () => {
      const options = mockOptions();
      options.documentMigrator.prepareMigrations();
      await runV2Migration(options);
      expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();
    });

    it('does not clean up on nodes that wait for another instance to migrate', async () => {
      await runV2Migration(withCleanup({ waitForMigrationCompletion: true }));
      expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();
    });

    it('does not clean up when a migrator fails', async () => {
      mockRunResilientMigrator.mockRejectedValueOnce(new Error('migration failed'));
      await expect(runV2Migration(withCleanup())).rejects.toThrow('migration failed');
      expect(mockCleanupOutdatedIndices).not.toHaveBeenCalled();
    });
  });

  it('calls createIndexMap with the right params', async () => {
    const options = mockOptions();
    options.documentMigrator.prepareMigrations();
    await runV2Migration(options);
    expect(createIndexMap).toHaveBeenCalledTimes(1);
    expect(createIndexMap).toHaveBeenCalledWith({
      kibanaIndexName: options.kibanaIndexPrefix,
      indexMap: options.mappingProperties,
      registry: options.typeRegistry,
    });
  });

  it('calls runResilientMigrator for each migrator it must spawn', async () => {
    const options = mockOptions();
    options.documentMigrator.prepareMigrations();
    await runV2Migration(options);
    expect(runResilientMigrator).toHaveBeenCalledTimes(3);
    const runResilientMigratorCommonParams = {
      client: options.elasticsearchClient,
      kibanaVersion: options.kibanaVersion,
      logger: options.logger,
      migrationsConfig: options.migrationConfig,
      typeRegistry: options.typeRegistry,
    };
    expect(runResilientMigrator).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        ...runResilientMigratorCommonParams,
        indexPrefix: '.my_index',
      })
    );
    expect(runResilientMigrator).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        ...runResilientMigratorCommonParams,
        indexPrefix: '.other_index',
      })
    );
    expect(runResilientMigrator).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        ...runResilientMigratorCommonParams,
        indexPrefix: '.task_index',
      })
    );
  });

  it('awaits on all runResilientMigrator promises, and resolves with the results of each of them', async () => {
    let resolveMyIndex: (value: MigrationResult) => void;
    let resolveOtherIndex: (value: MigrationResult) => void;
    let resolveTaskIndex: (value: MigrationResult) => void;

    const myIndexPromise = new Promise<MigrationResult>((resolve) => {
      resolveMyIndex = resolve;
    });
    const otherIndexPromise = new Promise<MigrationResult>((resolve) => {
      resolveOtherIndex = resolve;
    });
    const taskIndexPromise = new Promise<MigrationResult>((resolve) => {
      resolveTaskIndex = resolve;
    });

    let migrationResults: MigrationResult[] | undefined;

    mockRunResilientMigrator.mockReturnValueOnce(myIndexPromise);
    mockRunResilientMigrator.mockReturnValueOnce(otherIndexPromise);
    mockRunResilientMigrator.mockReturnValueOnce(taskIndexPromise);
    const options = mockOptions();
    options.documentMigrator.prepareMigrations();

    runV2Migration(options).then((results) => (migrationResults = results));
    await nextTick();
    expect(migrationResults).toBeUndefined();
    resolveMyIndex!(V2_SUCCESSFUL_MIGRATION_RESULT[0]);
    resolveOtherIndex!(V2_SUCCESSFUL_MIGRATION_RESULT[1]);
    await nextTick();
    expect(migrationResults).toBeUndefined();
    resolveTaskIndex!(V2_SUCCESSFUL_MIGRATION_RESULT[2]);
    await nextTick();
    expect(migrationResults).toEqual(V2_SUCCESSFUL_MIGRATION_RESULT);
  });

  it('rejects if one of the runResilientMigrator promises rejects', async () => {
    mockRunResilientMigrator.mockResolvedValueOnce(V2_SUCCESSFUL_MIGRATION_RESULT[0]);
    mockRunResilientMigrator.mockResolvedValueOnce(V2_SUCCESSFUL_MIGRATION_RESULT[1]);
    const myTaskIndexMigratorError = new Error(
      'Something terrible and unexpected happened whilst tyring to migrate .task_index'
    );
    mockRunResilientMigrator.mockRejectedValueOnce(myTaskIndexMigratorError);
    const options = mockOptions();
    options.documentMigrator.prepareMigrations();

    await expect(runV2Migration(options)).rejects.toThrow(myTaskIndexMigratorError);
  });

  describe('when the instance is memory constrained', () => {
    beforeEach(() => {
      mockIsMemoryConstrained.mockReturnValue(true);
    });

    it('reduces the batch size to 100 and passes it to each migrator', async () => {
      const options = mockOptions();
      options.migrationConfig = { ...options.migrationConfig, batchSize: 1000 };
      options.documentMigrator.prepareMigrations();

      await runV2Migration(options);

      expect(runResilientMigrator).toHaveBeenCalledTimes(3);
      for (let nth = 1; nth <= 3; nth++) {
        expect(runResilientMigrator).toHaveBeenNthCalledWith(
          nth,
          expect.objectContaining({
            migrationsConfig: expect.objectContaining({ batchSize: 100 }),
          })
        );
      }
    });

    it('does not increase the batch size when it is already below the reduced value', async () => {
      const options = mockOptions();
      options.migrationConfig = { ...options.migrationConfig, batchSize: 20 };
      options.documentMigrator.prepareMigrations();

      await runV2Migration(options);

      expect(runResilientMigrator).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          migrationsConfig: expect.objectContaining({ batchSize: 20 }),
        })
      );
    });

    it('runs the migrators sequentially rather than in parallel', async () => {
      const resolvers: Array<(value: MigrationResult) => void> = [];
      mockRunResilientMigrator.mockImplementation(
        () => new Promise<MigrationResult>((resolve) => resolvers.push(resolve))
      );

      const options = mockOptions();
      options.documentMigrator.prepareMigrations();

      let migrationResults: MigrationResult[] | undefined;
      runV2Migration(options).then((results) => (migrationResults = results));

      await nextTick();
      // only the first migrator should have started
      expect(runResilientMigrator).toHaveBeenCalledTimes(1);

      resolvers[0](V2_SUCCESSFUL_MIGRATION_RESULT[0]);
      await nextTick();
      // the second migrator only starts once the first has resolved
      expect(runResilientMigrator).toHaveBeenCalledTimes(2);

      resolvers[1](V2_SUCCESSFUL_MIGRATION_RESULT[1]);
      await nextTick();
      expect(runResilientMigrator).toHaveBeenCalledTimes(3);

      expect(migrationResults).toBeUndefined();
      resolvers[2](V2_SUCCESSFUL_MIGRATION_RESULT[2]);
      await nextTick();
      expect(migrationResults).toEqual([
        V2_SUCCESSFUL_MIGRATION_RESULT[0],
        V2_SUCCESSFUL_MIGRATION_RESULT[1],
        V2_SUCCESSFUL_MIGRATION_RESULT[2],
      ]);
    });
  });
});

const mockOptions = (kibanaVersion = '8.2.3'): RunV2MigrationOpts => {
  const mockedClient = elasticsearchClientMock.createElasticsearchClient();
  (mockedClient as any).child = jest.fn().mockImplementation(() => mockedClient);

  const typeRegistry = savedObjectTypeRegistryMock;

  const logger = loggingSystemMock.create().get();

  return {
    logger,
    kibanaVersion,
    waitForMigrationCompletion: false,
    typeRegistry,
    kibanaIndexPrefix: '.my_index',
    hashToVersionMap: hashToVersionMapMock,
    migrationConfig: {
      algorithm: 'v2' as const,
      batchSize: 20,
      maxBatchSizeBytes: ByteSizeValue.parse('20mb'),
      maxReadBatchSizeBytes: new ByteSizeValue(buffer.constants.MAX_STRING_LENGTH),
      pollInterval: 20000,
      scrollDuration: '10m',
      skip: false,
      retryAttempts: 20,
      zdt: {
        metaPickupSyncDelaySec: 120,
        runOnRoles: ['migrator'],
      },
      useCumulativeLogger: false,
      cleanupOutdatedIndices: false,
    },
    elasticsearchClient: mockedClient,
    docLinks: docLinksServiceMock.createSetupContract(),
    documentMigrator: new DocumentMigrator({
      kibanaVersion,
      convertVersion: ALLOWED_CONVERT_VERSION,
      typeRegistry,
      log: logger,
    }),
    serializer: new SavedObjectsSerializer(typeRegistry),
    mappingProperties: buildTypesMappings(typeRegistry.getAllTypes()),
    esCapabilities: elasticsearchServiceMock.createCapabilities(),
    kibanaVersionCheck: '8.18.0',
    meter: { record: jest.fn() },
  };
};
