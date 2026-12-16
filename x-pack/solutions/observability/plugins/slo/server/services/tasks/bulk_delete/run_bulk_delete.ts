/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RulesClientApi } from '@kbn/alerting-plugin/server/types';
import type { Logger } from '@kbn/core/server';
import type { BulkDeleteParams, BulkDeleteResult } from '@kbn/slo-schema';
import pLimit from 'p-limit';
import type { DeleteSLO } from '../../delete_slo';
import type { SLODataPurger } from '../../slo_data_purger';

interface Dependencies {
  dataPurger: SLODataPurger;
  rulesClient: RulesClientApi;
  deleteSLO: DeleteSLO;
  logger: Logger;
  signal: AbortSignal;
}

export async function runBulkDelete(
  params: BulkDeleteParams,
  dependencies: Dependencies
): Promise<BulkDeleteResult[]> {
  const { dataPurger, rulesClient, deleteSLO, logger, signal } = dependencies;

  logger.debug(`Starting bulk deletion for SLO [${params.list.join(', ')}]`);

  const limiter = pLimit(3);

  const promises = params.list.map(async (sloId) => {
    return limiter(async () => {
      try {
        await deleteSLO.execute(sloId, {
          skipRuleDeletion: true,
          skipDataDeletion: true,
          bulk: true,
        });
      } catch (err) {
        return {
          id: sloId,
          success: false,
          error: err.message,
        };
      }

      return { id: sloId, success: true };
    });
  });

  const results = await Promise.all(promises);

  const itemsDeletedSuccessfully = results
    .filter((result) => result.success === true)
    .map((result) => result.id);

  if (itemsDeletedSuccessfully.length === 0) {
    logger.debug('No SLO deleted successfully, skipping data and rules deletion');
    return results;
  }

  try {
    await dataPurger.deleteSloData(itemsDeletedSuccessfully, { signal });
  } catch (err) {
    logger.debug(`Error scheduling tasks for data deletion: ${err}`);
  }

  try {
    await rulesClient.bulkDeleteRules({
      filter: `alert.attributes.params.sloId:(${itemsDeletedSuccessfully.join(' or ')})`,
    });
  } catch (err) {
    logger.debug(`Error deleting rules: ${err}`);
  }

  logger.debug(`completed bulk deletion: [${itemsDeletedSuccessfully.join(',')}]`);
  return results;
}
