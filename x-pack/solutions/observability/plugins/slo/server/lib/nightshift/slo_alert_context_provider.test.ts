/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  ALERT_ACTION_GROUP,
  ALERT_GROUP,
  ALERT_REASON,
  ALERT_RULE_NAME,
  ALERT_RULE_PARAMETERS,
  ALERT_START,
  SLO_BURN_RATE_RULE_TYPE_ID,
} from '@kbn/rule-data-utils';
import {
  SLO_ID_FIELD,
  SLO_INSTANCE_ID_FIELD,
  SLO_REVISION_FIELD,
} from '../../../common/burn_rate_rule/field_names';
import { Duration, DurationUnit } from '../../domain/models';
import { SLONotFound } from '../../errors';
import { createKQLCustomIndicator, createSLO } from '../../services/fixtures/slo';
import {
  createBurnRatesClientMock,
  createSLORepositoryMock,
  createSummaryClientMock,
} from '../../services/mocks';
import { createSloAlertContextProvider } from './slo_alert_context_provider';

const ALERT_START_DATE = '2026-12-07T14:17:00.000Z';

const createAlert = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  [SLO_ID_FIELD]: 'admin-console-availability',
  [SLO_REVISION_FIELD]: 1,
  [SLO_INSTANCE_ID_FIELD]: 'admin-console.prod.001',
  [ALERT_START]: ALERT_START_DATE,
  [ALERT_RULE_NAME]: 'Admin Console availability burn rate',
  [ALERT_ACTION_GROUP]: 'slo.burnRate.alert',
  [ALERT_REASON]: 'CRITICAL: The burn rate for the past 1h is 14.5 and for the past 5m is 50.',
  [ALERT_GROUP]: [{ field: 'host.name', value: 'admin-console.prod.001' }],
  [ALERT_RULE_PARAMETERS]: {
    sloId: 'admin-console-availability',
    windows: [
      {
        id: 'critical',
        actionGroup: 'slo.burnRate.alert',
        burnRateThreshold: 14.4,
        maxBurnRateThreshold: 50,
        longWindow: { value: 1, unit: 'h' },
        shortWindow: { value: 5, unit: 'm' },
      },
      {
        id: 'high',
        actionGroup: 'slo.burnRate.high',
        burnRateThreshold: 6,
        maxBurnRateThreshold: 50,
        longWindow: { value: 6, unit: 'h' },
        shortWindow: { value: 30, unit: 'm' },
      },
    ],
  },
  ...overrides,
});

const signal = new AbortController().signal;
const request = httpServerMock.createKibanaRequest();

const setup = () => {
  const repository = createSLORepositoryMock();
  const burnRatesClient = createBurnRatesClientMock();
  const summaryClient = createSummaryClientMock();
  const getClients = jest.fn().mockResolvedValue({ repository, burnRatesClient, summaryClient });
  const logger = loggerMock.create();
  const provider = createSloAlertContextProvider({ getClients, logger });

  repository.findById.mockResolvedValue(
    createSLO({
      id: 'admin-console-availability',
      name: 'Admin Console availability',
      revision: 1,
      objective: { target: 0.98 },
      groupBy: 'host.name',
      indicator: createKQLCustomIndicator({
        index: 'kbn-data-forge-fake_stack.admin-console-*',
        timestampField: '@timestamp',
        filter: '',
        good: 'http.response.status_code < 500',
        total: 'http.response.status_code : *',
      }),
    })
  );
  burnRatesClient.calculate.mockResolvedValue([
    { name: '0-long', burnRate: 14.5, sli: 0.71 },
    { name: '0-short', burnRate: 50, sli: 0 },
    { name: '1-long', burnRate: 2.8, sli: 0.944 },
    { name: '1-short', burnRate: 28.5, sli: 0.43 },
  ]);
  summaryClient.computeSummary.mockResolvedValue({
    groupings: {},
    meta: {},
    summary: {
      status: 'HEALTHY',
      sliValue: 0.9895,
      errorBudget: { initial: 0.02, consumed: 0.524, remaining: 0.476, isEstimated: false },
      fiveMinuteBurnRate: 0,
      oneHourBurnRate: 0,
      oneDayBurnRate: 0,
    },
    burnRateWindows: [],
  });

  return { provider, getClients, repository, burnRatesClient, summaryClient, logger };
};

