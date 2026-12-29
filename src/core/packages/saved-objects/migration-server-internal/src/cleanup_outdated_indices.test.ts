/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { cleanupOutdatedIndices, getOutdatedIndices } from './cleanup_outdated_indices';

const PREFIXES = ['.kibana', '.kibana_task_manager', '.kibana_analytics', '.kibana_ingest'];
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 1);
const OLD = NOW - 60 * DAY;
const RECENT = NOW - DAY;

const index = (aliases: string[] = [], creationDate = OLD) => ({
  aliases: Object.fromEntries(aliases.map((name) => [name, {}])),
  settings: { index: { creation_date: String(creationDate) } },
});

/** A cluster created on 7.3, upgraded through every migration algorithm up to 9.7.0 */
const upgradedClusterIndices = () => ({
  // live indices: names carry the version that created them, aliases tell they are current
  '.kibana_8.8.0_001': index(['.kibana', '.kibana_8.8.0', '.kibana_9.7.0']),
  '.kibana_task_manager_7.17.0_001-reindexed-for-9': index([
    '.kibana_task_manager',
    '.kibana_task_manager_7.17.0_001',
    '.kibana_task_manager_7.17.0',
    '.kibana_task_manager_9.7.0',
  ]),
  '.kibana_analytics_8.8.0_001': index(['.kibana_analytics', '.kibana_analytics_9.7.0']),
  '.kibana_ingest_8.8.0_001': index(['.kibana_ingest', '.kibana_ingest_9.7.0']),
  // v2 leftovers (7.11 to 8.7), and their ES upgrade assistant copies
  '.kibana_7.12.0_001-reindexed-for-9': index(['.kibana_7.12.0_001', '.kibana_7.12.0']),
  '.kibana_8.6.0_001': index(['.kibana_8.6.0']),
  '.kibana_task_manager_7.12.0_001-reindexed-for-9': index([
    '.kibana_task_manager_7.12.0_001',
    '.kibana_task_manager_7.12.0',
  ]),
  '.kibana_8.6.0_reindex_temp': index(['.kibana_8.6.0_reindex_temp_alias']),
  // v1 leftovers (6.5 to 7.10), and their ES upgrade assistant copies
  '.kibana_2': index(),
  '.kibana_3-reindexed-for-8': index(['.kibana_3']),
  '.kibana_task_manager_1': index(),
  '.kibana_pre6.5.0_001': index(),
  '.kibana_task_manager_pre7.4.0_001-reindexed-for-8': index(['.kibana_task_manager_pre7.4.0_001']),
  // indices that share the `.kibana_` prefix but are not saved object indices
  '.kibana_security_session_1': index(['.kibana_security_session']),
  '.kibana_locks-000001': index(['.kibana_locks']),
  '.kibana_foo_8.6.0_001': index(),
  '.kibana_1_backup': index(),
  '.kibana_analytics_2': index(),
});

const ALL_LEFTOVERS = [
  '.kibana_2',
  '.kibana_3-reindexed-for-8',
  '.kibana_7.12.0_001-reindexed-for-9',
  '.kibana_8.6.0_001',
  '.kibana_8.6.0_reindex_temp',
  '.kibana_pre6.5.0_001',
  '.kibana_task_manager_1',
  '.kibana_task_manager_7.12.0_001-reindexed-for-9',
  '.kibana_task_manager_pre7.4.0_001-reindexed-for-8',
];

