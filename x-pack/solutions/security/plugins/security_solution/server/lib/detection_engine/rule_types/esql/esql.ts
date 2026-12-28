/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { performance } from 'perf_hooks';
import type { estypes } from '@elastic/elasticsearch';
import { cloneDeep } from 'lodash';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';

import {
  computeIsESQLQueryAggregating,
  getIndexListFromEsqlQuery,
  getMvExpandFields,
  isEqlSourceQuery,
  setEqlSourceQuerySize,
} from '@kbn/securitysolution-utils';
import type { LicensingPluginSetup } from '@kbn/licensing-plugin/server';
import { buildEsqlSearchRequest } from './build_esql_search_request';
import { performEsqlRequest } from './esql_request';
import { wrapEsqlAlerts } from './wrap_esql_alerts';
import {
  buildSequencesFromEsqlRows,
  hasEqlSequenceColumn,
  wrapEsqlSequences,
} from './wrap_esql_sequences';
import { wrapSuppressedEsqlAlerts } from './wrap_suppressed_esql_alerts';
import { bulkCreateSuppressedAlertsInMemory } from '../utils/bulk_create_suppressed_alerts_in_memory';
import {
  rowToDocument,
  mergeEsqlResultInSource,
  getMvExpandUsage,
  updateExcludedDocuments,
  initiateExcludedDocuments,
  getSourceDocument,
  getTransformedQuery,
  checkMissingIdFieldWarning,
  getReservedMetadataColumns,
  omitReservedMetadataColumns,
} from './utils';
import { fetchSourceDocuments } from './fetch_source_documents';
import {
  buildReasonMessageForEqlAlert,
  buildReasonMessageForEsqlAlert,
} from '../utils/reason_formatters';
import type { BuildReasonMessage } from '../utils/reason_formatters';
import type { RulePreviewLoggedRequest } from '../../../../../common/api/detection_engine/rule_preview/rule_preview.gen';
import type { SecurityRuleServices, SecuritySharedParams, SignalSource } from '../types';
import { getDataTierFilter } from '../utils/get_data_tier_filter';
import { getDataStreamNamespaceFilter } from '../utils/get_data_stream_namespace_filter';
import { checkErrorDetails } from '../utils/check_error_details';
import * as i18n from '../translations';
import { logClusterShardFailuresEsql } from '../utils/log_cluster_shard_failures_esql';
import type { ExcludedDocument, EsqlState } from './types';

import {
  addToSearchAfterReturn,
  createSearchAfterReturnType,
  makeFloatString,
  getUnprocessedExceptionsWarnings,
  getMaxSignalsWarning,
  getSuppressionMaxSignalsWarning,
  getReservedMetadataColumnsWarning,
} from '../utils/utils';
import type { EsqlRuleParams } from '../../rule_schema';
import { withSecuritySpan } from '../../../../utils/with_security_span';
import {
  alertSuppressionTypeGuard,
  getIsAlertSuppressionActive,
} from '../utils/get_is_alert_suppression_active';
import { bulkCreate, wrapHits } from '../factories';
import type { ScheduleNotificationResponseActionsService } from '../../rule_response_actions/schedule_notification_response_actions';

const MAX_EXCLUDED_DOCUMENTS = 100 * 1000;

/**
 * The most rows an ES|QL query returns (`esql.query.result_truncation_max_size` default). For a
 * query with the `EQL` source command, the number of results is set with the command's `size`
 * option, so the row limit only has to stay out of the way.
 */
const ESQL_MAX_ROWS = 10000;

