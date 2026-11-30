/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Moment } from 'moment';
import type { Logger } from '@kbn/logging';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';
import type { NewTermsRuleParams } from '../../rule_schema';
import type { GetFilterArgs } from '../utils/get_filter';
import { getFilter } from '../utils/get_filter';
import { singleSearchAfter } from '../utils/single_search_after';
import { reportMissingAggregations } from '../utils/no_readable_shards';
import {
  buildCompositeNewTermsAgg,
  buildCompositeDocFetchAgg,
} from './build_new_terms_aggregation';

import type {
  CompositeDocFetchAggResult,
  CompositeNewTermsAggResult,
  CreateAlertsHook,
} from './build_new_terms_aggregation';
import type { NewTermsAlertLatest } from '../../../../../common/api/detection_engine/model/alerts';
import {
  getMaxSignalsWarning,
  getSuppressionMaxSignalsWarning,
  stringifyAfterKey,
} from '../utils/utils';
import type { GenericBulkCreateResponse } from '../utils/bulk_create_with_suppression';
import { buildEventsSearchQuery } from '../utils/build_events_query';

import type {
  SecurityRuleServices,
  SearchAfterAndBulkCreateReturnType,
  SecuritySharedParams,
} from '../types';
import type { RulePreviewLoggedRequest } from '../../../../../common/api/detection_engine/rule_preview/rule_preview.gen';
import * as i18n from '../translations';
import {
  getBatchSizeReducedWarning,
  halveBatchOnOversizedResponse,
  processInHalvingBatches,
} from './process_in_halving_batches';
import type { ProcessBatchResult } from './process_in_halving_batches';

/**
 * composite aggregation page batch size set to 500 as it shows th best performance(refer https://github.com/elastic/kibana/pull/157413) and
 * allows to be scaled down below when max_clause_count error is encountered
 */
const BATCH_SIZE = 500;

interface Bucket {
  doc_count: number;
  key: Record<string, string | number | null>;
}

interface MultiTermsCompositeArgs {
  sharedParams: SecuritySharedParams<NewTermsRuleParams>;
  filterArgs: GetFilterArgs;
  buckets: Bucket[];
  params: NewTermsRuleParams;
  aggregatableTimestampField: string;
  parsedHistoryWindowSize: Moment;
  services: SecurityRuleServices;
  result: SearchAfterAndBulkCreateReturnType;
  logger: Logger;
  afterKey: Record<string, string | number | null> | undefined;
  createAlertsHook: CreateAlertsHook;
  isAlertSuppressionActive: boolean;
  isLoggedRequestsEnabled: boolean;
}

interface LoggedRequestsProps {
  loggedRequests?: RulePreviewLoggedRequest[];
}

type TruncatedBulkCreateResult = Omit<
  GenericBulkCreateResponse<NewTermsAlertLatest>,
  'suppressedItemsCount'
>;

type MultiTermsCompositeResult =
  | (TruncatedBulkCreateResult & LoggedRequestsProps)
  | LoggedRequestsProps
  | undefined;

/**
 * This helper does phase2/phase3(look README) got multiple new terms
 * It takes full page of results from phase 1 (10,000)
 * Splits it in chunks (starts from BATCH_SIZE) and applies it as a filter in new composite aggregation request
 * It pages through though all 10,000 results from phase1 until maxSize alerts found
 *
 * When a chunk fails because of too many clauses or because the response exceeded `elasticsearch.maxResponseSize`,
 * the chunk size gets halved and processing resumes from the failed chunk (see getReducedBatchSize for the limits),
 * so alerts of already processed chunks are never created or suppressed twice.
 */
