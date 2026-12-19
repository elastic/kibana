/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProcessorEvent } from '@kbn/observability-plugin/common';
import { kqlQuery, rangeQuery, termQuery, termsQuery } from '@kbn/observability-plugin/server';
import { keyBy } from 'lodash';
import type { Logger } from '@kbn/core/server';
import type { DependencySpan } from '@kbn/apm-api-shared';
import { asMutableArray } from '../../../common/utils/as_mutable_array';
import {
  AGENT_NAME,
  AT_TIMESTAMP,
  EVENT_OUTCOME,
  SERVICE_NAME,
  SPAN_DESTINATION_SERVICE_RESOURCE,
  SPAN_DURATION,
  SPAN_ID,
  SPAN_NAME,
  TRACE_ID,
  TRANSACTION_ID,
  TRANSACTION_NAME,
  TRANSACTION_TYPE,
} from '../../../common/es_fields/apm';
import type { Environment } from '../../../common/environment_rt';
import { EventOutcome } from '../../../common/event_outcome';
import { environmentQuery } from '../../../common/utils/environment_query';
import { maybe } from '../../../common/utils/maybe';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { compactMap } from '../../utils/compact_map';
import { createApmEventFieldsAccessor } from '../../utils/create_apm_event_fields_accessor';

const MAX_NUM_SPANS = 1000;
// Safety limits mirroring the service-map trace-id lookups (see fetch_exit_span_samples.ts) so a
// pathological query degrades to partial results instead of a hard 500 on the ES client timeout.
const TERMINATE_AFTER = 1_000_000;
const QUERY_TIMEOUT = '60s';
// A parent transaction can start slightly before the child span that falls inside the selected
// window, so the transaction lookup extends the range backwards to avoid dropping legitimate
// parents while still bounding the scan.
const TRANSACTION_LOOKBACK = 5 * 60 * 1000;

export async function getTopDependencySpans({
  apmEventClient,
  logger,
  dependencyName,
  spanName,
  start,
  end,
  environment,
  kuery,
  sampleRangeFrom,
  sampleRangeTo,
}: {
  apmEventClient: APMEventClient;
  logger: Logger;
  dependencyName: string;
  spanName: string;
  start: number;
  end: number;
  environment: Environment;
  kuery: string;
  sampleRangeFrom?: number;
  sampleRangeTo?: number;
}): Promise<DependencySpan[]> {
  const topDedsRequiredFields = asMutableArray([
    SPAN_ID,
    TRACE_ID,
    SPAN_NAME,
    SERVICE_NAME,
    AGENT_NAME,
    SPAN_DURATION,
    AT_TIMESTAMP,
  ] as const);
  // `event.outcome` is not guaranteed on OTel spans, so it is requested but not required.
  const topDedsFields = asMutableArray([...topDedsRequiredFields, EVENT_OUTCOME] as const);

  const spanHits = (
    await apmEventClient.search('get_top_dependency_spans', {
      apm: {
        events: [ProcessorEvent.span, ProcessorEvent.transaction],
      },
      track_total_hits: false,
      terminate_after: TERMINATE_AFTER,
      timeout: QUERY_TIMEOUT,
      size: MAX_NUM_SPANS,
      query: {
        bool: {
          filter: [
            ...rangeQuery(start, end),
            ...environmentQuery(environment),
            ...kqlQuery(kuery),
            ...termQuery(SPAN_DESTINATION_SERVICE_RESOURCE, dependencyName),
            ...termQuery(SPAN_NAME, spanName),
            ...((sampleRangeFrom ?? 0) >= 0 && (sampleRangeTo ?? 0) > 0
              ? [
                  {
                    range: {
                      [SPAN_DURATION]: {
                        gte: sampleRangeFrom,
                        lte: sampleRangeTo,
                      },
                    },
                  },
                ]
              : []),
          ],
        },
      },
      fields: topDedsFields,
    })
  ).hits.hits;

  // Span documents can be OTel-native or partial/legacy APM docs that do not always populate
  // every required field. Skipping a malformed hit keeps the whole request from failing with a 500.
  const spansAccessor = createApmEventFieldsAccessor({
    logger,
    operation: 'get_top_dependency_spans',
  });
  const spans = compactMap(spanHits, (hit) => spansAccessor.tryAccess(hit, topDedsRequiredFields));

  const traceIds = spans.map((span) => span[TRACE_ID]);

  const txRequiredFields = asMutableArray([
    TRACE_ID,
    TRANSACTION_ID,
    TRANSACTION_TYPE,
    TRANSACTION_NAME,
  ] as const);

  // Short-circuit when there are no spans: an empty `terms` query would scan every transaction
  // index for nothing.
  const transactionHits = traceIds.length
    ? (
        await apmEventClient.search('get_transactions_for_dependency_spans', {
          apm: {
            events: [ProcessorEvent.transaction],
          },
          track_total_hits: false,
          terminate_after: TERMINATE_AFTER,
          timeout: QUERY_TIMEOUT,
          size: traceIds.length,
          query: {
            bool: {
              // Bound the transaction lookup by the (slightly extended) time range. Without this
              // the search scans every transaction data stream and times out on wide ranges with
              // large `traces-*` datasets, returning a 500.
              filter: [
                ...rangeQuery(start - TRANSACTION_LOOKBACK, end),
                ...termsQuery(TRACE_ID, ...traceIds),
                { exists: { field: TRANSACTION_ID } },
              ],
            },
          },
          fields: txRequiredFields,
          sort: {
            '@timestamp': 'desc',
          },
        })
      ).hits.hits
    : [];

  const txAccessor = createApmEventFieldsAccessor({
    logger,
    operation: 'get_transactions_for_dependency_spans',
  });
  const transactions = compactMap(transactionHits, (hit) =>
    txAccessor.tryAccess(hit, txRequiredFields)
  );

  const transactionsByTraceId = keyBy(transactions, (transaction) => transaction[TRACE_ID]);

  return spans.map((span): DependencySpan => {
    const traceId = span[TRACE_ID];
    const transaction = maybe(transactionsByTraceId[traceId]);

    return {
      [AT_TIMESTAMP]: new Date(span[AT_TIMESTAMP]).getTime(),
      spanId: span[SPAN_ID],
      spanName: span[SPAN_NAME],
      serviceName: span[SERVICE_NAME],
      agentName: span[AGENT_NAME],
      duration: span[SPAN_DURATION],
      traceId,
      outcome: (span[EVENT_OUTCOME] || EventOutcome.unknown) as EventOutcome,
      transactionId: transaction?.[TRANSACTION_ID],
      transactionType: transaction?.[TRANSACTION_TYPE],
      transactionName: transaction?.[TRANSACTION_NAME],
    };
  });
}
