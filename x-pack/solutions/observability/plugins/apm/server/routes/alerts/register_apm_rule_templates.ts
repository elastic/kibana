/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, type SavedObjectsClientContract } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type { AlertingServerSetup as AlertingV2ServerSetup } from '@kbn/alerting-v2-plugin/server';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { recoveryStrategy } from '@kbn/alerting-v2-schemas';
import type { APMIndices } from '@kbn/apm-sources-access-plugin/server';
import { SearchAggregatedTransactionSetting } from '../../../common/aggregated_transactions';
import type { APMConfig } from '../..';

const PROVIDER_ID = 'apm';
const THRESHOLD_BUILDER_TYPE = 'threshold';
const DEFAULT_SCHEDULE = { every: '1m', lookback: '5m' };
const ADAPTIVE_SCHEDULE = { every: '1m', lookback: '7d' };
const DEFAULT_TIME_FIELD = '@timestamp';
const NULLIFY_UNMAPPED_HEADER = 'SET unmapped_fields = "nullify";';

const TRANSACTION_GROUP_BY = [
  'service.name',
  'service.environment',
  'transaction.type',
  'transaction.name',
];
const FAILED_RATE_GROUP_BY = ['service.name', 'service.environment', 'transaction.type'];
const SERVICE_GROUP_BY = ['service.name', 'service.environment'];
const DEPENDENCY_GROUP_BY = [
  'service.name',
  'service.environment',
  'span.destination.service.resource',
];

/** Splits comma-separated index patterns, deduplicates them in order, and formats for ES|QL FROM. */
const formatFromIndices = (...patternGroups: string[]): string => {
  const seen = new Set<string>();
  const patterns: string[] = [];

  for (const group of patternGroups) {
    for (const raw of group.split(',')) {
      const pattern = raw.trim();
      if (pattern && !seen.has(pattern)) {
        seen.add(pattern);
        patterns.push(pattern);
      }
    }
  }

  return patterns.join(', ');
};

export interface BuildApmRuleTemplatesParams {
  indices: APMIndices;
  useAggregatedTransactions: boolean;
}

