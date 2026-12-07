/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { estypes } from '@elastic/elasticsearch';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';
import type { ESSearchResponse } from '@kbn/es-types';
import { performance } from 'perf_hooks';
import type {
  AlertInstanceContext,
  AlertInstanceState,
  RuleExecutorServices,
} from '@kbn/alerting-plugin/server';

import type { api_detection_engine_rule_preview_rule_preview_gen_RulePreviewLoggedRequest as RulePreviewLoggedRequest } from '@kbn/security-solution-detection-common';
import type { SignalSource, LoggedRequestsConfig } from '../types';
import { createErrorsFromShard, createWarningsFromClusters, makeFloatString } from './utils';
import { withSecuritySpan } from '../../../../utils/with_security_span';
import type { IRuleExecutionLogForExecutors } from '../../rule_monitoring';
import { logSearchRequest } from './logged_requests';

export interface SingleSearchAfterParams<TSearchRequest> {
  searchRequest: TSearchRequest;
  services: RuleExecutorServices<AlertInstanceState, AlertInstanceContext, 'default'>;
  ruleExecutionLogger: IRuleExecutionLogForExecutors;
  loggedRequestsConfig?: LoggedRequestsConfig;
}

// utilize search_after for paging results into bulk.
export const singleSearchAfter = async <
  TSearchRequest extends estypes.SearchRequest = estypes.SearchRequest,
>({
  searchRequest,
  services,
  ruleExecutionLogger,
  loggedRequestsConfig,
}: SingleSearchAfterParams<TSearchRequest>): Promise<{
  searchResult: ESSearchResponse<SignalSource, TSearchRequest>;
  searchDuration: string;
  searchErrors: string[];
  searchWarnings: string[];
  loggedRequests?: RulePreviewLoggedRequest[];
}> => {
  return withSecuritySpan('singleSearchAfter', async () => {
    const loggedRequests: RulePreviewLoggedRequest[] = [];

    try {
      const start = performance.now();
      const nextSearchAfterResult = (await services.scopedClusterClient.asCurrentUser.search(
        searchRequest
      )) as ESSearchResponse<SignalSource, TSearchRequest>;

      const end = performance.now();

      const searchErrors = createErrorsFromShard({
        errors: nextSearchAfterResult._shards.failures ?? [],
      });
      const searchWarnings = createWarningsFromClusters({
        clusters: nextSearchAfterResult._clusters,
        shardErrors: searchErrors,
      });

      if (loggedRequestsConfig) {
        loggedRequests.push({
          request: loggedRequestsConfig.skipRequestQuery
            ? undefined
            : logSearchRequest(searchRequest),
          description: loggedRequestsConfig.description,
          request_type: loggedRequestsConfig.type,
          duration: Math.round(end - start),
        });
      }

      return {
        searchResult: nextSearchAfterResult,
        searchDuration: makeFloatString(end - start),
        searchErrors,
        searchWarnings,
        loggedRequests,
      };
    } catch (exc) {
      if (isMaximumResponseSizeExceededError(exc)) {
        // callers may recover from this error by reducing the search page size,
        // so leave it to them to decide whether it's an error or a warning
        ruleExecutionLogger.debug(`Error searching events\nError: ${exc}`, {
          consoleLogLevel: 'warn',
        });
      } else {
        ruleExecutionLogger.error(`Error searching events\nError: ${exc}`, {
          consoleLogLevel: 'error',
        });
      }

      throw exc;
    }
  });
};