export const multiTermsComposite = async ({
  sharedParams,
  filterArgs,
  buckets,
  params,
  aggregatableTimestampField,
  parsedHistoryWindowSize,
  services,
  result,
  logger,
  afterKey,
  createAlertsHook,
  isAlertSuppressionActive,
  isLoggedRequestsEnabled,
}: MultiTermsCompositeArgs): Promise<MultiTermsCompositeResult> => {
  const {
    ruleExecutionLogger,
    tuple,
    inputIndex,
    runtimeMappings,
    primaryTimestamp,
    secondaryTimestamp,
  } = sharedParams;

  const loggedRequests: RulePreviewLoggedRequest[] = [];

  let pageNumber = 0;
  let truncatedBulkCreateResult: TruncatedBulkCreateResult | undefined;

  const processBatch = async (
    batch: Bucket[],
    startIndex: number,
    batchSize: number
  ): Promise<ProcessBatchResult> => {
    pageNumber++;
    // the composite aggregation continues right after the last bucket of the previous batch
    const internalAfterKey = startIndex === 0 ? afterKey : buckets[startIndex - 1].key;
    const batchFilters = batch.map((b) => {
      const must = Object.keys(b.key).map((key) => ({ match: { [key]: b.key[key] } }));

      return { bool: { must } };
    });

    const esFilterForBatch = await getFilter({
      ...filterArgs,
      filters: [
        ...(Array.isArray(filterArgs.filters) ? filterArgs.filters : []),
        { bool: { should: batchFilters } },
      ],
    });

    // PHASE 2: Take the page of results from Phase 1 and determine if each term exists in the history window.
    // The aggregation filters out buckets for terms that exist prior to `tuple.from`, so the buckets in the
    // response correspond to each new term.
    const searchRequest = buildEventsSearchQuery({
      aggregations: buildCompositeNewTermsAgg({
        newValueWindowStart: tuple.from,
        timestampField: aggregatableTimestampField,
        fields: params.newTermsFields,
        after: internalAfterKey,
        pageSize: batchSize,
      }),
      runtimeMappings,
      searchAfterSortIds: undefined,
      index: inputIndex,
      // For Phase 2, we expand the time range to aggregate over the history window
      // in addition to the rule interval
      from: parsedHistoryWindowSize.toISOString(),
      to: tuple.to.toISOString(),
      filter: esFilterForBatch,
      size: 0,
      primaryTimestamp,
      secondaryTimestamp,
    });
    const {
      searchResult: pageSearchResult,
      searchDuration: pageSearchDuration,
      searchErrors: pageSearchErrors,
      searchWarnings: pageSearchWarnings,
      loggedRequests: pageSearchLoggedRequests = [],
    } = await singleSearchAfter({
      searchRequest,
      services,
      ruleExecutionLogger,
      loggedRequestsConfig: isLoggedRequestsEnabled
        ? {
            type: 'findNewTerms',
            description: i18n.FIND_NEW_TERMS_VALUES_DESCRIPTION(
              stringifyAfterKey(internalAfterKey)
            ),
            skipRequestQuery: Boolean(afterKey) || pageNumber > 2,
          }
        : undefined,
    });

    result.searchAfterTimes.push(pageSearchDuration);
    result.errors.push(...pageSearchErrors);
    result.warningMessages.push(...pageSearchWarnings);
    loggedRequests.push(...pageSearchLoggedRequests);
    logger.debug(`Time spent on phase 2 terms agg: ${pageSearchDuration}`);

    const pageSearchResultWithAggs = pageSearchResult as CompositeNewTermsAggResult;
    if (!pageSearchResultWithAggs.aggregations) {
      reportMissingAggregations({
        searchResult: pageSearchResult,
        searchErrors: pageSearchErrors,
        searchWarnings: pageSearchWarnings,
        result,
        inputIndex,
        cpsLinkedProjects: sharedParams.cpsData?.linkedProjects,
        apiKeyCreatedByUser: sharedParams.completeRule.ruleConfig.apiKeyCreatedByUser,
        unexpectedErrorMessage: 'Aggregations were missing on new terms search result',
      });

      return { stop: true };
    }

    // PHASE 3: For each term that is not in the history window, fetch the oldest document in
    // the rule interval for that term. This is the first document to contain the new term, and will
    // become the basis of the resulting alert.
    // One document could become multiple alerts if the document contains an array with multiple new terms.
    if (pageSearchResultWithAggs.aggregations.new_terms.buckets.length > 0) {
      const searchRequestPhase3 = buildEventsSearchQuery({
        aggregations: buildCompositeDocFetchAgg({
          newValueWindowStart: tuple.from,
          timestampField: aggregatableTimestampField,
          fields: params.newTermsFields,
          after: internalAfterKey,
          pageSize: batchSize,
        }),
        runtimeMappings,
        searchAfterSortIds: undefined,
        index: inputIndex,
        from: parsedHistoryWindowSize.toISOString(),
        to: tuple.to.toISOString(),
        filter: esFilterForBatch,
        size: 0,
        primaryTimestamp,
        secondaryTimestamp,
      });
      const {
        searchResult: docFetchSearchResult,
        searchDuration: docFetchSearchDuration,
        searchErrors: docFetchSearchErrors,
        searchWarnings: docFetchSearchWarnings,
        loggedRequests: docFetchLoggedRequests = [],
      } = await singleSearchAfter({
        searchRequest: searchRequestPhase3,
        services,
        ruleExecutionLogger,
        loggedRequestsConfig: isLoggedRequestsEnabled
          ? {
              type: 'findDocuments',
              description: i18n.FIND_NEW_TERMS_EVENTS_DESCRIPTION(
                stringifyAfterKey(internalAfterKey)
              ),
              skipRequestQuery: Boolean(afterKey) || pageNumber > 2,
            }
          : undefined,
      });
      result.searchAfterTimes.push(docFetchSearchDuration);
      result.errors.push(...docFetchSearchErrors);
      result.warningMessages.push(...docFetchSearchWarnings);
      loggedRequests.push(...docFetchLoggedRequests);

      const docFetchResultWithAggs = docFetchSearchResult as CompositeDocFetchAggResult;

      if (!docFetchResultWithAggs.aggregations) {
        reportMissingAggregations({
          searchResult: docFetchSearchResult,
          searchErrors: docFetchSearchErrors,
          searchWarnings: docFetchSearchWarnings,
          result,
          inputIndex,
          cpsLinkedProjects: sharedParams.cpsData?.linkedProjects,
          apiKeyCreatedByUser: sharedParams.completeRule.ruleConfig.apiKeyCreatedByUser,
          unexpectedErrorMessage: 'Aggregations were missing on document fetch search result',
        });

        return { stop: true };
      }

      const bulkCreateResult = await createAlertsHook(docFetchResultWithAggs);

      if (bulkCreateResult.alertsWereTruncated) {
        result.warningMessages.push(
          isAlertSuppressionActive ? getSuppressionMaxSignalsWarning() : getMaxSignalsWarning()
        );
        truncatedBulkCreateResult = bulkCreateResult;

        return { stop: true };
      }
    }

    return { stop: false };
  };

  const onBatchSizeReduced = ({ from, to, error }: { from: number; to: number; error: Error }) => {
    if (isMaximumResponseSizeExceededError(error)) {
      const warningMessage = getBatchSizeReducedWarning({ from, to, error });

      ruleExecutionLogger.warn(warningMessage);
      result.warningMessages.push(warningMessage);

      return;
    }

    ruleExecutionLogger.debug(
      `New terms query failed due to too many clauses\nError: ${error.message}. Retrying with ${to} terms per composite aggregation request.`
    );
  };

  try {
    await processInHalvingBatches({
      items: buckets,
      initialBatchSize: BATCH_SIZE,
      processBatch,
      getReducedBatchSize,
      onBatchSizeReduced,
    });
  } catch (e) {
    // errors unrelated to the batch size are reported instead of failing the whole execution
    // if user's configured rule somehow has filter itself greater than max_clause_count, we won't get to this place anyway,
    // as rule would fail on phase 1
    result.errors.push(e.message);

    return { loggedRequests };
  }

  if (truncatedBulkCreateResult) {
    return isLoggedRequestsEnabled
      ? { ...truncatedBulkCreateResult, loggedRequests }
      : truncatedBulkCreateResult;
  }

  return { loggedRequests };
};

/**
 * Returns the halved batch size when the error can be worked around by a smaller batch, otherwise undefined.
 * Too many clauses errors are retried down to a batch of MIN_TOO_MANY_CLAUSES_BATCH_SIZE terms. Per ES documentation,
 * max_clause_count min value is 1,000 - so with 125 we should be able execute query below max_clause_count value.
 * Oversized responses are retried down to a batch of a single term as every bucket carries a full source document.
 */
export const getReducedBatchSize = (error: unknown, batchSize: number): number | undefined => {
  if (isTooManyClausesError(error) && batchSize > MIN_TOO_MANY_CLAUSES_BATCH_SIZE) {
    return Math.floor(batchSize / 2);
  }

  return halveBatchOnOversizedResponse(error, batchSize);
};

const MIN_TOO_MANY_CLAUSES_BATCH_SIZE = 125;

const TOO_MANY_CLAUSES_ERROR_MESSAGES = [
  'query_shard_exception: failed to create query',
  'Query contains too many nested clauses;',
];

const isTooManyClausesError = (error: unknown): error is Error =>
  error instanceof Error &&
  TOO_MANY_CLAUSES_ERROR_MESSAGES.some((errMessage) => error.message.includes(errMessage));
