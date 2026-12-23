/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  type AttackDiscoveryFindResponse,
  type AttackDiscoveryApiAlert,
  type CreateAttackDiscoveryAlertsParams,
  type FindAttackDiscoveryAlertsParams,
  type GetAttackDiscoveryGenerationsResponse,
  type PostAttackDiscoveryGenerationsDismissResponse,
  type AttackDiscoveryAlertDocument,
  transformSearchResponseToAlerts,
} from '@kbn/elastic-assistant-common';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { IRuleDataClient } from '@kbn/rule-registry-plugin/server';

import type { AIAssistantDataClientParams } from '../../../ai_assistant_data_clients';
import { AIAssistantDataClient } from '../../../ai_assistant_data_clients';
import { findDocuments } from '../../../ai_assistant_data_clients/find';
import { combineFindAttackDiscoveryFilters } from './combine_find_attack_discovery_filters';
import { createAttackDiscoveryAlerts } from './create_attack_discovery_alerts';
import { getAttackDiscoveryGenerations } from './get_attack_discovery_generations';
import { getAttackDiscoveryGenerationByIdQuery } from './get_attack_discovery_generation_by_id_query';
import { getAttackDiscoveryGenerationsQuery } from './get_attack_discovery_generations_query';
import { getCombinedFilter } from './get_combined_filter';
import { getFindAttackDiscoveryAlertsAggregation } from './get_find_attack_discovery_alerts_aggregation';
import { getScheduledIndexPattern } from './get_scheduled_index_pattern';
import { getUpdateAttackDiscoveryAlertsQuery } from '../get_update_attack_discovery_alerts_query';
import { isServiceAccountGeneration } from './is_service_account_generation';

const FIRST_PAGE = 1; // CAUTION: sever-side API uses a 1-based page index convention (for consistency with similar existing APIs)
const DEFAULT_PER_PAGE = 10;

type AttackDiscoveryDataClientParams = AIAssistantDataClientParams & {
  adhocAttackDiscoveryDataClient: IRuleDataClient | undefined;
  /** `server.publicBaseUrl`, used to store absolute attack links (`kibana.alert.url`) */
  publicBaseUrl?: string;
  /** `server.basePath`, prefixed to the relative attack link (`kibana.alert.url`) when `publicBaseUrl` is not set */
  serverBasePath?: string;
};

export class AttackDiscoveryDataClient extends AIAssistantDataClient {
  private adhocAttackDiscoveryDataClient: IRuleDataClient | undefined;

  constructor(public readonly options: AttackDiscoveryDataClientParams) {
    super(options);

    this.adhocAttackDiscoveryDataClient = this.options.adhocAttackDiscoveryDataClient;
  }

  public getAdHocAlertsIndexPattern = () => {
    if (this.adhocAttackDiscoveryDataClient === undefined) {
      throw new Error('`adhocAttackDiscoveryDataClient` is required');
    }
    return this.adhocAttackDiscoveryDataClient.indexNameWithNamespace(this.spaceId);
  };

  public getScheduledAndAdHocIndexPattern = () => {
    return [
      getScheduledIndexPattern(this.spaceId), // scheduled
      this.getAdHocAlertsIndexPattern(), // ad-hoc
    ].join(',');
  };

  public createAttackDiscoveryAlerts = async ({
    authenticatedUser,
    createAttackDiscoveryAlertsParams,
  }: {
    authenticatedUser: AuthenticatedUser;
    createAttackDiscoveryAlertsParams: CreateAttackDiscoveryAlertsParams;
  }): Promise<AttackDiscoveryApiAlert[]> => {
    if (this.adhocAttackDiscoveryDataClient === undefined) {
      throw new Error('`adhocAttackDiscoveryDataClient` is required');
    }
    const esClient = await this.options.elasticsearchClientPromise;
    return createAttackDiscoveryAlerts({
      adhocAttackDiscoveryDataClient: this.adhocAttackDiscoveryDataClient,
      authenticatedUser,
      createAttackDiscoveryAlertsParams,
      esClient,
      logger: this.options.logger,
      publicBaseUrl: this.options.publicBaseUrl,
      serverBasePath: this.options.serverBasePath,
      spaceId: this.spaceId,
    });
  };

