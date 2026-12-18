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
import type { WorkflowMigrationWorkflow } from '../../../../../common/siem_migrations/model/workflow_migration.gen';
import { SiemMigrationsDataItemClient } from '../../common/data/siem_migrations_data_item_client';
import type { SiemMigrationFilters } from '../../../../../common/siem_migrations/types';
import type { SiemMigrationSort } from '../../common/data/types';
import { MAX_ES_SEARCH_SIZE } from '../../common/data/constants';
import { dsl } from './dsl_queries';
import { getSortingOptions } from './sort';

export interface SpaceWorkflowStoryRef {
  readonly documentId: string;
  readonly originalWorkflowId: string;
  readonly title: string;
  readonly data: string;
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

  /** Returns stories already stored in this space so ingest can reuse their stable ids. */
  public async getSpaceStories(): Promise<SpaceWorkflowStoryRef[]> {
    const index = await this.getIndexName();
    const result = await this.esClient
      .search<Pick<WorkflowMigrationWorkflow, 'original_workflow'>>({
        index,
        size: MAX_ES_SEARCH_SIZE,
        query: { match_all: {} },
        sort: [{ '@timestamp': 'asc' }],
        _source: ['original_workflow.id', 'original_workflow.title', 'original_workflow.data'],
      })
      .catch((error) => {
        this.logger.error(`Error searching workflow migrations in space: ${error.message}`);
        throw error;
      });

    return this.processResponseHits(result).flatMap((item) => {
      const { original_workflow: originalWorkflow } = item;
      if (
        originalWorkflow == null ||
        originalWorkflow.id.length === 0 ||
        originalWorkflow.title.length === 0 ||
        typeof originalWorkflow.data !== 'string'
      ) {
        return [];
      }
      return [
        {
          documentId: item.id,
          originalWorkflowId: originalWorkflow.id,
          title: originalWorkflow.title,
          data: originalWorkflow.data,
        },
      ];
    });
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
