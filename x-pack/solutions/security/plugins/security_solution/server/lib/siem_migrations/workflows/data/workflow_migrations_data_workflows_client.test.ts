/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { AuthenticatedUser } from '@kbn/security-plugin-types-common';
import {
  SiemMigrationStatus,
  MigrationTranslationResult,
} from '../../../../../common/siem_migrations/constants';
import type { SiemMigrationsClientDependencies } from '../../common/types';
import { dsl } from './dsl_queries';
import { WorkflowMigrationsDataWorkflowsClient } from './workflow_migrations_data_workflows_client';

describe('WorkflowMigrationsDataWorkflowsClient', () => {
  const esClient =
    elasticsearchServiceMock.createCustomClusterClient() as unknown as IScopedClusterClient;
  const logger = loggingSystemMock.createLogger();
  const client = new WorkflowMigrationsDataWorkflowsClient(
    jest.fn().mockResolvedValue('.kibana-siem-workflow-migrations-workflows'),
    { username: 'testUser', profile_uid: 'testProfileUid' } as unknown as AuthenticatedUser,
    esClient,
    logger,
    {} as unknown as SiemMigrationsClientDependencies
  );

  describe('getTranslationStats', () => {
    it('returns translation outcome counts', async () => {
      esClient.asInternalUser.search = jest.fn().mockResolvedValue({
        hits: { total: { value: 4 } },
        aggregations: {
          success: {
            doc_count: 3,
            result: {
              buckets: [
                { key: MigrationTranslationResult.FULL, doc_count: 2 },
                { key: MigrationTranslationResult.PARTIAL, doc_count: 1 },
              ],
            },
            installable: { doc_count: 1 },
          },
          failed: { doc_count: 1 },
        },
      });

      const result = await client.getTranslationStats('migration-1');

      expect(esClient.asInternalUser.search).toHaveBeenCalledWith({
        index: '.kibana-siem-workflow-migrations-workflows',
        query: {
          bool: {
            filter: [{ term: { migration_id: 'migration-1' } }],
          },
        },
        aggregations: {
          success: {
            filter: { term: { status: SiemMigrationStatus.COMPLETED } },
            aggs: {
              result: { terms: { field: 'translation_result' } },
              installable: { filter: dsl.isInstallable() },
            },
          },
          failed: { filter: { term: { status: SiemMigrationStatus.FAILED } } },
        },
        _source: false,
        track_total_hits: true,
      });
      expect(result).toEqual({
        id: 'migration-1',
        items: {
          total: 4,
          success: {
            total: 3,
            result: {
              [MigrationTranslationResult.FULL]: 2,
              [MigrationTranslationResult.PARTIAL]: 1,
              [MigrationTranslationResult.UNTRANSLATABLE]: 0,
            },
            installable: 1,
          },
          failed: 1,
        },
      });
    });

    it('logs and rethrows when the search fails', async () => {
      esClient.asInternalUser.search = jest.fn().mockRejectedValue(new Error('Search failed'));

      await expect(client.getTranslationStats('migration-1')).rejects.toThrow('Search failed');
      expect(logger.error).toHaveBeenCalledWith(
        'Error getting workflow migrations stats: Search failed'
      );
    });
  });

  describe('getSpaceStories', () => {
    const openPit = () => {
      esClient.asInternalUser.openPointInTime = jest.fn().mockResolvedValue({ id: 'pit-1' });
    };

    it('does not search when the upload has no guids or candidate ids', async () => {
      esClient.asInternalUser.search = jest.fn();

      await expect(client.getSpaceStories({ guids: [], ids: [] })).resolves.toEqual([]);
      expect(esClient.asInternalUser.search).not.toHaveBeenCalled();
    });

    it('returns matching stories without the export body and reads the next page', async () => {
      openPit();
      esClient.asInternalUser.search = jest
        .fn()
        .mockResolvedValueOnce({
          pit_id: 'pit-1',
          hits: {
            hits: [
              {
                _id: 'doc-1',
                sort: [1],
                _source: {
                  migration_id: 'mig-1',
                  original_workflow: { id: 'tines-default-triage', guid: 'guid-a' },
                },
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          pit_id: 'pit-1',
          hits: {
            hits: [
              {
                _id: 'doc-2',
                sort: [2],
                _source: {
                  migration_id: 'mig-2',
                  original_workflow: { id: 'tines-default-other' },
                },
              },
            ],
          },
        })
        .mockResolvedValueOnce({ pit_id: 'pit-1', hits: { hits: [] } });

      await expect(
        client.getSpaceStories({ guids: ['guid-a'], ids: ['tines-default-triage'] })
      ).resolves.toEqual([
        {
          documentId: 'doc-1',
          originalWorkflowId: 'tines-default-triage',
          guid: 'guid-a',
          migrationId: 'mig-1',
        },
        {
          documentId: 'doc-2',
          originalWorkflowId: 'tines-default-other',
          migrationId: 'mig-2',
        },
      ]);

      expect(esClient.asInternalUser.search).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          query: {
            bool: {
              should: [
                { terms: { 'original_workflow.guid': ['guid-a'] } },
                { terms: { 'original_workflow.id': ['tines-default-triage'] } },
              ],
              minimum_should_match: 1,
            },
          },
          _source: ['original_workflow.id', 'original_workflow.guid', 'migration_id'],
          pit: { id: 'pit-1', keep_alive: '30s' },
        })
      );
      expect(esClient.asInternalUser.search).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ search_after: [1] })
      );
    });
  });

  describe('replaceOriginalWorkflow', () => {
    it('replaces original_workflow with a script instead of merging a partial document', async () => {
      esClient.asInternalUser.bulk = jest.fn().mockResolvedValue({ errors: false, items: [{}] });

      await client.replaceOriginalWorkflow([
        {
          id: 'doc-1',
          original_workflow: {
            id: 'tines-default-triage',
            vendor: 'tines',
            title: 'Triage',
            data: '{}',
            format: 'json',
          },
        },
      ]);

      expect(esClient.asInternalUser.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          operations: [
            {
              update: {
                _index: '.kibana-siem-workflow-migrations-workflows',
                _id: 'doc-1',
                retry_on_conflict: 3,
              },
            },
            {
              script: expect.objectContaining({
                source: expect.stringContaining(
                  'ctx._source.original_workflow = params.original_workflow'
                ),
                params: expect.objectContaining({
                  original_workflow: expect.objectContaining({ title: 'Triage' }),
                }),
              }),
            },
          ],
        })
      );
    });
  });

  describe('createWithStableIds', () => {
    it('creates the document under the stable id and returns version conflicts', async () => {
      esClient.asInternalUser.bulk = jest.fn().mockResolvedValue({
        errors: true,
        items: [
          { create: { status: 201 } },
          {
            create: {
              status: 409,
              error: { type: 'version_conflict_engine_exception', reason: 'exists' },
            },
          },
        ],
      });

      await expect(
        client.createWithStableIds([
          {
            migration_id: 'mig-1',
            original_workflow: {
              id: 'tines-default-one',
              vendor: 'tines',
              title: 'One',
              data: '{}',
              format: 'json',
            },
          },
          {
            migration_id: 'mig-1',
            original_workflow: {
              id: 'tines-default-two',
              vendor: 'tines',
              title: 'Two',
              data: '{}',
              format: 'json',
            },
          },
        ])
      ).resolves.toEqual({ conflicts: ['tines-default-two'] });

      expect(esClient.asInternalUser.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          operations: expect.arrayContaining([
            {
              create: {
                _index: '.kibana-siem-workflow-migrations-workflows',
                _id: 'tines-default-one',
              },
            },
            {
              create: {
                _index: '.kibana-siem-workflow-migrations-workflows',
                _id: 'tines-default-two',
              },
            },
          ]),
        })
      );
    });
  });
});