  public findAttackDiscoveryAlerts = async ({
    authenticatedUser,
    esClient,
    findAttackDiscoveryAlertsParams,
    logger,
  }: {
    authenticatedUser: AuthenticatedUser;
    esClient: ElasticsearchClient;
    findAttackDiscoveryAlertsParams: FindAttackDiscoveryAlertsParams;
    logger: Logger;
  }): Promise<AttackDiscoveryFindResponse> => {
    const {
      alertIds,
      connectorNames, // <-- as a filter input
      enableFieldRendering,
      end,
      executionUuid,
      includeUniqueAlertIds,
      ids,
      includeAllAuthors,
      search,
      shared,
      sortField = '@timestamp',
      sortOrder = 'desc',
      start,
      status,
      page = FIRST_PAGE,
      perPage = DEFAULT_PER_PAGE,
      withReplacements = false,
      scheduled,
    } = findAttackDiscoveryAlertsParams;
    const aggs = getFindAttackDiscoveryAlertsAggregation(includeUniqueAlertIds);

    let index;
    if (scheduled === undefined) {
      index = this.getScheduledAndAdHocIndexPattern();
    } else {
      index = scheduled
        ? getScheduledIndexPattern(this.spaceId)
        : this.getAdHocAlertsIndexPattern();
    }

    logger.debug(
      () =>
        `[FIND] Searching for attack discoveries in index: ${index}, user: ${authenticatedUser.username}`
    );

    const filter = combineFindAttackDiscoveryFilters({
      alertIds,
      connectorNames,
      end,
      executionUuid,
      ids,
      search,
      start,
      status,
    });

    logger.debug(() => `[FIND] Combined filters: ${JSON.stringify(filter, null, 2)}`);

    const combinedFilter = getCombinedFilter({
      authenticatedUser,
      filter,
      shared,
      includeAllAuthors,
    });

    logger.debug(() => `[FIND] Final filter with auth: ${JSON.stringify(combinedFilter, null, 2)}`);

    const result = await findDocuments<AttackDiscoveryAlertDocument>({
      aggs,
      esClient,
      filter: combinedFilter,
      index,
      logger,
      page,
      perPage,
      sortField,
      sortOrder: sortOrder as estypes.SortOrder,
    });

    logger.debug(
      () =>
        `[FIND] Elasticsearch returned ${result.data.hits.hits.length} hits out of ${result.data.hits.total} total`
    );

    const {
      connectorNames: alertConnectorNames,
      data,
      uniqueAlertIdsCount,
      uniqueAlertIds,
    } = transformSearchResponseToAlerts({
      logger,
      response: result.data,
      includeUniqueAlertIds,
      enableFieldRendering,
      withReplacements,
    });

    logger.debug(
      () =>
        `[FIND] After transformation: ${
          data.length
        } discoveries, connectorNames: [${alertConnectorNames.join(
          ', '
        )}], uniqueAlertIdsCount: ${uniqueAlertIdsCount}`
    );

    return {
      connector_names: alertConnectorNames,
      data,
      page: result.page,
      per_page: result.perPage,
      total: result.total,
      unique_alert_ids_count: uniqueAlertIdsCount,
      ...(includeUniqueAlertIds ? { unique_alert_ids: uniqueAlertIds } : {}),
    };
  };

  public async refreshEventLogIndex(eventLogIndex: string): Promise<void> {
    const esClient = await this.options.elasticsearchClientPromise;

    await esClient.indices.refresh({
      allow_no_indices: true,
      ignore_unavailable: true,
      index: eventLogIndex,
    });
  }

  public getAttackDiscoveryGenerations = async ({
    authenticatedUser,
    eventLogIndex,
    getAttackDiscoveryGenerationsParams,
    logger,
    spaceId,
  }: {
    authenticatedUser: AuthenticatedUser;
    eventLogIndex: string;
    getAttackDiscoveryGenerationsParams: {
      end?: string;
      scheduled?: boolean;
      size: number;
      start?: string;
    };
    logger: Logger;
    spaceId: string;
  }): Promise<GetAttackDiscoveryGenerationsResponse> => {
    const esClient = await this.options.elasticsearchClientPromise;

    const { end, scheduled, size, start } = getAttackDiscoveryGenerationsParams;
    const generationsQuery = getAttackDiscoveryGenerationsQuery({
      authenticatedUser,
      end,
      eventLogIndex,
      scheduled,
      size,
      spaceId,
      start,
    });

    return getAttackDiscoveryGenerations({
      authenticatedUser,
      esClient,
      eventLogIndex,
      generationsQuery,
      getAttackDiscoveryGenerationsParams,
      logger,
      spaceId,
    });
  };