describe('getOutdatedIndices', () => {
  it('returns every leftover shape and ignores live and non saved object indices', () => {
    expect(
      getOutdatedIndices({
        indices: upgradedClusterIndices(),
        indexPrefixes: PREFIXES,
        kibanaVersion: '9.7.0',
      })
    ).toEqual({ candidates: ALL_LEFTOVERS, kept: [], skippedPrefixes: [] });
  });

  it('never returns an index pointed to by a current alias, whatever its name', () => {
    const { candidates } = getOutdatedIndices({
      indices: {
        '.kibana_1': index(['.kibana', '.kibana_9.7.0']),
        '.kibana_task_manager_7.17.0_001-reindexed-for-9': index([
          '.kibana_task_manager',
          '.kibana_task_manager_9.7.0',
        ]),
        '.kibana_task_manager_1': index(),
      },
      indexPrefixes: PREFIXES,
      kibanaVersion: '9.7.0',
    });

    expect(candidates).toEqual(['.kibana_task_manager_1']);
  });

  it('skips a prefix whose current aliases do not point to one live index', () => {
    const { candidates, kept, skippedPrefixes } = getOutdatedIndices({
      indices: {
        // `.kibana` and `.kibana_9.7.0` point to different indices
        '.kibana_8.8.0_001': index(['.kibana']),
        '.kibana_9.7.0_001': index(['.kibana_9.7.0']),
        '.kibana_8.6.0_001': index(['.kibana_8.6.0']),
        // `.kibana_analytics_9.7.0` is missing
        '.kibana_analytics_8.8.0_001': index(['.kibana_analytics']),
        '.kibana_analytics_8.6.0_001': index(['.kibana_analytics_8.6.0']),
        '.kibana_task_manager_8.8.0_001': index([
          '.kibana_task_manager',
          '.kibana_task_manager_9.7.0',
        ]),
        '.kibana_task_manager_8.6.0_001': index(['.kibana_task_manager_8.6.0']),
      },
      indexPrefixes: PREFIXES,
      kibanaVersion: '9.7.0',
    });

    expect(candidates).toEqual(['.kibana_task_manager_8.6.0_001']);
    expect(skippedPrefixes.sort()).toEqual(['.kibana', '.kibana_analytics']);
    expect(kept.map(({ index: name }) => name).sort()).toEqual([
      '.kibana_8.6.0_001',
      '.kibana_analytics_8.6.0_001',
    ]);
  });

  it('keeps leftovers whose version is not older than the current one', () => {
    const { candidates, kept } = getOutdatedIndices({
      indices: {
        '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
        '.kibana_9.6.0_001': index(['.kibana_9.6.0', '.kibana_9.9.0']),
        '.kibana_9.8.0_001': index(['.kibana_9.8.0']),
        '.kibana_9.8.0_reindex_temp': index(),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(candidates).toEqual([]);
    expect(kept).toEqual([
      { index: '.kibana_9.6.0_001', reason: 'it has an alias newer than 9.7.0' },
      { index: '.kibana_9.8.0_001', reason: 'its version is not older than 9.7.0' },
      { index: '.kibana_9.8.0_reindex_temp', reason: 'its version is not older than 9.7.0' },
    ]);
  });

  it('keeps leftovers that carry aliases a user or another tool might rely on', () => {
    const { candidates, kept } = getOutdatedIndices({
      indices: {
        '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
        '.kibana_8.6.0_001': index(['.kibana_8.6.0', 'my-backup']),
        '.kibana_8.5.0_002': index(['.kibana_8.5.0', '.kibana_8.5.0_001']),
        // unversioned shapes may only carry the ES back-alias
        '.kibana_2': index(['.kibana_7.10.0']),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(candidates).toEqual([]);
    expect(kept).toEqual([
      { index: '.kibana_8.6.0_001', reason: 'it has aliases [my-backup]' },
      { index: '.kibana_8.5.0_002', reason: 'it has aliases [.kibana_8.5.0_001]' },
      { index: '.kibana_2', reason: 'it has aliases [.kibana_7.10.0]' },
    ]);
  });

  it('keeps indices carrying a version alias when their name is not a known shape', () => {
    const { candidates, kept } = getOutdatedIndices({
      indices: {
        '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
        '.kibana_8.6.0_backup': index(['.kibana_8.6.0']),
        '.kibana_1_backup': index(),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(candidates).toEqual([]);
    expect(kept).toEqual([{ index: '.kibana_8.6.0_backup', reason: 'unrecognized name' }]);
  });

  it('assigns each leftover to the longest matching prefix', () => {
    const indices = {
      '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
      '.kibana_task_manager_8.6.0_001': index(['.kibana_task_manager_8.6.0']),
    };

    expect(
      getOutdatedIndices({ indices, indexPrefixes: ['.kibana'], kibanaVersion: '9.7.0' }).candidates
    ).toEqual([]);
    expect(
      getOutdatedIndices({
        indices: {
          ...indices,
          '.kibana_task_manager_9.7.0_001': index([
            '.kibana_task_manager',
            '.kibana_task_manager_9.7.0',
          ]),
        },
        indexPrefixes: ['.kibana', '.kibana_task_manager'],
        kibanaVersion: '9.7.0',
      }).candidates
    ).toEqual(['.kibana_task_manager_8.6.0_001']);
  });
});

describe('cleanupOutdatedIndices', () => {
  const searchResponse = (lastUpdate: number | null) => ({
    took: 0,
    timed_out: false,
    _shards: { total: 1, successful: 1, failed: 0 },
    hits: { hits: [] },
    aggregations: { last_update: { value: lastUpdate } },
  });

  const setup = (
    indices:
      | ReturnType<typeof upgradedClusterIndices>
      | Record<string, ReturnType<typeof index>> = upgradedClusterIndices()
  ) => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    const logger = loggingSystemMock.createLogger();
    client.indices.get.mockResponse(indices);
    client.search.mockResponse(searchResponse(OLD));
    const run = (mode: true | 'warn', minAgeDays = 30) =>
      cleanupOutdatedIndices({
        client,
        logger,
        mode,
        indexPrefixes: PREFIXES,
        kibanaVersion: '9.7.0',
        minAgeDays,
        now: NOW,
      });
    return { client, logger, run };
  };

  it('fetches the aliases and settings of every prefix', async () => {
    const { client, run } = setup();
    await run('warn');

    expect(client.indices.get).toHaveBeenCalledWith({
      index: ['.kibana_*', '.kibana_task_manager_*', '.kibana_analytics_*', '.kibana_ingest_*'],
      features: ['aliases', 'settings'],
      expand_wildcards: 'all',
      ignore_unavailable: true,
      allow_no_indices: true,
    });
  });

  describe("in 'warn' mode", () => {
    it('logs one warning listing what would be deleted and what is kept, and deletes nothing', async () => {
      const { client, logger, run } = setup({
        ...upgradedClusterIndices(),
        '.kibana_8.5.0_001': index(['.kibana_8.5.0', 'my-backup']),
      });
      const result = await run('warn');

      expect(client.indices.delete).not.toHaveBeenCalled();
      expect(result.outdated).toEqual(ALL_LEFTOVERS);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn.mock.calls[0][0]).toEqual(
        `Found 9 outdated saved object indices left behind by previous upgrades. Would delete: [${ALL_LEFTOVERS.join(
          ', '
        )}]. Keeping: [.kibana_8.5.0_001 (it has aliases [my-backup])]. Set migrations.cleanupOutdatedIndices to true to delete them, or false to silence this warning.`
      );
    });

    it('only logs at debug level when there is nothing to delete', async () => {
      const { logger, run } = setup({
        '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
        '.kibana_8.5.0_001': index(['.kibana_8.5.0', 'my-backup']),
      });
      await run('warn');

      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(
        'No outdated saved object indices to delete. Keeping: [.kibana_8.5.0_001 (it has aliases [my-backup])].'
      );
    });
  });

  describe('when enabled', () => {
    it('deletes the outdated indices and logs a summary', async () => {
      const { client, logger, run } = setup();
      const result = await run(true);

      expect(client.indices.delete).toHaveBeenCalledTimes(1);
      expect(client.indices.delete).toHaveBeenCalledWith({
        index: ALL_LEFTOVERS,
        ignore_unavailable: true,
      });
      expect(result).toEqual({ outdated: ALL_LEFTOVERS, failed: [], kept: [] });
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining(
          'Cleaned up outdated saved object indices left behind by previous upgrades: 9 deleted, 0 failed, 0 kept.'
        )
      );
    });

    it('handles each chunk on its own when a delete fails', async () => {
      const indices: Record<string, ReturnType<typeof index>> = {
        '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
      };
      for (let patch = 10; patch < 55; patch++) {
        indices[`.kibana_7.${patch}.0_001`] = index([`.kibana_7.${patch}.0`]);
      }
      const { client, logger, run } = setup(indices);
      client.indices.delete
        .mockResolvedValueOnce({ acknowledged: true })
        .mockRejectedValueOnce(new Error('snapshot_in_progress_exception'))
        .mockResolvedValueOnce({ acknowledged: true });

      const result = await run(true);

      expect(client.indices.delete).toHaveBeenCalledTimes(3);
      expect(result.outdated).toHaveLength(25);
      expect(result.failed).toHaveLength(20);
      expect(result.failed[0].reason).toEqual('snapshot_in_progress_exception');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Failed to delete outdated saved object indices \[.*\]: snapshot_in_progress_exception$/
        )
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('25 deleted, 20 failed, 0 kept.')
      );
    });
  });

  describe('age thresholds', () => {
    const LEFTOVER = '.kibana_8.6.0_001';
    const withLeftover = (creationDate = OLD) => ({
      '.kibana_9.7.0_001': index(['.kibana', '.kibana_9.7.0']),
      [LEFTOVER]: index(['.kibana_8.6.0'], creationDate),
    });

    it('keeps an index created less than the minimum age ago', async () => {
      const { client, run } = setup(withLeftover(RECENT));
      const { outdated, kept } = await run(true);

      expect(outdated).toEqual([]);
      expect(kept).toEqual([{ index: LEFTOVER, reason: 'it was created less than 30 days ago' }]);
      expect(client.indices.delete).not.toHaveBeenCalled();
    });

    it('keeps an index updated less than the minimum age ago', async () => {
      const { client, run } = setup(withLeftover());
      client.search.mockResponse(searchResponse(RECENT));
      const { kept } = await run(true);

      expect(kept).toEqual([{ index: LEFTOVER, reason: 'it was updated less than 30 days ago' }]);
      expect(client.search).toHaveBeenCalledWith({
        index: LEFTOVER,
        size: 0,
        track_total_hits: false,
        aggs: { last_update: { max: { field: 'updated_at' } } },
      });
    });

    it('keeps an index without any updated_at', async () => {
      const { client, run } = setup(withLeftover());
      client.search.mockResponse(searchResponse(null));
      const { kept } = await run(true);

      expect(kept).toEqual([{ index: LEFTOVER, reason: 'cannot determine last update' }]);
    });

    it('keeps an index that cannot be searched, e.g. a closed one', async () => {
      const { client, run } = setup(withLeftover());
      client.search.mockRejectedValue(new Error('index_closed_exception'));
      const { kept } = await run(true);

      expect(kept).toEqual([
        { index: LEFTOVER, reason: 'cannot determine last update (index_closed_exception)' },
      ]);
    });

    it('uses the configured minimum age', async () => {
      const { client, run } = setup(withLeftover(RECENT));
      client.search.mockResponse(searchResponse(RECENT));
      const { outdated } = await run(true, 0);

      expect(outdated).toEqual([LEFTOVER]);
    });
  });

  it('logs a warning instead of throwing when Elasticsearch fails', async () => {
    const { client, logger, run } = setup();
    client.indices.get.mockRejectedValue(new Error('security_exception'));

    await expect(run(true)).resolves.toEqual({ outdated: [], failed: [], kept: [] });
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to clean up outdated saved object indices: security_exception'
    );
  });
});
