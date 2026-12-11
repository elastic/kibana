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
import { type TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import {
  getKibanaMigratorTestKit,
  startElasticsearch,
  currentVersion,
} from '@kbn/migrator-test-kit';
import { getBaseMigratorParams, getFooType } from '../fixtures/zdt_base.fixtures';
import { parseLogFile } from '../test_utils';
import '../jest_matchers';

const logFilePath = Path.join(__dirname, 'cleanup_outdated_indices.test.log');

describe('v2 migration - cleanup of outdated indices', () => {
  let esServer: TestElasticsearchUtils['es'];

  beforeAll(async () => {
    await fs.unlink(logFilePath).catch(() => {});
    esServer = await startElasticsearch();
  });

  afterAll(async () => {
    await esServer?.stop();
  });

  const getMigratorKit = async ({
    kibanaVersion,
    cleanupOutdatedIndices,
  }: {
    kibanaVersion: string;
    cleanupOutdatedIndices: boolean;
  }) => {
    const baseParams = getBaseMigratorParams({ migrationAlgorithm: 'v2', kibanaVersion });
    return getKibanaMigratorTestKit({
      ...baseParams,
      logFilePath,
      types: [getFooType()],
      settings: {
        ...baseParams.settings,
        migrations: { ...baseParams.settings?.migrations, cleanupOutdatedIndices },
      },
    });
  };

  it('deletes the leftovers of past upgrades after upgrading, and keeps everything else', async () => {
    // a deployment that was upgraded all the way to 8.18.0
    const baseline = await getMigratorKit({
      kibanaVersion: '8.18.0',
      cleanupOutdatedIndices: false,
    });
    await baseline.runMigrations();

    const { client } = baseline;
    const createLeftover = (index: string, aliases: string[] = []) =>
      client.indices.create({
        index,
        aliases: Object.fromEntries(aliases.map((alias) => [alias, {}])),
      });

    await createLeftover('.kibana_8.6.0_001', ['.kibana_8.6.0']);
    await createLeftover('.kibana_7.17.0_001-reindexed-for-9', [
      '.kibana_7.17.0_001',
      '.kibana_7.17.0',
    ]);
    // must be kept: pre-7.11 leftovers have no version alias, so they are out of scope
    await createLeftover('.kibana_1-reindexed-for-8', ['.kibana_1']);
    // must be kept: someone created an alias on it
    await createLeftover('.kibana_8.5.0_001', ['.kibana_8.5.0', 'my-backup']);
    // must be kept: not a saved objects index
    await createLeftover('.kibana_security_session_1', ['.kibana_security_session']);

    const { runMigrations } = await getMigratorKit({
      kibanaVersion: currentVersion,
      cleanupOutdatedIndices: true,
    });
    await runMigrations();

    const indices = await client.indices.get({ index: '.kibana*' });
    expect(Object.keys(indices).sort()).toEqual([
      '.kibana_1-reindexed-for-8',
      '.kibana_8.18.0_001',
      '.kibana_8.5.0_001',
      '.kibana_security_session_1',
    ]);
    expect(Object.keys(indices['.kibana_8.18.0_001'].aliases ?? {})).toEqual(
      expect.arrayContaining(['.kibana', `.kibana_${currentVersion}`])
    );

    const records = await parseLogFile(logFilePath);
    expect(records).toContainLogEntries([
      'Not deleting outdated saved objects index [.kibana_8.5.0_001] because it has aliases [my-backup].',
      'Deleted 2 outdated saved objects indices left behind by previous upgrades',
    ]);
  });
});
