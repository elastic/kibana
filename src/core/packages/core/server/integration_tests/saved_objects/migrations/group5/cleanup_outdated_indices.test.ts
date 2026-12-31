/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import fs from 'fs/promises';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { type TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import {
  getKibanaMigratorTestKit,
  startElasticsearch,
  currentVersion,
} from '@kbn/migrator-test-kit';
import { getBaseMigratorParams, getFooType } from '../fixtures/zdt_base.fixtures';
import { parseLogFile } from '../test_utils';

const logFilePath = (name: string) => Path.join(__dirname, `cleanup_outdated_indices.${name}.log`);
const LOG_FILES = [
  'baseline',
  'too_recent',
  'warn',
  'disabled',
  'enabled',
  'nothing_to_delete',
].map(logFilePath);

const OLD = Date.now() - 60 * 24 * 60 * 60 * 1000;

/** Every shape the cleanup deletes */
const LEFTOVERS = [
  '.kibana_2',
  '.kibana_3-reindexed-for-8',
  '.kibana_7.17.0_001-reindexed-for-9',
  '.kibana_8.2.0_001',
  '.kibana_8.6.0_001',
  '.kibana_8.6.0_reindex_temp',
  '.kibana_pre6.5.0_001',
  '.kibana_task_manager_1',
  '.kibana_task_manager_pre7.4.0_001',
];

/** Leftovers that must be kept, with the reason given in the logs */
const KEPT = [
  [
    '.kibana_analytics_8.6.0_001',
    "the current aliases of .kibana_analytics don't point to one live index",
  ],
  ['.kibana_8.5.0_001', 'it has aliases [my-backup]'],
  ['.kibana_8.4.0_backup', 'unrecognized name'],
  ['.kibana_8.1.0_001', 'cannot determine last update'],
];

const waitForLogEntry = async (filePath: string, text: string, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const records = await parseLogFile(filePath).catch(() => []);
    const record = records.find(({ message }) => message.includes(text));
    if (record) {
      return record.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Log entry [${text}] not found in ${filePath}`);
};

describe('v2 migration - cleanup of outdated indices', () => {
  let esServer: TestElasticsearchUtils['es'];
  let client: ElasticsearchClient;

  const getIndices = async () =>
    Object.keys(await client.indices.get({ index: '.kibana*', expand_wildcards: 'all' })).sort();

  /** Runs the migrations of the current version, and waits for the background cleanup when asked */
  const runMigrations = async ({
    name,
    cleanupOutdatedIndices,
    // Elasticsearch doesn't let us backdate the creation of the test indices
    cleanupOutdatedIndicesMinAgeDays = 0,
    logLevel = 'info',
  }: {
    name: string;
    cleanupOutdatedIndices: boolean | 'warn';
    cleanupOutdatedIndicesMinAgeDays?: number;
    logLevel?: string;
  }) => {
    const baseParams = getBaseMigratorParams({ migrationAlgorithm: 'v2' });
    // The test kit's `runMigrations` stops the logging system once the migrations complete, which
    // would drop the logs of the background cleanup, so the migrator is run directly.
    const { migrator } = await getKibanaMigratorTestKit({
      ...baseParams,
      logFilePath: logFilePath(name),
      types: [getFooType()],
      settings: {
        ...baseParams.settings,
        logging: { loggers: [{ name: 'root', level: logLevel, appenders: ['file'] }] },
        migrations: {
          ...baseParams.settings?.migrations,
          cleanupOutdatedIndices,
          cleanupOutdatedIndicesMinAgeDays,
        },
      },
    });
    migrator.prepareMigrations();
    await migrator.runMigrations();
  };

  const createIndex = async (
    index: string,
    {
      aliases = [],
      updatedAt = OLD,
      writeBlock = false,
    }: {
      aliases?: string[];
      /** null leaves the index empty */
      updatedAt?: number | null;
      writeBlock?: boolean;
    } = {}
  ) => {
    await client.indices.create({
      index,
      aliases: Object.fromEntries(aliases.map((alias) => [alias, {}])),
      mappings: { properties: { updated_at: { type: 'date' } } },
    });
    if (updatedAt !== null) {
      await client.index({
        index,
        document: { updated_at: new Date(updatedAt).toISOString() },
        refresh: true,
      });
    }
    if (writeBlock) {
      await client.indices.putSettings({ index, settings: { 'index.blocks.write': true } });
    }
  };

  let indicesBefore: string[];

  beforeAll(async () => {
    await Promise.all(LOG_FILES.map((file) => fs.unlink(file).catch(() => {})));
    esServer = await startElasticsearch();

    // a deployment that was upgraded all the way to 8.18.0
    const baseline = await getKibanaMigratorTestKit({
      ...getBaseMigratorParams({ migrationAlgorithm: 'v2', kibanaVersion: '8.18.0' }),
      logFilePath: logFilePath('baseline'),
      types: [getFooType()],
    });
    await baseline.runMigrations();
    client = baseline.client;

    // leftovers that must be deleted
    await createIndex('.kibana_8.6.0_001', { aliases: ['.kibana_8.6.0'] });
    await createIndex('.kibana_7.17.0_001-reindexed-for-9', {
      aliases: ['.kibana_7.17.0_001', '.kibana_7.17.0'],
    });
    await createIndex('.kibana_8.2.0_001', { aliases: ['.kibana_8.2.0'], writeBlock: true });
    await createIndex('.kibana_8.6.0_reindex_temp');
    await createIndex('.kibana_2');
    await createIndex('.kibana_3-reindexed-for-8', { aliases: ['.kibana_3'] });
    await createIndex('.kibana_pre6.5.0_001');
    await createIndex('.kibana_task_manager_1');
    await createIndex('.kibana_task_manager_pre7.4.0_001');

    // the live task manager index: an old copy that both current aliases point to
    await createIndex('.kibana_task_manager_7.17.0_001-reindexed-for-9', {
      aliases: [
        '.kibana_task_manager',
        '.kibana_task_manager_7.17.0_001',
        `.kibana_task_manager_${currentVersion}`,
      ],
    });

    // `.kibana_analytics` and `.kibana_analytics_<current>` point to different indices
    await createIndex('.kibana_analytics_8.8.0_001', { aliases: ['.kibana_analytics'] });
    await createIndex('.kibana_analytics_9.0.0_001', {
      aliases: [`.kibana_analytics_${currentVersion}`],
    });
    await createIndex('.kibana_analytics_8.6.0_001', { aliases: ['.kibana_analytics_8.6.0'] });

    // leftovers that must be kept
    await createIndex('.kibana_8.5.0_001', { aliases: ['.kibana_8.5.0', 'my-backup'] });
    await createIndex('.kibana_8.4.0_backup', { aliases: ['.kibana_8.4.0'] });
    await createIndex('.kibana_8.1.0_001', { aliases: ['.kibana_8.1.0'], updatedAt: null });

    // not saved object indices
    await createIndex('.kibana_security_session_1', { aliases: ['.kibana_security_session'] });
    await createIndex('.kibana_1_backup');

    indicesBefore = await getIndices();
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  it('keeps indices younger than the minimum age', async () => {
    await runMigrations({
      name: 'too_recent',
      cleanupOutdatedIndices: 'warn',
      cleanupOutdatedIndicesMinAgeDays: 30,
      logLevel: 'debug',
    });
    const message = await waitForLogEntry(
      logFilePath('too_recent'),
      'No outdated saved object indices to delete'
    );

    LEFTOVERS.forEach((index) =>
      expect(message).toContain(`${index} (it was created less than 30 days ago)`)
    );
    expect(await getIndices()).toEqual(indicesBefore);
  });

  it("only logs what it would do in 'warn' mode", async () => {
    await runMigrations({ name: 'warn', cleanupOutdatedIndices: 'warn' });
    const message = await waitForLogEntry(
      logFilePath('warn'),
      'outdated saved object indices left behind by previous upgrades'
    );

    expect(message).toContain(
      `Found ${LEFTOVERS.length} outdated saved object indices left behind by previous upgrades. Would delete: [${LEFTOVERS.join(
        ', '
      )}].`
    );
    KEPT.forEach(([index, reason]) => expect(message).toContain(`${index} (${reason})`));
    expect(await getIndices()).toEqual(indicesBefore);
  });

  it('does nothing when disabled', async () => {
    await runMigrations({ name: 'disabled', cleanupOutdatedIndices: false });
    // the cleanup would have been started right after the migrations
    await new Promise((resolve) => setTimeout(resolve, 2_000));

    const records = await parseLogFile(logFilePath('disabled'));
    expect(records.filter(({ message }) => message.includes('outdated saved object'))).toEqual([]);
    expect(await getIndices()).toEqual(indicesBefore);
  });

  it('deletes exactly the indices it listed when enabled', async () => {
    await runMigrations({ name: 'enabled', cleanupOutdatedIndices: true });
    const message = await waitForLogEntry(
      logFilePath('enabled'),
      'Cleaned up outdated saved object indices'
    );

    expect(message).toContain(`${LEFTOVERS.length} deleted, 0 failed, ${KEPT.length} kept.`);
    expect(await getIndices()).toEqual(indicesBefore.filter((index) => !LEFTOVERS.includes(index)));
  });

  it("logs nothing in 'warn' mode when there is nothing left to delete", async () => {
    await runMigrations({
      name: 'nothing_to_delete',
      cleanupOutdatedIndices: 'warn',
      logLevel: 'debug',
    });
    await waitForLogEntry(
      logFilePath('nothing_to_delete'),
      'No outdated saved object indices to delete'
    );

    const records = await parseLogFile(logFilePath('nothing_to_delete'));
    expect(records.filter(({ message }) => message.includes('Would delete'))).toEqual([]);
  });
});
