/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { addTransactionLabels } from '@kbn/apm-utils';
import type { RulesClientApi } from '@kbn/alerting-plugin/server/types';
import type { IScopedClusterClient, Logger } from '@kbn/core/server';
import {
  SLI_DESTINATION_INDEX_PATTERN,
  SUMMARY_DESTINATION_INDEX_PATTERN,
  getSLOSummaryTransformId,
  getSLOTransformId,
  getCustomSLOWildcardPipelineId,
  getWildcardPipelineId,
} from '../../common/constants';
import type { SloTelemetryReporter } from '../lib/telemetry';
import { SLO_DELETED_EBT_EVENT_TYPE, toSloDefinitionEbtData } from '../lib/telemetry';
import { retryTransientEsErrors } from '../utils/retry';
import type { SLODefinitionRepository } from './slo_definition_repository';
import type { ITransformManager } from './transform_manager';
import { getSloApmLabels } from './utils';
import type { EsqlRollupStateRepository } from './esql_rollup/esql_rollup_state_repository';
import type { EsqlRollupApiKeyService } from './esql_rollup/esql_rollup_api_key';
import { isEsqlSLO } from './esql_rollup/is_esql_slo';

interface Options {
  skipDataDeletion: boolean;
  skipRuleDeletion: boolean;
  bulk?: boolean;
}

export class DeleteSLO {
  constructor(
    private repository: SLODefinitionRepository,
    private transformManager: ITransformManager,
    private summaryTransformManager: ITransformManager,
    private scopedClusterClient: IScopedClusterClient,
    private rulesClient: RulesClientApi,
    private logger: Logger,
    private telemetry: SloTelemetryReporter,
    private esqlRollupStateRepository: EsqlRollupStateRepository,
    private esqlRollupApiKeyService: EsqlRollupApiKeyService,
    private signal: AbortSignal = new AbortController().signal
  ) {}

  public async execute(
    sloId: string,
    options: Options = {
      skipDataDeletion: false,
      skipRuleDeletion: false,
    }
  ): Promise<void> {
    const slo = await this.repository.findById(sloId);
    addTransactionLabels(getSloApmLabels(slo));

    // First delete the linked resources before deleting the data
    const rollupTransformId = getSLOTransformId(slo.id, slo.revision);
    const summaryTransformId = getSLOSummaryTransformId(slo.id, slo.revision);
    const wildcardPipelineId = getWildcardPipelineId(slo.id, slo.revision);
    const customWildcardPipelineId = getCustomSLOWildcardPipelineId(slo.id);

    await Promise.all([
      this.transformManager.uninstall(rollupTransformId, { signal: this.signal }),
      this.summaryTransformManager.uninstall(summaryTransformId, { signal: this.signal }),
      retryTransientEsErrors(() =>
        this.scopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline(
          { id: wildcardPipelineId },
          { ignore: [404], signal: this.signal }
        )
      ),
      retryTransientEsErrors(() =>
        this.scopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline(
          { id: customWildcardPipelineId },
          { ignore: [404], signal: this.signal }
        )
      ),
      this.repository.deleteById(slo.id, { ignoreNotFound: true }),
      ...(isEsqlSLO(slo)
        ? [
            this.esqlRollupStateRepository.delete(slo.id, slo.revision),
            this.esqlRollupApiKeyService.invalidateAndDelete(slo.id),
          ]
        : []),
    ]);

    this.telemetry.report(SLO_DELETED_EBT_EVENT_TYPE, () => ({
      ...toSloDefinitionEbtData(slo),
      bulk: options.bulk ?? false,
    }));

    await Promise.all([
      this.deleteRollupData(slo.id, options.skipDataDeletion),
      this.deleteSummaryData(slo.id, options.skipDataDeletion),
      this.deleteAssociatedRules(slo.id, options.skipRuleDeletion),
    ]);
  }

  private async deleteRollupData(sloId: string, skip: boolean): Promise<void> {
    if (skip) {
      return;
    }

    await this.scopedClusterClient.asCurrentUser.deleteByQuery(
      {
        index: SLI_DESTINATION_INDEX_PATTERN,
        wait_for_completion: false,
        conflicts: 'proceed',
        slices: 'auto',
        query: {
          bool: {
            filter: {
              term: {
                'slo.id': sloId,
              },
            },
          },
        },
      },
      { signal: this.signal }
    );
  }

  private async deleteSummaryData(sloId: string, skip: boolean): Promise<void> {
    if (skip) {
      return;
    }

    await this.scopedClusterClient.asCurrentUser.deleteByQuery(
      {
        index: SUMMARY_DESTINATION_INDEX_PATTERN,
        refresh: false,
        wait_for_completion: false,
        conflicts: 'proceed',
        slices: 'auto',
        query: {
          bool: {
            filter: {
              term: {
                'slo.id': sloId,
              },
            },
          },
        },
      },
      { signal: this.signal }
    );
  }

  private async deleteAssociatedRules(sloId: string, skip: boolean): Promise<void> {
    if (skip) {
      return;
    }

    try {
      await this.rulesClient.bulkDeleteRules({
        filter: `alert.attributes.params.sloId:${sloId}`,
      });
    } catch (err) {
      if (
        Boom.isBoom(err) &&
        err.output.statusCode === 400 &&
        err.message === 'No rules found for bulk delete'
      ) {
        return;
      }

      this.logger.warn('Failed to delete associated rules for SLO.', {
        service: { name: 'delete_slo' },
        labels: { slo_id: sloId, error_type: 'cleanup_failed' },
        error: err,
      });
    }
  }
}
