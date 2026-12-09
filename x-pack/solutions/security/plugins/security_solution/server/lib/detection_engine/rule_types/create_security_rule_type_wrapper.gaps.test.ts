/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 } from 'uuid';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { docLinksServiceMock } from '@kbn/core/server/mocks';
import { QUERY_RULE_TYPE_ID } from '@kbn/securitysolution-rules';
import type { AlertingServerSetup } from '@kbn/alerting-plugin/server';
import { createDefaultAlertExecutorOptions } from '@kbn/rule-registry-plugin/server/utils/rule_executor.test_helpers';
import { DEFAULT_MAX_ALERTS } from '@kbn/alerting-plugin/server/config';

import { allowedExperimentalValues } from '../../../../common/experimental_features';
import { createSecurityRuleTypeWrapper } from './create_security_rule_type_wrapper';
import { createQueryAlertType } from './query/create_query_alert_type';
import { createRuleTypeMocks } from './__mocks__/rule_type';
import { createMockConfig } from '../routes/__mocks__';
import { createMockTelemetryEventsSender } from '../../telemetry/__mocks__';
import { ruleExecutionLogMock } from '../rule_monitoring/mocks';
import { getQueryRuleParams, getCompleteRuleMock } from '../rule_schema/mocks';
import type { QueryRuleParams } from '../rule_schema';
import { createMockEndpointAppContextService } from '../../../endpoint/mocks';
import { createSearchAfterReturnType } from './utils/utils';
import type { SecurityAlertType, SecurityExecutorOptions } from './types';

const mockGetIndexPatternMatches = jest.fn();
jest.mock('@kbn/data-views-plugin/server', () => ({
  ...jest.requireActual('@kbn/data-views-plugin/server'),
  IndexPatternsFetcher: jest.fn().mockImplementation(() => ({
    getIndexPatternMatches: mockGetIndexPatternMatches,
  })),
}));

jest.mock('./utils/utils', () => ({
  ...jest.requireActual('./utils/utils'),
  getExceptions: () => [],
  hasTimestampFields: jest.fn(async () => ({ foundNoIndices: false, warningMessage: undefined })),
  checkForFrozenIndices: jest.fn(async () => []),
}));

jest.mock('@kbn/alerting-plugin/server', () => ({
  ...jest.requireActual('@kbn/alerting-plugin/server'),
  shouldCreateAlertsInAllSpaces: jest.fn().mockReturnValue(false),
}));

jest.mock('./utils/get_list_client', () => ({
  getListClient: jest.fn().mockReturnValue({ listClient: jest.fn(), exceptionsClient: jest.fn() }),
}));

/**
 * Gap bookkeeping lives in the rule type wrapper, so it is the same for every rule type. These
 * tests drive the wrapper with a stubbed executor: each case states what the executor returned
 * for which execution tuple and what the wrapper recorded as a gap.
 */
