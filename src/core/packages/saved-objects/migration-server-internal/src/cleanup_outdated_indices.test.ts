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

const PREFIXES = ['.kibana', '.kibana_task_manager', '.kibana_analytics'];

const aliases = (...names: string[]) => ({
  aliases: Object.fromEntries(names.map((name) => [name, {}])),
});

/** A cluster created on 7.12 and upgraded 7.12 -> 7.17 -> 8.6 -> 8.8 -> 8.18 -> 9.x */
const upgradedClusterIndices = () => ({
  // live indices: names carry the version that created them, aliases tell they are current
  '.kibana_8.8.0_001': aliases('.kibana', '.kibana_8.8.0', '.kibana_8.18.0', '.kibana_9.7.0'),
  '.kibana_task_manager_7.17.0_001-reindexed-for-9': aliases(
    '.kibana_task_manager',
    '.kibana_task_manager_7.17.0_001',
    '.kibana_task_manager_7.17.0',
    '.kibana_task_manager_9.7.0'
  ),
  '.kibana_analytics_8.8.0_001': aliases('.kibana_analytics', '.kibana_analytics_9.7.0'),
  // leftovers from past upgrades: they kept their old version alias
  '.kibana_7.12.0_001-reindexed-for-9': aliases('.kibana_7.12.0_001', '.kibana_7.12.0'),
  '.kibana_7.17.0_001-reindexed-for-9': aliases('.kibana_7.17.0_001', '.kibana_7.17.0'),
  '.kibana_8.6.0_001': aliases('.kibana_8.6.0'),
  '.kibana_task_manager_7.12.0_001-reindexed-for-9': aliases(
    '.kibana_task_manager_7.12.0_001',
    '.kibana_task_manager_7.12.0'
  ),
  // pre-7.11 leftovers never got a version alias, so they are out of scope
  '.kibana_1-reindexed-for-8': aliases('.kibana_1'),
  '.kibana_pre6.5.0_001': aliases(),
  // indices that share the `.kibana_` prefix but are not saved object indices
  '.kibana_security_session_1': aliases('.kibana_security_session'),
  '.kibana_ingest_8.8.0_001': aliases('.kibana_ingest'),
  '.kibana_something_else': aliases(),
});