export const esqlExecutor = async ({
  sharedParams,
  services,
  state,
  licensing,
  scheduleNotificationResponseActionsService,
  ruleExecutionTimeout,
}: {
  sharedParams: SecuritySharedParams<EsqlRuleParams>;
  services: SecurityRuleServices;
  state: EsqlState;
  licensing: LicensingPluginSetup;
  scheduleNotificationResponseActionsService: ScheduleNotificationResponseActionsService;
  ruleExecutionTimeout?: string;
}) => {
  const {
    completeRule,
    tuple,
    primaryTimestamp,
    secondaryTimestamp,
    exceptionFilter,
    unprocessedExceptions,
    ruleExecutionLogger,
  } = sharedParams;
  const loggedRequests: RulePreviewLoggedRequest[] = [];
  const ruleParams = completeRule.ruleParams;
  const isLoggedRequestsEnabled = state?.isLoggedRequestsEnabled ?? false;

  return withSecuritySpan('esqlExecutor', async () => {
    const result = createSearchAfterReturnType();
    const dataTiersFilters = await getDataTierFilter({
      uiSettingsClient: services.uiSettingsClient,
    });
    const dataStreamNamespaceFilters = await getDataStreamNamespaceFilter({
      uiSettingsClient: services.uiSettingsClient,
    });
    const isRuleAggregating = computeIsESQLQueryAggregating(ruleParams.query);
    const hasMvExpand = getMvExpandFields(ruleParams.query).length > 0;
    // since pagination is not supported in ES|QL, we will use tuple.maxSignals + 1 to determine if search results are exhausted
    const size = tuple.maxSignals + 1;

    const { query: transformedQuery, injectionFailureReason } = await getTransformedQuery({
      originalQuery: ruleParams.query,
      ruleExecutionLogger,
      isAggregating: isRuleAggregating,
    });

    /**
     * A query with the `EQL` source command is run once, as in the EQL rule type:
     * - `size` of the command limits the events or sequences the EQL engine returns. The `| limit`
     *   the executor appends counts rows, and a sequence spans several rows.
     * - earlier found documents are not excluded. The request filter removes events before
     *   sequences are matched, so excluding them would change which sequences match.
     */
    const isEqlQuery = isEqlSourceQuery(ruleParams.query);
    const queryToRun = isEqlQuery
      ? setEqlSourceQuerySize(transformedQuery, size)
      : transformedQuery;
    const rowLimit = isEqlQuery ? ESQL_MAX_ROWS : size;

    const excludedDocuments: Record<string, ExcludedDocument[]> = isEqlQuery
      ? {}
      : initiateExcludedDocuments({
          state,
          isRuleAggregating,
          tuple,
          hasMvExpand,
          query: ruleParams.query,
        });

    /**
     * ES|QL returns results as a single page, max size of 10,000
     * To mitigate this, we will use the maxSignals as a page size
     * Wll keep track of the earlier found document ids and will exclude them in subsequent requests
     * to avoid duplicates.
     * This is a workaround until pagination is supported in ES|QL
     * Since aggregating queries do not produce event ids, we will not exclude them.
     * All alerts for aggregating queries are unique anyway
     */
    let iteration = 0;
    let totalEventsFound = 0;
    const removedMetadataColumns = new Set<string>();
    try {
      while (result.createdSignalsCount <= tuple.maxSignals) {
        const totalExcludedDocumentsLength = Object.values(excludedDocuments).reduce(
          (acc, docs) => acc + docs.length,
          0
        );
        if (totalExcludedDocumentsLength > MAX_EXCLUDED_DOCUMENTS) {
          result.warningMessages.push(
            `Excluded documents exceeded the limit of ${MAX_EXCLUDED_DOCUMENTS}, some alerts might not have been created. Consider reducing the lookback time for the rule.`
          );
          break;
        }

        const esqlRequest = buildEsqlSearchRequest({
          query: queryToRun,
          from: tuple.from.toISOString(),
          to: tuple.to.toISOString(),
          size: rowLimit,
          filters: [...dataTiersFilters, ...dataStreamNamespaceFilters],
          primaryTimestamp,
          secondaryTimestamp,
          exceptionFilter,
          excludedDocuments,
          ruleExecutionTimeout,
        });

        const esqlQueryString = {
          drop_null_columns: true,
          // allow_partial_results is true by default, but we need to set it to false for aggregating queries
          allow_partial_results: !isRuleAggregating,
        };
        const hasLoggedRequestsReachedLimit = iteration >= 2;

        ruleExecutionLogger.trace(`ES|QL query to execute\n${JSON.stringify(esqlRequest)}`);
        const exceptionsWarning = getUnprocessedExceptionsWarnings(unprocessedExceptions);
        if (exceptionsWarning) {
          result.warningMessages.push(exceptionsWarning);
        }

        const esqlSignalSearchStart = performance.now();

        const response = await performEsqlRequest({
          esClient: services.scopedClusterClient.asCurrentUser,
          requestBody: esqlRequest,
          requestQueryParams: esqlQueryString,
          shouldStopExecution: services.shouldStopExecution,
          ruleExecutionLogger,
          loggedRequests: isLoggedRequestsEnabled ? loggedRequests : undefined,
        });

        logClusterShardFailuresEsql({ response, result });

        if (!isRuleAggregating && iteration === 0) {
          const missingIdWarning = checkMissingIdFieldWarning({
            response,
            injectionFailureReason,
          });
          if (missingIdWarning) {
            result.warningMessages.push(missingIdWarning);
          }
        }

        const esqlSearchDuration = performance.now() - esqlSignalSearchStart;
        result.searchAfterTimes.push(makeFloatString(esqlSearchDuration));

        ruleExecutionLogger.trace(
          `ES|QL query iteration\nIteration: ${iteration}. Search took: ${esqlSearchDuration}ms.`
        );

        const results = response.values.map((row) => rowToDocument(response.columns, row));
        totalEventsFound += results.length;
        getReservedMetadataColumns(results).forEach((column) => removedMetadataColumns.add(column));
        const index = getIndexListFromEsqlQuery(completeRule.ruleParams.query);

        const sourceDocuments = await fetchSourceDocuments({
          esClient: services.scopedClusterClient.asCurrentUser,
          results,
          index,
          isRuleAggregating,
          loggedRequests: isLoggedRequestsEnabled ? loggedRequests : undefined,
          hasLoggedRequestsReachedLimit,
          runtimeMappings: sharedParams.runtimeMappings,
          excludedDocuments,
          filters: [...dataTiersFilters, ...dataStreamNamespaceFilters],
          from: tuple.from.toISOString(),
          to: tuple.to.toISOString(),
          primaryTimestamp,
          secondaryTimestamp,
        });

        if (isEqlQuery && hasEqlSequenceColumn(response.columns)) {
          const allSequences = buildSequencesFromEsqlRows({ rows: results, sourceDocuments });
          // when the row limit is reached, the rows of the last sequence may be cut off
          const isLastSequenceCut = results.length >= rowLimit;
          if (isLastSequenceCut) {
            allSequences.pop();
          }
          // The EQL engine returns the most recent sequences, oldest first. The extra sequence
          // requested to detect the limit is therefore the oldest one: keep the most recent
          // ones, as the EQL rule type does.
          const sequences = allSequences.slice(-tuple.maxSignals);

          totalEventsFound = sequences.length;
          result.alertsCandidateCount = sequences.length;

          if (completeRule.ruleParams.alertSuppression != null) {
            result.warningMessages.push(
              'Alert suppression is not applied to EQL sequence queries in the ES|QL rule type.'
            );
          }

          const wrappedAlerts = wrapEsqlSequences({
            sharedParams,
            sequences,
            buildReasonMessage: buildReasonMessageForEqlAlert,
          });

          if (wrappedAlerts.length > 0) {
            const bulkCreateResult = await bulkCreate({ wrappedAlerts, services, sharedParams });
            addToSearchAfterReturn({ current: result, next: bulkCreateResult });
            ruleExecutionLogger.debug(
              `Alerts bulk creation completed. Sequences found: ${sequences.length}. Alerts created: ${bulkCreateResult.createdItemsCount}.`
            );
          }

          if (isLastSequenceCut || allSequences.length > tuple.maxSignals) {
            result.warningMessages.push(getMaxSignalsWarning());
          }

          scheduleNotificationResponseActionsService({
            signals: result.createdSignals,
            signalsCount: result.createdSignalsCount,
            responseActions: completeRule.ruleParams.responseActions,
          });
          break;
        }

        const isAlertSuppressionActive = await getIsAlertSuppressionActive({
          alertSuppression: completeRule.ruleParams.alertSuppression,
          licensing,
        });

        const { expandedFieldsInResponse: expandedFields } = getMvExpandUsage(
          response.columns,
          completeRule.ruleParams.query
        );

        const syntheticHits: Array<estypes.SearchHit<SignalSource>> = results.map((document) => {
          const { _id, _version, _index, ...esqlResult } = document;

          const sourceDocument = getSourceDocument(sourceDocuments, _id, _index);
          // when mv_expand command present we must clone source, since the reference will be used multiple times
          const source = hasMvExpand ? cloneDeep(sourceDocument?._source) : sourceDocument?._source;

          return {
            _source: mergeEsqlResultInSource(source, esqlResult),
            fields: sourceDocument?.fields,
            _id: _id ?? '',
            _index: _index || sourceDocument?._index || '',
            _version: sourceDocument?._version,
          };
        });

        // Collect rule execution metrics
        result.alertsCandidateCount = syntheticHits.length;

        if (
          isAlertSuppressionActive &&
          alertSuppressionTypeGuard(completeRule.ruleParams.alertSuppression)
        ) {
          const wrapSuppressedHits = (events: Array<estypes.SearchHit<SignalSource>>) =>
            wrapSuppressedEsqlAlerts({
              sharedParams,
              events,
              isRuleAggregating,
              expandedFields,
            });

          // events that miss a suppression field are not wrapped by the ES|QL wrappers, therefore the
          // reserved metadata columns have to be removed before they are wrapped as regular alerts
          const wrapUnsuppressedHits = (
            events: Array<estypes.SearchHit<SignalSource>>,
            buildReasonMessage: BuildReasonMessage
          ) =>
            wrapHits(
              sharedParams,
              events.map((event) => ({
                ...event,
                _source: omitReservedMetadataColumns(event._source),
              })),
              buildReasonMessage
            );

          const bulkCreateResult = await bulkCreateSuppressedAlertsInMemory({
            sharedParams,
            enrichedEvents: syntheticHits,
            toReturn: result,
            services,
            alertSuppression: completeRule.ruleParams.alertSuppression,
            wrapSuppressedHits,
            wrapUnsuppressedHits,
            buildReasonMessage: buildReasonMessageForEsqlAlert,
            mergeSourceAndFields: true,
            // passing 1 here since ES|QL does not support pagination
            maxNumberOfAlertsMultiplier: 1,
          });

          ruleExecutionLogger.debug(
            `Alerts bulk creation completed. Alerts created: ${bulkCreateResult.createdItemsCount}, Alerts suppressed: ${bulkCreateResult.suppressedItemsCount}.`
          );

          updateExcludedDocuments({
            excludedDocuments,
            sourceDocuments,
            results,
            isRuleAggregating,
            aggregatableTimestampField: sharedParams.aggregatableTimestampField,
            searchExhausted: results.length < size,
          });

          if (bulkCreateResult.alertsWereTruncated) {
            result.warningMessages.push(getSuppressionMaxSignalsWarning());
            break;
          }
        } else {
          const wrappedAlerts = wrapEsqlAlerts({
            sharedParams,
            events: syntheticHits,
            isRuleAggregating,
            expandedFields,
          });

          const bulkCreateResult = await bulkCreate({
            wrappedAlerts,
            services,
            sharedParams,
            maxAlerts: tuple.maxSignals - result.createdSignalsCount,
          });

          addToSearchAfterReturn({ current: result, next: bulkCreateResult });
          ruleExecutionLogger.debug(
            `Alerts bulk creation completed. Alerts created: ${bulkCreateResult.createdItemsCount}.`
          );

          updateExcludedDocuments({
            excludedDocuments,
            sourceDocuments,
            results,
            isRuleAggregating,
            aggregatableTimestampField: sharedParams.aggregatableTimestampField,
            searchExhausted: results.length < size,
          });

          if (bulkCreateResult.alertsWereTruncated) {
            result.warningMessages.push(getMaxSignalsWarning());
            break;
          }
        }

        scheduleNotificationResponseActionsService({
          signals: result.createdSignals,
          signalsCount: result.createdSignalsCount,
          responseActions: completeRule.ruleParams.responseActions,
        });

        // a query with the `EQL` source command is run once
        if (isEqlQuery) {
          break;
        }

        // no more results will be found
        if (response.values.length < size) {
          ruleExecutionLogger.trace(
            `End of search. Found ${response.values.length} results\nPage size ${size}.`
          );
          break;
        }

        iteration++;
      }
    } catch (error) {
      if (checkErrorDetails(error).isUserError) {
        result.userError = true;
      }
      result.errors.push(
        isMaximumResponseSizeExceededError(error)
          ? i18n.ESQL_RESPONSE_TOO_LARGE(error.message)
          : error.message
      );
      result.success = false;
    }

    // a single warning with the columns removed in all iterations, also when the search failed midway
    if (removedMetadataColumns.size > 0) {
      result.warningMessages.push(getReservedMetadataColumnsWarning([...removedMetadataColumns]));
    }

    result.totalEventsFound = totalEventsFound;

    return {
      ...result,
      state: {
        ...state,
        excludedDocuments: isEqlQuery ? {} : excludedDocuments,
        lastQuery: hasMvExpand ? ruleParams.query : undefined, // lastQuery is only relevant for mv_expand queries
      },
      ...(isLoggedRequestsEnabled ? { loggedRequests } : {}),
    };
  });
};
