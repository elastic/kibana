/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type {
  AggregationsFilterAggregate,
  AggregationsStringTermsAggregate,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import { SiemMigrationStatus } from '../../../../../common/siem_migrations/constants';
import type {
  MigrationTranslationStats,
  SiemMigrationVendor,
} from '../../../../../common/siem_migrations/model/common.gen';
import type {
  OriginalWorkflow,
  WorkflowMigrationWorkflow,
} from '../../../../../common/siem_migrations/model/workflow_migration.gen';
import {
  SiemMigrationsDataItemClient,
  type CreateMigrationItemInput,
} from '../../common/data/siem_migrations_data_item_client';
import type { SiemMigrationFilters } from '../../../../../common/siem_migrations/types';
import type { SiemMigrationSort } from '../../common/data/types';
import { dsl } from './dsl_queries';
import { getSortingOptions } from './sort';

const BULK_MAX_SIZE = 500;
const SPACE_STORY_PAGE_SIZE = 500;

const REPLACE_ORIGINAL_WORKFLOW_SCRIPT =
  'ctx._source.original_workflow = params.original_workflow; ctx._source.updated_by = params.updated_by; ctx._source.updated_at = params.updated_at;';

export interface SpaceStoryLookup {
  readonly guids: readonly string[];
  readonly ids: readonly string[];
}

export interface SpaceWorkflowStoryRef {
  readonly documentId: string;
  readonly originalWorkflowId: string;
  readonly guid?: string;
  readonly migrationId: string;
}

export interface OriginalWorkflowReplacement {
  readonly id: string;
  readonly original_workflow: OriginalWorkflow;
}

interface SpaceStorySource {
  migration_id?: string;
  original_workflow?: { id?: string; guid?: string };
}

export class WorkflowMigrationsDataWorkflowsClient extends SiemMigrationsDataItemClient<WorkflowMigrationWorkflow> {
  protected type = 'workflow' as const;

  protected getSortOptions(sort: SiemMigrationSort = {}): estypes.Sort {
    return getSortingOptions(sort);
  }

  /** Aggregates translation outcomes for one workflow migration. */
  public async getTranslationStats(migrationId: string): Promise<MigrationTranslationStats> {
    const index = await this.getIndexName();
    const query = this.getFilterQuery(migrationId);
    const aggregations = {
      success: {
        filter: { term: { status: SiemMigrationStatus.COMPLETED } },
        aggs: {
          result: { terms: { field: 'translation_result' } },
          installable: { filter: dsl.isInstallable() },
        },
      },
      failed: { filter: { term: { status: SiemMigrationStatus.FAILED } } },
    };
    const result = await this.esClient
      .search({ index, query, aggregations, _source: false, track_total_hits: true })
      .catch((error) => {
        this.logger.error(`Error getting workflow migrations stats: ${error.message}`);
        throw error;
      });

    const aggs = result.aggregations ?? {};
    const successAgg = aggs.success as AggregationsFilterAggregate;
    const translationResultsAgg = successAgg?.result as AggregationsStringTermsAggregate;
    return {
      id: migrationId,
      items: {
        total: this.getTotalHits(result),
        success: {
          total: successAgg?.doc_count ?? 0,
          result: this.translationResultAggCount(translationResultsAgg),
          installable: (successAgg?.installable as AggregationsFilterAggregate)?.doc_count ?? 0,
        },
        failed: (aggs.failed as AggregationsFilterAggregate)?.doc_count ?? 0,
      },
    };
  }

  /** Returns stories in this space whose guid or stable id is in the lookup. */
  public async getSpaceStories(lookup: SpaceStoryLookup): Promise<SpaceWorkflowStoryRef[]> {
    const should: QueryDslQueryContainer[] = [];
    if (lookup.guids.length > 0) {
      should.push({ terms: { 'original_workflow.guid': [...lookup.guids] } });
    }
    if (lookup.ids.length > 0) {
      should.push({ terms: { 'original_workflow.id': [...lookup.ids] } });
    }
    if (should.length === 0) {
      return [];
    }

    try {
      const batches = this.getSearchBatches<SpaceStorySource>({
        query: { bool: { should, minimum_should_match: 1 } },
        sort: '_doc',
        size: SPACE_STORY_PAGE_SIZE,
        _source: ['original_workflow.id', 'original_workflow.guid', 'migration_id'],
      });
      const hits = await batches.all();
      return hits.flatMap((item) => {
        const originalWorkflow = item.original_workflow;
        if (
          originalWorkflow?.id == null ||
          originalWorkflow.id.length === 0 ||
          item.migration_id == null ||
          item.migration_id.length === 0
        ) {
          return [];
        }
        const guid =
          typeof originalWorkflow.guid === 'string' && originalWorkflow.guid.length > 0
            ? originalWorkflow.guid
            : undefined;
        return [
          {
            documentId: item.id,
            originalWorkflowId: originalWorkflow.id,
            migrationId: item.migration_id,
            ...(guid != null ? { guid } : {}),
          },
        ];
      });
    } catch (error) {
      this.logger.error(`Error searching workflow migrations in space: ${error.message}`);
      throw error;
    }
  }

  /** Replaces `original_workflow` without merging leftover fields from the previous export. */
  public async replaceOriginalWorkflow(
    items: readonly OriginalWorkflowReplacement[]
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }
    const index = await this.getIndexName();
    const profileId = await this.getProfileUid();
    const updatedAt = new Date().toISOString();

    for (let i = 0; i < items.length; i += BULK_MAX_SIZE) {
      const slice = items.slice(i, i + BULK_MAX_SIZE);
      const response = await this.esClient
        .bulk({
          refresh: 'wait_for',
          operations: slice.flatMap((item) => [
            { update: { _index: index, _id: item.id, retry_on_conflict: 3 } },
            {
              script: {
                lang: 'painless',
                source: REPLACE_ORIGINAL_WORKFLOW_SCRIPT,
                params: {
                  original_workflow: item.original_workflow,
                  updated_by: profileId,
                  updated_at: updatedAt,
                },
              },
            },
          ]),
        })
        .catch((error) => {
          this.logger.error(`Error replacing original workflow: ${error.message}`);
          throw error;
        });
      this.assertBulkSucceeded(response.items, 'updating');
    }
  }

  /**
   * Creates workflow items whose document id is the stable workflow id.
   * A version conflict means another upload already stored that id.
   */
  public async createWithStableIds(
    items: ReadonlyArray<CreateMigrationItemInput<WorkflowMigrationWorkflow>>
  ): Promise<{ conflicts: string[] }> {
    if (items.length === 0) {
      return { conflicts: [] };
    }
    const index = await this.getIndexName();
    const profileId = await this.getProfileUid();
    const createdAt = new Date().toISOString();
    const conflicts: string[] = [];

    for (let i = 0; i < items.length; i += BULK_MAX_SIZE) {
      const slice = items.slice(i, i + BULK_MAX_SIZE);
      const response = await this.esClient
        .bulk({
          refresh: 'wait_for',
          operations: slice.flatMap((item) => [
            { create: { _index: index, _id: item.original_workflow.id } },
            {
              ...item,
              '@timestamp': createdAt,
              status: SiemMigrationStatus.PENDING,
              created_by: profileId,
              updated_by: profileId,
              updated_at: createdAt,
            },
          ]),
        })
        .catch((error) => {
          this.logger.error(`Error creating migration workflow: ${error.message}`);
          throw error;
        });
      response.items?.forEach((item, itemIndex) => {
        const operation = item.create;
        if (operation?.error == null) {
          return;
        }
        if (operation.status === 409) {
          const stableId = slice[itemIndex]?.original_workflow.id;
          if (stableId != null) {
            conflicts.push(stableId);
          }
          return;
        }
        throw new Error(
          operation.error.reason ?? operation.error.type ?? 'Error creating workflow'
        );
      });
    }

    return { conflicts };
  }

  private assertBulkSucceeded(
    items: estypes.BulkResponse['items'] | undefined,
    action: string
  ): void {
    for (const item of items ?? []) {
      const operation = item.update;
      if (operation?.error != null) {
        throw new Error(
          operation.error.reason ?? operation.error.type ?? `Error ${action} workflow`
        );
      }
    }
  }

  /** Returns `tines` when the migration has at least one stored story. */
  public async getVendor(migrationId: string): Promise<SiemMigrationVendor | undefined> {
    const { data: workflows } = await this.get(migrationId, { size: 1 });
    return workflows.length > 0 ? workflows[0].original_workflow.vendor : undefined;
  }

  protected getFilterQuery(
    migrationId: string,
    filters: SiemMigrationFilters = {}
  ): { bool: { filter: QueryDslQueryContainer[] } } {
    const { filter } = super.getFilterQuery(migrationId, filters).bool;

    if (filters.searchTerm?.length) {
      filter.push(dsl.matchTitle(filters.searchTerm));
    }

    if (filters.installed != null) {
      filter.push(filters.installed ? dsl.isInstalled() : dsl.isNotInstalled());
    }
    if (filters.installable != null) {
      filter.push(filters.installable ? dsl.isInstallable() : dsl.isNotInstallable());
    }

    return { bool: { filter } };
  }
}
