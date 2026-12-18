/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { addTransactionLabels } from '@kbn/apm-utils';
import { getSLOSummaryTransformId, getSLOTransformId } from '../../common/constants';
import type { SLODefinitionRepository } from './slo_definition_repository';
import type { ITransformManager } from './transform_manager';
import { getSloApmLabels } from './utils';
import { isEsqlSLO } from './esql_rollup/is_esql_slo';

export class ManageSLO {
  constructor(
    private repository: SLODefinitionRepository,
    private transformManager: ITransformManager,
    private summaryTransformManager: ITransformManager,
    private userId: string,
    private signal: AbortSignal = new AbortController().signal
  ) {}

  async enable(sloId: string) {
    const slo = await this.repository.findById(sloId);
    addTransactionLabels(getSloApmLabels(slo));
    if (slo.enabled) {
      return;
    }

    await this.summaryTransformManager.start(getSLOSummaryTransformId(slo.id, slo.revision), {
      signal: this.signal,
    });
    if (!isEsqlSLO(slo)) {
      await this.transformManager.start(getSLOTransformId(slo.id, slo.revision), {
        signal: this.signal,
      });
    }
    slo.enabled = true;
    slo.updatedBy = this.userId;
    slo.updatedAt = new Date();
    await this.repository.update(slo);
  }

  async disable(sloId: string) {
    const slo = await this.repository.findById(sloId);
    addTransactionLabels(getSloApmLabels(slo));
    if (!slo.enabled) {
      return;
    }

    await this.summaryTransformManager.stop(getSLOSummaryTransformId(slo.id, slo.revision), {
      signal: this.signal,
    });
    if (!isEsqlSLO(slo)) {
      await this.transformManager.stop(getSLOTransformId(slo.id, slo.revision), {
        signal: this.signal,
      });
    }
    slo.enabled = false;
    slo.updatedBy = this.userId;
    slo.updatedAt = new Date();
    await this.repository.update(slo);
  }
}