/** Builds APM's alerting v2 rule templates using resolved APM app settings. */
export const buildApmRuleTemplates = ({
  indices,
  useAggregatedTransactions,
}: BuildApmRuleTemplatesParams): RuleTemplateResponse[] => {
  // Matches v1 APM rules: `searchAggregatedTransactions ? indices.metric : indices.transaction`
  // so pre-aggregated rules never scan raw trace shards (`traces-apm*`) on every run.
  const transactionFrom = formatFromIndices(
    useAggregatedTransactions ? indices.metric : indices.transaction
  );
  const dependencyFrom = formatFromIndices(
    useAggregatedTransactions ? indices.metric : indices.span
  );
  const errorFrom = formatFromIndices(indices.error);

  const transactionFilter = useAggregatedTransactions
    ? '(metricset.name == "transaction" AND metricset.interval == "1m") OR kind == "Server"'
    : 'processor.event == "transaction" OR kind == "Server"';

  const classicDurationExpr = useAggregatedTransactions
    ? 'transaction.duration.histogram::exponential_histogram'
    : 'transaction.duration.us';

  const classicLatencyStat = `classic_us = PERCENTILE(${classicDurationExpr}, 95)`;

  const classicFailedStat = useAggregatedTransactions
    ? 'classic_failed = COUNT(transaction.duration.histogram::exponential_histogram) WHERE event.outcome == "failure"'
    : 'classic_failed = COUNT(*) WHERE processor.event == "transaction" AND event.outcome == "failure"';

  const classicTotalStat = useAggregatedTransactions
    ? 'classic_total = COUNT(transaction.duration.histogram::exponential_histogram) WHERE event.outcome == "failure" OR event.outcome == "success"'
    : 'classic_total = COUNT(*) WHERE processor.event == "transaction" AND (event.outcome == "failure" OR event.outcome == "success")';

  const latencyBase = [
    NULLIFY_UNMAPPED_HEADER,
    `FROM ${transactionFrom}`,
    `| WHERE ${transactionFilter}`,
    `| STATS ${classicLatencyStat}, otel_ns = PERCENTILE(duration, 95) BY ${TRANSACTION_GROUP_BY.join(', ')}`,
    '| EVAL latency_ms = COALESCE(classic_us / 1000.0, otel_ns / 1000000.0)',
  ].join('\n');

  const adaptiveLatencyBase = [
    NULLIFY_UNMAPPED_HEADER,
    `FROM ${transactionFrom}`,
    `| WHERE ${transactionFilter}`,
    `| STATS current_classic_us = PERCENTILE(${classicDurationExpr}, 95) WHERE @timestamp >= NOW() - 5 minutes,`,
    '        current_otel_ns = PERCENTILE(duration, 95) WHERE @timestamp >= NOW() - 5 minutes,',
    `        baseline_classic_p99_us = PERCENTILE(${classicDurationExpr}, 99) WHERE @timestamp < NOW() - 5 minutes,`,
    `        baseline_classic_p75_us = PERCENTILE(${classicDurationExpr}, 75) WHERE @timestamp < NOW() - 5 minutes,`,
    `        baseline_classic_p25_us = PERCENTILE(${classicDurationExpr}, 25) WHERE @timestamp < NOW() - 5 minutes,`,
    '        baseline_otel_p99_ns = PERCENTILE(duration, 99) WHERE @timestamp < NOW() - 5 minutes,',
    '        baseline_otel_p75_ns = PERCENTILE(duration, 75) WHERE @timestamp < NOW() - 5 minutes,',
    '        baseline_otel_p25_ns = PERCENTILE(duration, 25) WHERE @timestamp < NOW() - 5 minutes,',
    `        baseline_points = COUNT(*) WHERE @timestamp < NOW() - 5 minutes BY ${FAILED_RATE_GROUP_BY.join(', ')}`,
    '| EVAL current_ms = COALESCE(current_classic_us / 1000.0, current_otel_ns / 1000000.0),',
    '       baseline_p99_ms = COALESCE(baseline_classic_p99_us / 1000.0, baseline_otel_p99_ns / 1000000.0),',
    '       baseline_iqr_ms = COALESCE((baseline_classic_p75_us - baseline_classic_p25_us) / 1000.0, (baseline_otel_p75_ns - baseline_otel_p25_ns) / 1000000.0)',
    '| EVAL adaptive_threshold_ms = CASE(baseline_points >= 60 AND baseline_p99_ms IS NOT NULL, baseline_p99_ms + 2.0 * COALESCE(baseline_iqr_ms, 0.0), 1000.0)',
    '| KEEP service.name, service.environment, transaction.type, current_ms, baseline_p99_ms, baseline_iqr_ms, adaptive_threshold_ms, baseline_points',
    '| WHERE current_ms IS NOT NULL',
  ].join('\n');

  const failedRateBase = [
    NULLIFY_UNMAPPED_HEADER,
    `FROM ${transactionFrom}`,
    `| WHERE ${transactionFilter}`,
    `| STATS ${classicFailedStat}, ${classicTotalStat}, otel_failed = COUNT(*) WHERE kind == "Server" AND status.code == "Error", otel_total = COUNT(*) WHERE kind == "Server" AND (status.code == "Error" OR status.code == "Ok") BY ${FAILED_RATE_GROUP_BY.join(', ')}`,
    '| EVAL failed_rate = (COALESCE(classic_failed, 0) + COALESCE(otel_failed, 0)) * 100.0 / (COALESCE(classic_total, 0) + COALESCE(otel_total, 0))',
  ].join('\n');

  const errorCountBase = [
    NULLIFY_UNMAPPED_HEADER,
    `FROM ${errorFrom}`,
    '| WHERE processor.event == "error" OR attributes.exception.type IS NOT NULL',
    `| STATS errors = COUNT(*) BY ${SERVICE_GROUP_BY.join(', ')}`,
  ].join('\n');

  const dependencyFilter = useAggregatedTransactions
    ? '(metricset.name == "service_destination" AND metricset.interval == "1m") OR kind == "Client"'
    : '(processor.event == "span" AND span.destination.service.resource IS NOT NULL) OR kind == "Client"';

  const dependencyLatencyBase = useAggregatedTransactions
    ? [
        NULLIFY_UNMAPPED_HEADER,
        `FROM ${dependencyFrom}`,
        `| WHERE ${dependencyFilter}`,
        `| STATS classic_sum_us = SUM(span.destination.service.response_time.sum.us), classic_count = SUM(span.destination.service.response_time.count), otel_ns = AVG(duration) WHERE kind == "Client" BY ${DEPENDENCY_GROUP_BY.join(', ')}`,
        '| EVAL latency_ms = COALESCE(classic_sum_us / (classic_count * 1000.0), otel_ns / 1000000.0)',
      ].join('\n')
    : [
        NULLIFY_UNMAPPED_HEADER,
        `FROM ${dependencyFrom}`,
        `| WHERE ${dependencyFilter}`,
        `| STATS classic_us = AVG(span.duration.us), otel_ns = AVG(duration) WHERE kind == "Client" BY ${DEPENDENCY_GROUP_BY.join(', ')}`,
        '| EVAL latency_ms = COALESCE(classic_us / 1000.0, otel_ns / 1000000.0)',
      ].join('\n');

  const dependencyClassicFailedStat = useAggregatedTransactions
    ? 'classic_failed = SUM(span.destination.service.response_time.count) WHERE event.outcome == "failure"'
    : 'classic_failed = COUNT(*) WHERE processor.event == "span" AND event.outcome == "failure"';

  const dependencyClassicTotalStat = useAggregatedTransactions
    ? 'classic_total = SUM(span.destination.service.response_time.count) WHERE event.outcome == "failure" OR event.outcome == "success"'
    : 'classic_total = COUNT(*) WHERE processor.event == "span" AND (event.outcome == "failure" OR event.outcome == "success")';

  const dependencyFailureRateBase = [
    NULLIFY_UNMAPPED_HEADER,
    `FROM ${dependencyFrom}`,
    `| WHERE ${dependencyFilter}`,
    `| STATS ${dependencyClassicFailedStat}, ${dependencyClassicTotalStat}, otel_failed = COUNT(*) WHERE kind == "Client" AND status.code == "Error", otel_total = COUNT(*) WHERE kind == "Client" AND (status.code == "Error" OR status.code == "Ok") BY ${DEPENDENCY_GROUP_BY.join(', ')}`,
    '| EVAL failed_rate = (COALESCE(classic_failed, 0) + COALESCE(otel_failed, 0)) * 100.0 / (COALESCE(classic_total, 0) + COALESCE(otel_total, 0))',
  ].join('\n');

  return [
    {
      id: 'apm-latency',
      engine: 'v2',
      rule: {
        kind: 'alert',
        enabled: true,
        metadata: {
          name: i18n.translate('xpack.apm.alertingV2.templates.latency.name', {
            defaultMessage: 'APM latency threshold',
          }),
          description: i18n.translate('xpack.apm.alertingV2.templates.latency.description', {
            defaultMessage: 'Transactions are taking longer than they should for a service.',
          }),
          tags: ['apm', 'latency', 'otel'],
          builder: { type: THRESHOLD_BUILDER_TYPE },
        },
        time_field: DEFAULT_TIME_FIELD,
        schedule: DEFAULT_SCHEDULE,
        query: {
          base: latencyBase,
          breach: { segment: 'WHERE latency_ms > 1000' },
        },
        recovery: {
          strategy: recoveryStrategy.condition,
          segment: 'WHERE latency_ms <= 1000',
        },
        no_data: { strategy: 'ignore' },
        grouping: { fields: TRANSACTION_GROUP_BY },
      },
    },
    {
      id: 'apm-failed-transaction-rate',
      engine: 'v2',
      rule: {
        kind: 'alert',
        enabled: true,
        metadata: {
          name: i18n.translate('xpack.apm.alertingV2.templates.failedTransactionRate.name', {
            defaultMessage: 'APM failed transaction rate',
          }),
          description: i18n.translate(
            'xpack.apm.alertingV2.templates.failedTransactionRate.description',
            {
              defaultMessage: 'A service is failing a share of its requests.',
            }
          ),
          tags: ['apm', 'availability', 'otel'],
          builder: { type: THRESHOLD_BUILDER_TYPE },
        },
        time_field: DEFAULT_TIME_FIELD,
        schedule: DEFAULT_SCHEDULE,
        query: {
          base: failedRateBase,
          breach: { segment: 'WHERE failed_rate > 5' },
        },
        recovery: {
          strategy: recoveryStrategy.condition,
          segment: 'WHERE failed_rate <= 5',
        },
        no_data: { strategy: 'ignore' },
        grouping: { fields: FAILED_RATE_GROUP_BY },
      },
    },
    {
      id: 'apm-error-count',
      engine: 'v2',
      rule: {
        kind: 'alert',
        enabled: true,
        metadata: {
          name: i18n.translate('xpack.apm.alertingV2.templates.errorCount.name', {
            defaultMessage: 'APM error count threshold',
          }),
          description: i18n.translate('xpack.apm.alertingV2.templates.errorCount.description', {
            defaultMessage: 'A service is reporting more errors than usual.',
          }),
          tags: ['apm', 'errors', 'otel'],
          builder: { type: THRESHOLD_BUILDER_TYPE },
        },
        time_field: DEFAULT_TIME_FIELD,
        schedule: DEFAULT_SCHEDULE,
        query: {
          base: errorCountBase,
          breach: { segment: 'WHERE errors > 25' },
        },
        recovery: {
          strategy: recoveryStrategy.condition,
          segment: 'WHERE errors <= 25',
        },
        no_data: { strategy: 'ignore' },
        grouping: { fields: SERVICE_GROUP_BY },
      },
    },
    {
      id: 'apm-adaptive-latency',
      engine: 'v2',
      rule: {
        kind: 'alert',
        enabled: true,
        metadata: {
          name: i18n.translate('xpack.apm.alertingV2.templates.adaptiveLatency.name', {
            defaultMessage: 'APM adaptive latency threshold',
          }),
          description: i18n.translate(
            'xpack.apm.alertingV2.templates.adaptiveLatency.description',
            {
              defaultMessage:
                'Service latency exceeds its 7-day baseline (p99 + 2x IQR), falling back to 1,000 ms for new services.',
            }
          ),
          tags: ['apm', 'latency', 'adaptive', 'otel'],
        },
        time_field: DEFAULT_TIME_FIELD,
        schedule: ADAPTIVE_SCHEDULE,
        state_transition: { pending: { count: 2 } },
        query: {
          base: adaptiveLatencyBase,
          breach: { segment: 'WHERE current_ms > adaptive_threshold_ms' },
        },
        recovery: {
          strategy: recoveryStrategy.condition,
          segment: 'WHERE current_ms <= adaptive_threshold_ms',
        },
        no_data: { strategy: 'ignore' },
        grouping: { fields: FAILED_RATE_GROUP_BY },
      },
    },
    {
      id: 'apm-dependency-latency',
      engine: 'v2',
      rule: {
        kind: 'alert',
        enabled: true,
        metadata: {
          name: i18n.translate('xpack.apm.alertingV2.templates.dependencyLatency.name', {
            defaultMessage: 'APM dependency latency threshold',
          }),
          description: i18n.translate(
            'xpack.apm.alertingV2.templates.dependencyLatency.description',
            {
              defaultMessage:
                'Calls to a downstream database, queue, or external API are taking longer than expected.',
            }
          ),
          tags: ['apm', 'dependencies', 'latency', 'otel'],
          builder: { type: THRESHOLD_BUILDER_TYPE },
        },
        time_field: DEFAULT_TIME_FIELD,
        schedule: DEFAULT_SCHEDULE,
        query: {
          base: dependencyLatencyBase,
          breach: { segment: 'WHERE latency_ms > 500' },
        },
        recovery: {
          strategy: recoveryStrategy.condition,
          segment: 'WHERE latency_ms <= 500',
        },
        no_data: { strategy: 'ignore' },
        grouping: { fields: DEPENDENCY_GROUP_BY },
      },
    },
    {
      id: 'apm-dependency-failure-rate',
      engine: 'v2',
      rule: {
        kind: 'alert',
        enabled: true,
        metadata: {
          name: i18n.translate('xpack.apm.alertingV2.templates.dependencyFailureRate.name', {
            defaultMessage: 'APM dependency failure rate',
          }),
          description: i18n.translate(
            'xpack.apm.alertingV2.templates.dependencyFailureRate.description',
            {
              defaultMessage:
                'A share of calls to a downstream database, queue, or external API are failing.',
            }
          ),
          tags: ['apm', 'dependencies', 'availability', 'otel'],
          builder: { type: THRESHOLD_BUILDER_TYPE },
        },
        time_field: DEFAULT_TIME_FIELD,
        schedule: DEFAULT_SCHEDULE,
        query: {
          base: dependencyFailureRateBase,
          breach: { segment: 'WHERE failed_rate > 5' },
        },
        recovery: {
          strategy: recoveryStrategy.condition,
          segment: 'WHERE failed_rate <= 5',
        },
        no_data: { strategy: 'ignore' },
        grouping: { fields: DEPENDENCY_GROUP_BY },
      },
    },
  ];
};

export interface RegisterApmRuleTemplatesDependencies {
  alertingVTwo: AlertingV2ServerSetup;
  getApmIndices: (soClient: SavedObjectsClientContract) => Promise<APMIndices>;
  apmConfig: APMConfig;
}

/** Registers APM's alerting v2 rule template provider using space-scoped APM settings. */
export const registerApmRuleTemplates = ({
  alertingVTwo,
  getApmIndices,
  apmConfig,
}: RegisterApmRuleTemplatesDependencies): void => {
  const useAggregatedTransactions =
    apmConfig.searchAggregatedTransactions !== SearchAggregatedTransactionSetting.never;

  alertingVTwo.registerRuleTemplateProvider({
    id: PROVIDER_ID,
    getTemplates: async ({ savedObjectsClient }) => {
      try {
        const indices = await getApmIndices(savedObjectsClient);
        return buildApmRuleTemplates({ indices, useAggregatedTransactions });
      } catch (error) {
        if (
          error instanceof Error &&
          (SavedObjectsErrorHelpers.isForbiddenError(error) ||
            SavedObjectsErrorHelpers.isNotAuthorizedError(error))
        ) {
          return [];
        }
        throw error;
      }
    },
  });
};