describe('getOutdatedIndices', () => {
  it('returns the indices that carry an old version alias and keeps the live ones', () => {
    const { outdated, skipped } = getOutdatedIndices({
      indices: upgradedClusterIndices(),
      indexPrefixes: PREFIXES,
      kibanaVersion: '9.7.0',
    });

    expect(outdated).toEqual([
      '.kibana_7.12.0_001-reindexed-for-9',
      '.kibana_7.17.0_001-reindexed-for-9',
      '.kibana_8.6.0_001',
      '.kibana_task_manager_7.12.0_001-reindexed-for-9',
    ]);
    expect(skipped).toEqual([]);
  });

  it('never returns an index pointed to by a current alias', () => {
    const { outdated } = getOutdatedIndices({
      indices: {
        '.kibana_7.17.0_001': aliases('.kibana', '.kibana_7.17.0'),
        '.kibana_8.6.0_001': aliases('.kibana_8.6.0', '.kibana_9.7.0'),
        '.kibana_8.5.0_001': aliases('.kibana_8.5.0'),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(outdated).toEqual(['.kibana_8.5.0_001']);
  });

  it('ignores indices without a version alias, whatever their name', () => {
    const { outdated } = getOutdatedIndices({
      indices: {
        '.kibana_8.8.0_001': aliases('.kibana'),
        '.kibana_8.5.0_001': aliases(),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(outdated).toEqual([]);
  });

  it('only matches version aliases of the exact prefix', () => {
    const { outdated } = getOutdatedIndices({
      indices: {
        '.kibana_8.8.0_001': aliases('.kibana'),
        '.kibana_task_manager_8.6.0_001': aliases('.kibana_task_manager_8.6.0'),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(outdated).toEqual([]);
  });

  it('does not touch a prefix whose current alias cannot be found', () => {
    const { outdated } = getOutdatedIndices({
      indices: {
        '.kibana_8.6.0_001': aliases('.kibana_8.6.0'),
        '.kibana_task_manager_8.8.0_001': aliases('.kibana_task_manager'),
        '.kibana_task_manager_8.6.0_001': aliases('.kibana_task_manager_8.6.0'),
      },
      indexPrefixes: ['.kibana', '.kibana_task_manager'],
      kibanaVersion: '9.7.0',
    });

    expect(outdated).toEqual(['.kibana_task_manager_8.6.0_001']);
  });

  it('keeps indices whose version alias is not older than the current version', () => {
    const { outdated, skipped } = getOutdatedIndices({
      indices: {
        '.kibana_8.8.0_001': aliases('.kibana'),
        '.kibana_9.7.0_001': aliases('.kibana_9.6.0', '.kibana_9.7.1'),
        '.kibana_9.8.0_001': aliases('.kibana_9.8.0'),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0-SNAPSHOT',
    });

    expect(outdated).toEqual([]);
    expect(skipped.map(({ index }) => index)).toEqual(['.kibana_9.7.0_001', '.kibana_9.8.0_001']);
  });

  it('keeps indices that carry aliases a user or another tool might rely on', () => {
    const { outdated, skipped } = getOutdatedIndices({
      indices: {
        '.kibana_8.8.0_001': aliases('.kibana'),
        '.kibana_8.6.0_001': aliases('.kibana_8.6.0', 'my-backup'),
        '.kibana_8.5.0_002': aliases('.kibana_8.5.0', '.kibana_8.5.0_001'),
      },
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(outdated).toEqual([]);
    expect(skipped).toEqual([
      { index: '.kibana_8.6.0_001', reason: 'it has aliases [my-backup]' },
      { index: '.kibana_8.5.0_002', reason: 'it has aliases [.kibana_8.5.0_001]' },
    ]);
  });
});

describe('cleanupOutdatedIndices', () => {
  const setup = () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    const logger = loggingSystemMock.createLogger();
    return { client, logger };
  };

  it('fetches the indices of every prefix and deletes the outdated ones', async () => {
    const { client, logger } = setup();
    client.indices.get.mockResponse(upgradedClusterIndices());

    const deleted = await cleanupOutdatedIndices({
      client,
      logger,
      indexPrefixes: PREFIXES,
      kibanaVersion: '9.7.0',
    });

    expect(client.indices.get).toHaveBeenCalledWith({
      index: ['.kibana_*', '.kibana_task_manager_*', '.kibana_analytics_*'],
      features: ['aliases'],
      expand_wildcards: 'all',
      ignore_unavailable: true,
      allow_no_indices: true,
    });
    expect(client.indices.delete).toHaveBeenCalledTimes(1);
    expect(client.indices.delete).toHaveBeenCalledWith({
      index: deleted,
      ignore_unavailable: true,
    });
    expect(deleted).toHaveLength(4);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Deleted 4 outdated saved objects indices')
    );
  });

  it('deletes in chunks', async () => {
    const { client, logger } = setup();
    const indices: Record<string, ReturnType<typeof aliases>> = {
      '.kibana_8.8.0_001': aliases('.kibana'),
    };
    for (let patch = 0; patch < 45; patch++) {
      indices[`.kibana_7.${patch}.0_001`] = aliases(`.kibana_7.${patch}.0`);
    }
    client.indices.get.mockResponse(indices);

    const deleted = await cleanupOutdatedIndices({
      client,
      logger,
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(deleted).toHaveLength(45);
    expect(client.indices.delete).toHaveBeenCalledTimes(3);
  });

  it('does not call delete when there is nothing to clean up', async () => {
    const { client, logger } = setup();
    client.indices.get.mockResponse({ '.kibana_9.0.0_001': aliases('.kibana') });

    const deleted = await cleanupOutdatedIndices({
      client,
      logger,
      indexPrefixes: ['.kibana'],
      kibanaVersion: '9.7.0',
    });

    expect(deleted).toEqual([]);
    expect(client.indices.delete).not.toHaveBeenCalled();
  });

  it('logs a warning instead of throwing when Elasticsearch fails', async () => {
    const { client, logger } = setup();
    client.indices.get.mockRejectedValue(new Error('security_exception'));

    await expect(
      cleanupOutdatedIndices({
        client,
        logger,
        indexPrefixes: ['.kibana'],
        kibanaVersion: '9.7.0',
      })
    ).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to clean up outdated saved objects indices: security_exception'
    );
  });
});
