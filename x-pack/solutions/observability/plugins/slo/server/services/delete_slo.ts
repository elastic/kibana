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
  getSLOSummaryTransformId,
  getSLOTransformId,
  getCustomSLOWildcardPipelineId,
  getWildcardPipelineId,
} from '../../common/constants';
import type { SloTelemetryReporter } from '../lib/telemetry';
import { SLO_DELETED_EBT_EVENT_TYPE, toSloDefinitionEbtData } from '../lib/telemetry';
import { retryTransientEsErrors } from '../utils/retry';
import { SLODataPurger } from './slo_data_purger';
import type { SLODefinitionRepository } from './slo_definition_repository';
import type { ITransformManager } from './transform_manager';
import { getSloApmLabels } from './utils';

interface Options {
  skipDataDeletion: boolean;
  skipRuleDeletion: boolean;
  bulk?: boolean;
}

export class DeleteSLO {
  private readonly dataPurger: SLODataPurger;

  constructor(
    private repository: SLODefinitionRepository,
    private transformManager: ITransformManager,
    private summaryTransformManager: ITransformManager,
    private scopedClusterClient: IScopedClusterClient,
    private rulesClient: RulesClientApi,
    private logger: Logger,
    private telemetry: SloTelemetryReporter,
    private signal: AbortSignal = new AbortController().signal
  ) {
    this.dataPurger = new SLODataPurger(scopedClusterClient.asCurrentUser);
  }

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
    ]);

    this.telemetry.report(SLO_DELETED_EBT_EVENT_TYPE, () => ({
      ...toSloDefinitionEbtData(slo),
      bulk: options.bulk ?? false,
    }));

    await Promise.all([
      options.skipDataDeletion
        ? undefined
        : this.dataPurger.deleteSloData([slo.id], { signal: this.signal }),
      this.deleteAssociatedRules(slo.id, options.skipRuleDeletion),
    ]);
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
