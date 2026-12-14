/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, type SavedObjectsClientContract } from '@kbn/core/server';
import type {
  AlertingServerSetup as AlertingV2ServerSetup,
  RuleTemplateProvider,
} from '@kbn/alerting-v2-plugin/server';
import { ruleTemplateResponseSchema } from '@kbn/alerting-v2-schemas';
import { SearchAggregatedTransactionSetting } from '../../../common/aggregated_transactions';
import type { APMConfig } from '../..';
import { registerApmRuleTemplates } from './register_apm_rule_templates';

const CUSTOM_INDICES = {
  transaction: 'custom-traces-apm*, traces-*.otel-*',
  span: 'custom-traces-apm*, traces-*.otel-*',
  error: 'custom-logs-apm*, logs-*.otel-*',
  metric: 'custom-metrics-apm*, metrics-*.otel-*',
};

const createMockAlertingV2Setup = () => {
  let registeredProvider: RuleTemplateProvider | undefined;
  const alertingVTwo = {
    registerRuleTemplateProvider: jest.fn((provider: RuleTemplateProvider) => {
      registeredProvider = provider;
    }),
  } as unknown as AlertingV2ServerSetup;

  return {
    alertingVTwo,
    getProvider: () => registeredProvider!,
  };
};

describe('registerApmRuleTemplates', () => {
  const savedObjectsClient = {} as SavedObjectsClientContract;
  const getApmIndices = jest.fn().mockResolvedValue(CUSTOM_INDICES);

  beforeEach(() => {
    jest.clearAllMocks();
    getApmIndices.mockResolvedValue(CUSTOM_INDICES);
  });

  it('registers a provider that injects space-scoped APM indices and uses pre-aggregated metrics by default', async () => {
    const { alertingVTwo, getProvider } = createMockAlertingV2Setup();

    registerApmRuleTemplates({
      alertingVTwo,
      getApmIndices,
      apmConfig: {
        searchAggregatedTransactions: SearchAggregatedTransactionSetting.auto,
      } as APMConfig,
    });

    const provider = getProvider();
    expect(provider.id).toBe('apm');

    const templates = await provider.getTemplates({ savedObjectsClient });
    expect(getApmIndices).toHaveBeenCalledWith(savedObjectsClient);
    expect(templates).toHaveLength(6);

    for (const template of templates) {
      expect(() => ruleTemplateResponseSchema.parse(template)).not.toThrow();
    }

    const latency = templates.find((t) => t.id === 'apm-latency')!;
    expect(latency.rule.query.base).toContain('FROM custom-metrics-apm*, metrics-*.otel-*');
    expect(latency.rule.query.base).not.toContain('custom-traces-apm*');
    expect(latency.rule.query.base).toContain(
      'transaction.duration.histogram::exponential_histogram'
    );

    const failedRate = templates.find((t) => t.id === 'apm-failed-transaction-rate')!;
    expect(failedRate.rule.query.base).toContain('FROM custom-metrics-apm*, metrics-*.otel-*');
    expect(failedRate.rule.query.base).toContain(
      'COUNT(transaction.duration.histogram::exponential_histogram)'
    );

    const errorCount = templates.find((t) => t.id === 'apm-error-count')!;
    expect(errorCount.rule.query.base).toContain('FROM custom-logs-apm*, logs-*.otel-*');

    const adaptiveLatency = templates.find((t) => t.id === 'apm-adaptive-latency')!;
    expect(adaptiveLatency.rule.metadata.builder).toBeUndefined();
    expect(adaptiveLatency.rule.schedule).toEqual({ every: '1m', lookback: '7d' });
    expect(adaptiveLatency.rule.query.base).toContain('FROM custom-metrics-apm*, metrics-*.otel-*');
    expect(adaptiveLatency.rule.query.base).toContain('adaptive_threshold_ms');

    const depLatency = templates.find((t) => t.id === 'apm-dependency-latency')!;
    expect(depLatency.rule.metadata.builder).toEqual({ type: 'threshold' });
    expect(depLatency.rule.query.base).toContain('FROM custom-metrics-apm*, metrics-*.otel-*');
    expect(depLatency.rule.query.base).toContain('span.destination.service.response_time.sum.us');

    const depFailureRate = templates.find((t) => t.id === 'apm-dependency-failure-rate')!;
    expect(depFailureRate.rule.metadata.builder).toEqual({ type: 'threshold' });
    expect(depFailureRate.rule.query.base).toContain('FROM custom-metrics-apm*, metrics-*.otel-*');
    expect(depFailureRate.rule.query.base).toContain(
      'SUM(span.destination.service.response_time.count) WHERE event.outcome == "failure"'
    );
  });

  it('switches latency, adaptive latency, dependency and failed transaction rate templates to raw data when searchAggregatedTransactions is never', async () => {
    const { alertingVTwo, getProvider } = createMockAlertingV2Setup();

    registerApmRuleTemplates({
      alertingVTwo,
      getApmIndices,
      apmConfig: {
        searchAggregatedTransactions: SearchAggregatedTransactionSetting.never,
      } as APMConfig,
    });

    const templates = await getProvider().getTemplates({ savedObjectsClient });

    for (const template of templates) {
      expect(() => ruleTemplateResponseSchema.parse(template)).not.toThrow();
    }

    const latency = templates.find((t) => t.id === 'apm-latency')!;
    expect(latency.rule.query.base).toContain('FROM custom-traces-apm*, traces-*.otel-*');
    expect(latency.rule.query.base).not.toContain('custom-metrics-apm*');
    expect(latency.rule.query.base).toContain('PERCENTILE(transaction.duration.us, 95)');

    const adaptiveLatency = templates.find((t) => t.id === 'apm-adaptive-latency')!;
    expect(adaptiveLatency.rule.query.base).toContain('FROM custom-traces-apm*, traces-*.otel-*');
    expect(adaptiveLatency.rule.query.base).toContain('PERCENTILE(transaction.duration.us, 99)');
    expect(adaptiveLatency.rule.query.base).not.toContain('transaction.duration.histogram');

    const failedRate = templates.find((t) => t.id === 'apm-failed-transaction-rate')!;
    expect(failedRate.rule.query.base).toContain('FROM custom-traces-apm*, traces-*.otel-*');
    expect(failedRate.rule.query.base).not.toContain('transaction.duration.histogram');
    expect(failedRate.rule.query.base).toContain(
      'classic_failed = COUNT(*) WHERE processor.event == "transaction" AND event.outcome == "failure"'
    );

    const depLatency = templates.find((t) => t.id === 'apm-dependency-latency')!;
    expect(depLatency.rule.query.base).toContain('FROM custom-traces-apm*, traces-*.otel-*');
    expect(depLatency.rule.query.base).toContain('AVG(span.duration.us)');

    const depFailureRate = templates.find((t) => t.id === 'apm-dependency-failure-rate')!;
    expect(depFailureRate.rule.query.base).toContain('FROM custom-traces-apm*, traces-*.otel-*');
    expect(depFailureRate.rule.query.base).toContain(
      'classic_failed = COUNT(*) WHERE processor.event == "span" AND event.outcome == "failure"'
    );
  });

  it('returns an empty list silently when the caller lacks APM saved object privileges', async () => {
    const { alertingVTwo, getProvider } = createMockAlertingV2Setup();
    getApmIndices.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateForbiddenError(new Error('Forbidden'))
    );

    registerApmRuleTemplates({
      alertingVTwo,
      getApmIndices,
      apmConfig: {
        searchAggregatedTransactions: SearchAggregatedTransactionSetting.auto,
      } as APMConfig,
    });

    await expect(getProvider().getTemplates({ savedObjectsClient })).resolves.toEqual([]);
  });

  it('rethrows unexpected errors from getApmIndices', async () => {
    const { alertingVTwo, getProvider } = createMockAlertingV2Setup();
    getApmIndices.mockRejectedValue(new Error('Elasticsearch unavailable'));

    registerApmRuleTemplates({
      alertingVTwo,
      getApmIndices,
      apmConfig: {
        searchAggregatedTransactions: SearchAggregatedTransactionSetting.auto,
      } as APMConfig,
    });

    await expect(getProvider().getTemplates({ savedObjectsClient })).rejects.toThrow(
      'Elasticsearch unavailable'
    );
  });
});