describe('createSloAlertContextProvider', () => {
  it('serves the SLO burn rate rule type', () => {
    const { provider } = setup();

    expect(provider.ruleTypeIds).toEqual([SLO_BURN_RATE_RULE_TYPE_ID]);
  });

  it('computes the burn rates at the alert start, one long and one short lookback per window', async () => {
    const { provider, getClients, repository, burnRatesClient, summaryClient } = setup();

    const text = await provider.provide({
      alert: createAlert(),
      spaceId: 'default',
      request,
      signal,
    });

    expect(getClients).toHaveBeenCalledWith({ spaceId: 'default', request });
    expect(repository.findById).toHaveBeenCalledWith('admin-console-availability');
    expect(burnRatesClient.calculate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'admin-console-availability' }),
      'admin-console.prod.001',
      [
        { name: '0-long', duration: new Duration(1, DurationUnit.Hour) },
        { name: '0-short', duration: new Duration(5, DurationUnit.Minute) },
        { name: '1-long', duration: new Duration(6, DurationUnit.Hour) },
        { name: '1-short', duration: new Duration(30, DurationUnit.Minute) },
      ],
      undefined,
      { at: new Date(ALERT_START_DATE), signal }
    );
    expect(summaryClient.computeSummary).toHaveBeenCalledWith(
      expect.objectContaining({ instanceId: 'admin-console.prod.001' }),
      { signal }
    );
    expect(text).toContain(
      '    Critical (threshold 14.4): long 1h 14.5, short 5m 50, current action group\n'
    );
    expect(text).toContain('    High (threshold 6): long 6h 2.8, short 30m 28.5\n');
    expect(text).toContain('  rule: Admin Console availability burn rate (slo.rules.burnRate)');
  });

  it('builds the bad events evidence over the delayed fired long window, scoped to the instance', async () => {
    const { provider } = setup();

    const text = await provider.provide({
      alert: createAlert(),
      spaceId: 'default',
      request,
      signal,
    });

    // 3 minutes of delay: 1m fixed interval + 1m sync delay + 1m frequency.
    expect(text).toContain(
      '`@timestamp` >= TO_DATETIME("2026-12-07T13:14:00.000Z") AND `@timestamp` <= TO_DATETIME("2026-12-07T14:14:00.000Z")'
    );
    expect(text).toContain('`host.name` : "admin-console.prod.001"');
  });

  it('shows n/a for a window without data instead of its derived burn rate', async () => {
    const { provider, burnRatesClient } = setup();
    burnRatesClient.calculate.mockResolvedValue([
      { name: '0-long', burnRate: 100, sli: -1 },
      { name: '0-short', burnRate: 50, sli: 0 },
      { name: '1-long', burnRate: 2.8, sli: 0.944 },
      { name: '1-short', burnRate: 28.5, sli: 0.43 },
    ]);

    const text = await provider.provide({
      alert: createAlert(),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toContain(
      '    Critical (threshold 14.4): long 1h n/a, short 5m 50, current action group\n'
    );
    expect(text).not.toContain('long 1h 100');
  });

  it('reads the fired window from the reason when the alert is suppressed', async () => {
    const { provider } = setup();

    const text = await provider.provide({
      alert: createAlert({
        [ALERT_ACTION_GROUP]: 'slo.burnRate.suppressed',
        [ALERT_REASON]: 'SUPPRESSED - HIGH: The burn rate for the past 6h is 6.2.',
      }),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toContain(
      '    High (threshold 6): long 6h 2.8, short 30m 28.5, current action group\n'
    );
    expect(text).toContain('    Critical (threshold 14.4): long 1h 14.5, short 5m 50\n');
  });

  it('flags an SLO revision that changed since the alert', async () => {
    const { provider } = setup();

    const text = await provider.provide({
      alert: createAlert({ [SLO_REVISION_FIELD]: 0 }),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toContain('  revision: 1 (changed since the alert, which ran on revision 0)');
  });

  it('renders the SLO without burn rates when they cannot be computed', async () => {
    const { provider, burnRatesClient, logger } = setup();
    burnRatesClient.calculate.mockRejectedValue(new Error('search_phase_execution_exception'));

    const text = await provider.provide({
      alert: createAlert(),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toContain(
      '    Critical (threshold 14.4): long 1h n/a, short 5m n/a, current action group'
    );
    expect(text).toContain('  status: HEALTHY');
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not compute the burn rates for the SLO alert context: search_phase_execution_exception'
    );
  });

  it('renders the SLO without the summary when it cannot be computed', async () => {
    const { provider, summaryClient, logger } = setup();
    summaryClient.computeSummary.mockRejectedValue(new Error('index_not_found'));

    const text = await provider.provide({
      alert: createAlert(),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toContain('summary now: unavailable');
    expect(text).toContain('long 1h 14.5, short 5m 50');
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not compute the summary for the SLO alert context: index_not_found'
    );
  });

  it('returns undefined without an slo.id', async () => {
    const { provider, getClients } = setup();

    const text = await provider.provide({
      alert: createAlert({ [SLO_ID_FIELD]: undefined }),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toBeUndefined();
    expect(getClients).not.toHaveBeenCalled();
  });

  it('skips the Elasticsearch reads when the signal was aborted', async () => {
    const { provider, burnRatesClient, summaryClient } = setup();
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.provide({
        alert: createAlert(),
        spaceId: 'default',
        request,
        signal: controller.signal,
      })
    ).rejects.toThrow();

    expect(burnRatesClient.calculate).not.toHaveBeenCalled();
    expect(summaryClient.computeSummary).not.toHaveBeenCalled();
  });

  it('returns undefined when the SLO is not found', async () => {
    const { provider, repository, burnRatesClient } = setup();
    repository.findById.mockRejectedValue(new SLONotFound('SLO [x] not found'));

    const text = await provider.provide({
      alert: createAlert(),
      spaceId: 'default',
      request,
      signal,
    });

    expect(text).toBeUndefined();
    expect(burnRatesClient.calculate).not.toHaveBeenCalled();
  });
});