describe('createSecurityRuleTypeWrapper gaps', () => {
  const INTERVAL = '5m';
  const INTERVAL_MS = 5 * 60 * 1000;

  const mocks = createRuleTypeMocks();
  const { dependencies, services } = mocks;
  const { actions, lists, logger, ruleDataClient } = dependencies;
  const mockedStatusLogger = ruleExecutionLogMock.forExecutors.create();

  type StubbedExecutor = jest.Mock<
    ReturnType<SecurityAlertType<QueryRuleParams, {}>['executor']>,
    [SecurityExecutorOptions<QueryRuleParams, {}>]
  >;
  let registeredExecutor: (options: unknown) => Promise<unknown>;
  let typeExecutor: StubbedExecutor;

  const alerting = {
    registerType: jest.fn(),
    getConfig: () => ({ run: { alerts: { max: DEFAULT_MAX_ALERTS } } }),
  } as unknown as AlertingServerSetup;

  const wrapper = createSecurityRuleTypeWrapper({
    actions,
    docLinks: docLinksServiceMock.createSetupContract(),
    lists,
    logger,
    config: createMockConfig(),
    ruleDataClient,
    ruleExecutionLoggerFactory: () => Promise.resolve(mockedStatusLogger),
    version: '8.3',
    experimentalFeatures: allowedExperimentalValues,
    publicBaseUrl: 'http://somekibanabaseurl.com',
    alerting,
    eventsTelemetry: createMockTelemetryEventsSender(true),
    licensing: licensingMock.createSetup(),
    scheduleNotificationResponseActionsService: () => null,
    endpointAppContextService: createMockEndpointAppContextService(),
    getEntityStore: jest.fn().mockResolvedValue({
      createCRUDClient: jest.fn().mockReturnValue({ listEntities: jest.fn() }),
    }),
    getRulesAuthz: jest.fn().mockResolvedValue({}),
  });

  // Every executor returns its state alongside the search result.
  const withState = (result: ReturnType<typeof createSearchAfterReturnType>) => ({
    ...result,
    state: {},
  });
  const success = () => withState(createSearchAfterReturnType({ success: true }));
  const searchFailed = (message = 'no_shard_available_action_exception') =>
    withState(createSearchAfterReturnType({ success: false, errors: [message] }));
  const partialShards = (message = 'shard not available') =>
    withState(
      createSearchAfterReturnType({ success: false, errors: [message], nonGapErrors: [message] })
    );
  const userError = (message = 'verification_exception: Unknown column [foo]') => ({
    ...withState(createSearchAfterReturnType({ success: false, errors: [message] })),
    userError: true,
  });

  const run = async ({
    previousStartedAt,
    lastEnabledAt,
    startedAtOverridden = false,
  }: {
    previousStartedAt?: Date;
    lastEnabledAt?: Date;
    startedAtOverridden?: boolean;
  } = {}) => {
    const params = getQueryRuleParams();
    const defaultOptions = createDefaultAlertExecutorOptions({
      params,
      alertId: v4(),
      state: {},
      logger,
    });
    return registeredExecutor({
      ...defaultOptions,
      rule: { ...defaultOptions.rule, schedule: { interval: INTERVAL }, lastEnabledAt },
      ...(previousStartedAt !== undefined ? { previousStartedAt } : {}),
      startedAtOverridden,
      runOpts: { completeRule: getCompleteRuleMock(params) },
      services,
    });
  };

  const getLoggedGaps = () =>
    mockedStatusLogger.logMetrics.mock.calls
      .map(([metrics]) => metrics)
      .filter((metrics) => metrics.gap_range != null)
      .map((metrics) => ({
        gte: Date.parse(metrics.gap_range!.gte),
        lte: Date.parse(metrics.gap_range!.lte),
        duration_s: metrics.gap_duration_s,
        reason: metrics.gap_reason,
      }));

  const expectNoGap = () => {
    expect(getLoggedGaps()).toEqual([]);
  };

  // Gap fill replays a slice at its end, so a recorded slice ends at the execution time.
  const expectEndsAtNow = (lte: number) => {
    expect(Math.abs(Date.now() - lte)).toBeLessThan(10 * 1000);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetIndexPatternMatches.mockResolvedValue({
      matchedIndexPatterns: ['some-index'],
      matchedIndices: ['some-index-1'],
    });
    typeExecutor = jest.fn();
    const wrapped = wrapper({
      ...createQueryAlertType({ id: QUERY_RULE_TYPE_ID, name: 'Custom Query Rule' }),
      executor: typeExecutor,
    } as SecurityAlertType<QueryRuleParams, {}>);
    registeredExecutor = wrapped.executor as (options: unknown) => Promise<unknown>;
  });

  describe('a run with no drift', () => {
    it('calls the executor once and records no gap when it succeeds', async () => {
      typeExecutor.mockResolvedValue(success());

      await run();

      expect(typeExecutor).toHaveBeenCalledTimes(1);
      expectNoGap();
    });

    it('records one interval ending at the execution time when the search failed, and still returns state', async () => {
      typeExecutor.mockResolvedValue(searchFailed());

      const result = await run();

      // The framework advances `previousStartedAt` because the run returned, so without the gap
      // the window would never be searched again.
      expect(result).toEqual(expect.objectContaining({ state: expect.any(Object) }));
      expect(mockedStatusLogger.error).toHaveBeenCalledWith(
        'no_shard_available_action_exception',
        expect.anything()
      );
      const [gap] = getLoggedGaps();
      expect(gap).toEqual(
        expect.objectContaining({ duration_s: 5 * 60, reason: { type: 'rule_did_not_run' } })
      );
      expect(gap.lte - gap.gte).toEqual(INTERVAL_MS);
      expectEndsAtNow(gap.lte);
    });

    it('records the gap when the executor throws', async () => {
      typeExecutor.mockRejectedValue(new Error('search_phase_execution_exception'));

      await run();

      expect(mockedStatusLogger.error).toHaveBeenCalledWith(
        'search_phase_execution_exception',
        expect.anything()
      );
      const [gap] = getLoggedGaps();
      expect(gap.lte - gap.gte).toEqual(INTERVAL_MS);
      expectEndsAtNow(gap.lte);
    });

    it('reports errors the executor tagged as not leaving the window uncovered without a gap', async () => {
      typeExecutor.mockResolvedValue(partialShards());

      await run();

      expect(mockedStatusLogger.error).toHaveBeenCalledWith(
        'shard not available',
        expect.anything()
      );
      expectNoGap();
    });

    it('records no gap for a user error', async () => {
      typeExecutor.mockResolvedValue(userError());

      await run();

      expect(mockedStatusLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('verification_exception'),
        expect.objectContaining({ userError: true })
      );
      expectNoGap();
    });

    it('records no gap and does not run the executor when no index matches', async () => {
      mockGetIndexPatternMatches.mockResolvedValue({
        matchedIndexPatterns: [],
        matchedIndices: [],
      });
      services.scopedClusterClient.asCurrentUser.indices.resolveIndex.mockResolvedValue({
        indices: [],
        aliases: [],
        data_streams: [],
      });

      await run();

      expect(typeExecutor).not.toHaveBeenCalled();
      expectNoGap();
    });

    it('records no gap for a failed backfill run', async () => {
      // A backfill run is the replay of a gap; the framework marks that gap as failed itself.
      typeExecutor.mockResolvedValue(searchFailed());

      await run({ startedAtOverridden: true });

      expect(mockedStatusLogger.error).toHaveBeenCalled();
      expectNoGap();
    });
  });

  describe('a run after the rule drifted', () => {
    // Off the 5-minute grid on purpose, so a merged gap has to move its start.
    const previousStartedAt = () => new Date(Date.now() - 60 * 60 * 1000 - 90 * 1000);

    it('runs one executor call per catch-up tuple and records the drift gap as a warning', async () => {
      typeExecutor.mockResolvedValue(success());
      const previous = previousStartedAt();

      await run({ previousStartedAt: previous });

      expect(typeExecutor.mock.calls.length).toBeGreaterThan(1);
      expect(mockedStatusLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'were not queried between this rule execution and the last execution'
        )
      );
      expect(mockedStatusLogger.error).not.toHaveBeenCalled();
      const [gap] = getLoggedGaps();
      expect(gap.gte).toEqual(previous.getTime());
      expect(gap.reason).toEqual({ type: 'rule_did_not_run' });
    });

    it('merges the slices of failed catch-up tuples into the drift gap, one gap per run', async () => {
      // Second tuple fails, the others succeed.
      typeExecutor
        .mockResolvedValue(success())
        .mockResolvedValueOnce(success())
        .mockResolvedValueOnce(searchFailed('cluster_block_exception'));
      const previous = previousStartedAt();

      await run({ previousStartedAt: previous });

      const gaps = getLoggedGaps();
      // The drift gap is logged first, the merged gap last; the framework keeps the last one.
      const merged = gaps[gaps.length - 1];
      expect(merged.gte).toBeLessThanOrEqual(previous.getTime());
      expect(previous.getTime() - merged.gte).toBeLessThan(INTERVAL_MS);
      expect(merged.reason).toEqual({ type: 'rule_did_not_run' });
      // The failed slice ends at its own execution time, which is on this run's interval grid.
      expect((merged.lte - merged.gte) % INTERVAL_MS).toEqual(0);
      expect(merged.lte).toBeLessThanOrEqual(Date.now());
    });

    it('keeps the `rule_disabled` reason when a catch-up tuple also fails', async () => {
      typeExecutor.mockResolvedValue(searchFailed());
      const previous = previousStartedAt();

      await run({ previousStartedAt: previous, lastEnabledAt: new Date(Date.now() - 60 * 1000) });

      const gaps = getLoggedGaps();
      expect(gaps[gaps.length - 1].reason).toEqual({ type: 'rule_disabled' });
    });
  });
});