  public bulkUpdateAttackDiscoveryAlerts = async ({
    authenticatedUser,
    enableFieldRendering,
    esClient,
    ids,
    kibanaAlertWorkflowStatus,
    logger,
    visibility,
    withReplacements,
  }: {
    authenticatedUser: AuthenticatedUser;
    esClient: ElasticsearchClient;
    enableFieldRendering: boolean;
    ids: string[];
    kibanaAlertWorkflowStatus?: 'acknowledged' | 'closed' | 'open';
    logger: Logger;
    visibility?: 'not_shared' | 'shared';
    withReplacements: boolean;
  }): Promise<AttackDiscoveryApiAlert[]> => {
    const PER_PAGE = 1000;

    const indexPattern = this.getScheduledAndAdHocIndexPattern();

    if (ids.length === 0) {
      logger.debug(
        () =>
          `No Attack discovery alerts to update for index ${indexPattern} in bulkUpdateAttackDiscoveryAlerts`
      );

      return [];
    }

    try {
      logger.debug(
        () =>
          `Updating Attack discovery alerts in index ${indexPattern} with alert ids: ${ids.join(
            ', '
          )}`
      );

      const updateByQuery = getUpdateAttackDiscoveryAlertsQuery({
        authenticatedUser,
        ids,
        indexPattern,
        kibanaAlertWorkflowStatus,
        visibility,
      });

      const updateResponse = await esClient.updateByQuery(updateByQuery);

      await esClient.indices.refresh({
        allow_no_indices: true,
        ignore_unavailable: true,
        index: indexPattern,
      });

      if (updateResponse.failures != null && updateResponse.failures.length > 0) {
        const errorDetails = updateResponse.failures.flatMap((failure) => {
          const error = failure?.cause;

          if (error == null) {
            return [];
          }

          const id = failure.id != null ? ` id: ${failure.id}` : '';
          const details = `\nError updating attack discovery alert${id} ${error}`;
          return [details];
        });

        const allErrorDetails = errorDetails.join(', ');
        throw new Error(`Failed to update attack discovery alerts ${allErrorDetails}`);
      }

      const alertsResult = await this.findAttackDiscoveryAlerts({
        authenticatedUser,
        esClient,
        findAttackDiscoveryAlertsParams: {
          enableFieldRendering,
          ids,
          page: FIRST_PAGE,
          perPage: PER_PAGE,
          sortField: '@timestamp',
          withReplacements,
        },
        logger,
      });

      return alertsResult.data;
    } catch (err) {
      logger.error(`Error updating Attack discovery alerts: ${err} for ids: ${ids.join(', ')}`);
      throw err;
    }
  };

  public getAttackDiscoveryGenerationById = async ({
    authenticatedUser,
    eventLogIndex,
    executionUuid,
    ignoreDismissed = false,
    logger,
    spaceId,
  }: {
    authenticatedUser: AuthenticatedUser;
    eventLogIndex: string;
    executionUuid: string;
    /**
     * When `true`, a dismissed generation resolves to its underlying terminal
     * status instead of `dismissed`. Callers displaying a single generation's
     * actual outcome (e.g. the workflow execution details flyout) pass `true`;
     * the dismiss route relies on the default (`false`) to observe dismissal.
     */
    ignoreDismissed?: boolean;
    logger: Logger;
    spaceId: string;
  }): Promise<PostAttackDiscoveryGenerationsDismissResponse> => {
    const esClient = await this.options.elasticsearchClientPromise;

    const generationByIdQuery = getAttackDiscoveryGenerationByIdQuery({
      authenticatedUser,
      eventLogIndex,
      executionUuid,
      spaceId,
    });

    const result = await getAttackDiscoveryGenerations({
      authenticatedUser,
      esClient,
      eventLogIndex,
      generationsQuery: generationByIdQuery,
      getAttackDiscoveryGenerationsParams: { size: 1 },
      ignoreDismissed,
      logger,
      spaceId,
    });

    if (result?.generations[0] == null) {
      throw Object.assign(new Error(`Generation with execution_uuid ${executionUuid} not found`), {
        statusCode: 404,
      });
    }

    return result?.generations[0];
  };

  /**
   * Returns true when a generation in the space was written by a service account (e.g. an
   * AlertZero Worker), so its Attack discoveries belong to no single user
   */
  public isServiceAccountGeneration = async ({
    eventLogIndex,
    executionUuid,
    spaceId,
  }: {
    eventLogIndex: string;
    executionUuid: string;
    spaceId: string;
  }): Promise<boolean> => {
    const esClient = await this.options.elasticsearchClientPromise;

    return isServiceAccountGeneration({ esClient, eventLogIndex, executionUuid, spaceId });
  };
}
