/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { performance } from 'perf_hooks';
import type { estypes } from '@elastic/elasticsearch';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';

import {
  computeIsESQLQueryAggregating,
  getIndexListFromEsqlQuery,
  getMvExpandFields,
} from '@kbn/securitysolution-utils';
import type { LicensingPluginSetup } from '@kbn/licensing-plugin/server';
import type { ElasticsearchClient } from '@kbn/core/server';
import { buildEsqlSearchRequest } from './build_esql_search_request';
import { performEsqlRequest } from './esql_request';
import { wrapEsqlAlerts } from './wrap_esql_alerts';
import { wrapSuppressedEsqlAlerts } from './wrap_suppressed_esql_alerts';
import { bulkCreateSuppressedAlertsInMemory } from '../utils/bulk_create_suppressed_alerts_in_memory';
import {
  rowToDocument,
  getMvExpandUsage,
  updateExcludedDocuments,
  initiateExcludedDocuments,
  getTransformedQuery,
  checkMissingIdFieldWarning,
  getReservedMetadataColumns,
  omitReservedMetadataColumns,
  getRuntimeAndAliasFields,
  buildSyntheticHits,
  getMissingSourceWarning,
} from './utils';
import { buildReasonMessageForEsqlAlert } from '../utils/reason_formatters';
import type { BuildReasonMessage } from '../utils/reason_formatters';
import type { RulePreviewLoggedRequest } from '../../../../../common/api/detection_engine/rule_preview/rule_preview.gen';
import type {
  SearchAfterAndBulkCreateReturnType,
  SecurityRuleServices,
  SecuritySharedParams,
  SignalSource,
} from '../types';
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
 * Runtime and alias fields are the only alert values that are not part of `_source`: they are
 * kept in the query output and merged into the alert as `fields`, like the `fields` API did.
 */
const getFieldColumnNames = async ({
  esClient,
  index,
  isRuleAggregating,
  result,
}: {
  esClient: ElasticsearchClient;
  index: string[];
  isRuleAggregating: boolean;
  result: SearchAfterAndBulkCreateReturnType;
}): Promise<Set<string>> => {
  if (isRuleAggregating) {
    return new Set();
  }
  const { runtimeFields, aliasFields, warning } = await getRuntimeAndAliasFields({
    esClient,
    index,
  });
  if (warning) {
    result.warningMessages.push(warning);
  }
  return new Set([...runtimeFields, ...aliasFields]);
};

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
    const index = getIndexListFromEsqlQuery(ruleParams.query);

    const fieldColumnNames = await getFieldColumnNames({
      esClient: services.scopedClusterClient.asCurrentUser,
      index,
      isRuleAggregating,
      result,
    });

    const { query: transformedQuery, injectionFailureReason } = await getTransformedQuery({
      originalQuery: ruleParams.query,
      ruleExecutionLogger,
      isAggregating: isRuleAggregating,
      extraKeepColumns: [...fieldColumnNames],
    });

    const excludedDocuments: Record<string, ExcludedDocument[]> = initiateExcludedDocuments({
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
    const indicesMissingSource = new Set<string>();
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
          query: transformedQuery,
          from: tuple.from.toISOString(),
          to: tuple.to.toISOString(),
          size,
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
        getReservedMetadataColumns(results, { isRuleAggregating }).forEach((column) =>
          removedMetadataColumns.add(column)
        );

        const isAlertSuppressionActive = await getIsAlertSuppressionActive({
          alertSuppression: completeRule.ruleParams.alertSuppression,
          licensing,
        });

        const { expandedFieldsInResponse: expandedFields } = getMvExpandUsage(
          response.columns,
          completeRule.ruleParams.query
        );

        const { hits: syntheticHits, indicesMissingSource: pageIndicesMissingSource } =
          buildSyntheticHits({ results, isRuleAggregating, fieldColumnNames });
        pageIndicesMissingSource.forEach((missingIndex) => indicesMissingSource.add(missingIndex));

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
            results,
            isRuleAggregating,
            aggregatableTimestampField: sharedParams.aggregatableTimestampField,
            primaryTimestamp,
            secondaryTimestamp,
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
            results,
            isRuleAggregating,
            aggregatableTimestampField: sharedParams.aggregatableTimestampField,
            primaryTimestamp,
            secondaryTimestamp,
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
    if (indicesMissingSource.size > 0) {
      result.warningMessages.push(getMissingSourceWarning(indicesMissingSource));
    }

    result.totalEventsFound = totalEventsFound;

    return {
      ...result,
      state: {
        ...state,
        excludedDocuments,
        lastQuery: hasMvExpand ? ruleParams.query : undefined, // lastQuery is only relevant for mv_expand queries
      },
      ...(isLoggedRequestsEnabled ? { loggedRequests } : {}),
    };
  });
};
