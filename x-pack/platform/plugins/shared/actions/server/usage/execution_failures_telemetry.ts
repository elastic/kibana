/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { ExecutionFailureRow, SubActionExecutionsRow } from './types';
import { parseAndLogError } from './lib/parse_and_log_error';

const MAX_CONNECTOR_TYPES = 200;
const MAX_SUB_ACTIONS_PER_TYPE = 100;
const MAX_FAILURE_ROWS_PER_TYPE = 50;
/** Caps the reported rows, keeping the ones with the most executions. */
const MAX_SUB_ACTION_ROWS = 1000;
const MAX_FAILURE_ROWS = 500;

/** Reported for events written before a field existed, or by connectors that don't set it. */
const UNKNOWN_SUB_ACTION = 'unknown';
const UNCLASSIFIED_FAILURE = 'unclassified';
const NOT_REPORTED = 'none';

const SUB_ACTION_FIELD = 'kibana.action.execution.sub_action';
const FAILURE_CLASS_FIELD = 'kibana.action.execution.failure.class';
const FAILURE_STATUS_CODE_FIELD = 'kibana.action.execution.failure.status_code';
const FAILURE_NAME_FIELD = 'kibana.action.execution.failure.name';
const FAILURE_SOURCE_FIELD = 'kibana.action.execution.failure.source';

interface FailedFilterBucket {
  doc_count: number;
}

interface ExecutionFailuresAggregations {
  byConnector?: {
    actionSavedObjects?: {
      byTypeId?: {
        buckets?: Array<{
          key: string;
          events?: {
            bySubAction?: {
              buckets?: Array<{
                key: string;
                doc_count: number;
                failed?: FailedFilterBucket;
              }>;
            };
            failures?: {
              byReason?: {
                buckets?: Array<{ key: string[]; doc_count: number }>;
              };
            };
          };
        }>;
      };
    };
  };
}

export interface ExecutionFailuresPerDay {
  hasErrors: boolean;
  errorMessage?: string;
  bySubAction: SubActionExecutionsRow[];
  failures: ExecutionFailureRow[];
}

const byCountDesc = <T extends { count: number }>(a: T, b: T) => b.count - a.count;

/**
 * Counts the last day's executions per connector type and sub-action, and the failures per
 * why they failed. The failure fields are bounded when the event is written, so the rows stay
 * low-cardinality whatever a vendor answers.
 */
export async function getExecutionFailuresPerDay(
  esClient: ElasticsearchClient,
  eventLogIndex: string,
  logger: Logger
): Promise<ExecutionFailuresPerDay> {
  try {
    const { aggregations } = await esClient.search<unknown, ExecutionFailuresAggregations>({
      index: eventLogIndex,
      size: 0,
      query: {
        bool: {
          filter: [
            { term: { 'event.action': 'execute' } },
            { term: { 'event.provider': 'actions' } },
            { range: { '@timestamp': { gte: 'now-1d' } } },
          ],
        },
      },
      aggs: {
        byConnector: {
          nested: { path: 'kibana.saved_objects' },
          aggs: {
            actionSavedObjects: {
              filter: { term: { 'kibana.saved_objects.type': 'action' } },
              aggs: {
                byTypeId: {
                  terms: { field: 'kibana.saved_objects.type_id', size: MAX_CONNECTOR_TYPES },
                  aggs: {
                    events: {
                      reverse_nested: {},
                      aggs: {
                        bySubAction: {
                          terms: {
                            field: SUB_ACTION_FIELD,
                            size: MAX_SUB_ACTIONS_PER_TYPE,
                            missing: UNKNOWN_SUB_ACTION,
                          },
                          aggs: { failed: { filter: { term: { 'event.outcome': 'failure' } } } },
                        },
                        failures: {
                          filter: { term: { 'event.outcome': 'failure' } },
                          aggs: {
                            byReason: {
                              multi_terms: {
                                size: MAX_FAILURE_ROWS_PER_TYPE,
                                terms: [
                                  { field: SUB_ACTION_FIELD, missing: UNKNOWN_SUB_ACTION },
                                  { field: FAILURE_CLASS_FIELD, missing: UNCLASSIFIED_FAILURE },
                                  { field: FAILURE_STATUS_CODE_FIELD, missing: NOT_REPORTED },
                                  { field: FAILURE_NAME_FIELD, missing: NOT_REPORTED },
                                  { field: FAILURE_SOURCE_FIELD, missing: NOT_REPORTED },
                                ],
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const connectorBuckets = aggregations?.byConnector?.actionSavedObjects?.byTypeId?.buckets ?? [];

    const bySubAction = connectorBuckets
      .flatMap(({ key: connectorType, events }) =>
        (events?.bySubAction?.buckets ?? []).map(
          ({ key: subAction, doc_count: total, failed }): SubActionExecutionsRow => ({
            connector_type: connectorType,
            sub_action: subAction,
            total,
            failed: failed?.doc_count ?? 0,
          })
        )
      )
      .sort((a, b) => b.total - a.total)
      .slice(0, MAX_SUB_ACTION_ROWS);

    const failures = connectorBuckets
      .flatMap(({ key: connectorType, events }) =>
        (events?.failures?.byReason?.buckets ?? []).map(
          ({ key, doc_count: count }): ExecutionFailureRow => {
            const [subAction, failureClass, statusCode, errorName, errorSource] = key;
            return {
              connector_type: connectorType,
              sub_action: subAction,
              failure_class: failureClass,
              status_code: statusCode,
              error_name: errorName,
              error_source: errorSource,
              count,
            };
          }
        )
      )
      .sort(byCountDesc)
      .slice(0, MAX_FAILURE_ROWS);

    return { hasErrors: false, bySubAction, failures };
  } catch (err) {
    const errorMessage = parseAndLogError(err, `getExecutionFailuresPerDay`, logger);
    return { hasErrors: true, errorMessage, bySubAction: [], failures: [] };
  }
}
