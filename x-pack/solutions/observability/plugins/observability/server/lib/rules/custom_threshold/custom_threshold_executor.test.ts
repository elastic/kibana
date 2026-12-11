/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleExecutorServicesMock } from '@kbn/alerting-plugin/server/mocks';
import { alertsMock } from '@kbn/alerting-plugin/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { searchSourceCommonMock } from '@kbn/data-plugin/common/search/search_source/mocks';
import type { ISearchSource } from '@kbn/data-plugin/common';
import { ALERT_GROUP, ALERT_GROUPING, ALERT_RULE_PARAMETERS } from '@kbn/rule-data-utils';
import {
  getErrorSource,
  TaskErrorSource,
} from '@kbn/task-manager-plugin/server/task_running/errors';
import { createCustomThresholdExecutor } from './custom_threshold_executor';
import { FIRED_ACTION, WARNING_ACTION, NO_DATA_ACTION } from './constants';
import type { Evaluation } from './lib/evaluate_rule';
import type { LogMeta, Logger } from '@kbn/logging';
import { DEFAULT_FLAPPING_SETTINGS } from '@kbn/alerting-plugin/common';
import { COMPARATORS } from '@kbn/alerting-comparators';
import type {
  CustomMetricExpressionParams,
  CustomThresholdExpressionMetric,
} from '../../../../common/custom_threshold_rule/types';
import { Aggregators } from '../../../../common/custom_threshold_rule/types';
import { getViewInAppUrl } from '../../../../common/custom_threshold_rule/get_view_in_app_url';
import { asSpaceId, DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

jest.mock('./lib/evaluate_rule', () => ({ evaluateRule: jest.fn() }));
jest.mock('../../../../common/custom_threshold_rule/get_view_in_app_url', () => ({
  getViewInAppUrl: jest.fn().mockReturnValue('mockedViewInApp'),
}));

type TestRuleState = Record<string, unknown> & {
  aRuleStateKey: string;
  groups: string[];
  groupBy?: string | string[];
};

const initialRuleState: TestRuleState = {
  aRuleStateKey: 'INITIAL_RULE_STATE_VALUE',
  groups: [],
};

const fakeLogger = <Meta extends LogMeta = LogMeta>(msg: string, meta?: Meta) => {};
const MOCKED_SPACE_ID = asSpaceId('mocked-space-id');

const logger = {
  trace: fakeLogger,
  debug: fakeLogger,
  info: fakeLogger,
  warn: fakeLogger,
  error: fakeLogger,
  fatal: fakeLogger,
  log: () => void 0,
  get: () => logger,
} as unknown as Logger;

const STARTED_AT_MOCK_DATE = new Date();

const mockQuery = 'mockQuery';
const mockOptions = {
  executionId: '',
  startedAtOverridden: false,
  startedAt: STARTED_AT_MOCK_DATE,
  previousStartedAt: null,
  params: {
    searchConfiguration: {
      index: 'valid-index-name',
      query: {
        query: mockQuery,
        language: 'kuery',
      },
    },
    alertOnNoData: true,
  },
  state: {
    wrapped: initialRuleState,
    trackedAlerts: {
      TEST_ALERT_0: {
        alertId: 'TEST_ALERT_0',
        alertUuid: 'TEST_ALERT_0_UUID',
        started: '2020-01-01T12:00:00.000Z',
        flappingHistory: [],
        flapping: false,
        pendingRecoveredCount: 0,
      },
      TEST_ALERT_1: {
        alertId: 'TEST_ALERT_1',
        alertUuid: 'TEST_ALERT_1_UUID',
        started: '2020-01-02T12:00:00.000Z',
        flappingHistory: [],
        flapping: false,
        pendingRecoveredCount: 0,
      },
    },
    trackedAlertsRecovered: {},
  },
  spaceId: MOCKED_SPACE_ID,
  rule: {
    id: '',
    name: '',
    tags: [],
    consumer: '',
    enabled: true,
    schedule: {
      interval: '1h',
    },
    actions: [],
    createdBy: null,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    throttle: null,
    notifyWhen: null,
    producer: '',
    revision: 0,
    ruleTypeId: '',
    ruleTypeName: '',
    muteAll: false,
    snoozeSchedule: [],
  },
  logger,
  flappingSettings: DEFAULT_FLAPPING_SETTINGS,
  getTimeRange: () => {
    const date = STARTED_AT_MOCK_DATE.toISOString();
    return { dateStart: date, dateEnd: date };
  },
  isServerless: false,
};

const mockTimeRange = { start: Date.now() - 60000, end: Date.now() };
const setEvaluationResults = (response: Array<Record<string, Evaluation>>) => {
  return jest
    .requireMock('./lib/evaluate_rule')
    .evaluateRule.mockImplementation(() =>
      response.map((evaluations) => ({ evaluations, timeRange: mockTimeRange }))
    );
};

const mockLibs: any = {
  basePath: {
    publicBaseUrl: 'http://localhost:5601',
    prepend: (path: string) => path,
  },
  logger,
  config: {
    customThresholdRule: {
      groupByPageSize: 10_000,
    },
  },
  locators: {},
};

const executor = createCustomThresholdExecutor(mockLibs);

const mockedIndex = {
  id: 'c34a7c79-a88b-4b4a-ad19-72f6d24104e4',
  title: 'metrics-fake_hosts',
  name: 'mockedDataViewName',
  fieldFormatMap: {},
  typeMeta: {},
  timeFieldName: '@timestamp',
};
const mockedDataView = {
  getIndexPattern: () => 'mockedIndexPattern',
  getName: () => 'mockedDataViewName',
  getRuntimeMappings: () => undefined,
  ...mockedIndex,
};
const mockedSearchSource = {
  getField: jest.fn(() => mockedDataView),
} as any as ISearchSource;
let services: RuleExecutorServicesMock;

interface ReportedAlert {
  id: string;
  actionGroup: string;
  payload: object;
  context?: {
    group: string;
    reason: string;
    tags: string[];
  };
}

const alerts = new Map<string, ReportedAlert[]>();

const setup = () => {
  const alertsServices = alertsMock.createRuleExecutorServices();

  services = {
    ...alertsServices,
    getSearchSourceClient: jest.fn().mockResolvedValue({
      ...searchSourceCommonMock,
      createLazy: jest.fn(() => Promise.resolve(mockedSearchSource)),
    }),
  };

  services.alertsClient.report.mockImplementation((params: any) => {
    alerts.set(params.id, [
      {
        id: params.id,
        actionGroup: params.actionGroup,
        payload: params.payload,
      },
    ]);

    return {
      uuid: `uuid-${params.id}`,
      start: new Date().toISOString(),
      alertDoc: {},
    };
  });

  services.alertsClient.setAlertData.mockImplementation((params: any) => {
    const alertsList = alerts.get(params.id);
    if (alertsList && alertsList.length > 0) {
      const lastAlert = alertsList[alertsList.length - 1];
      lastAlert.context = params.context;
    }
  });

  services.savedObjectsClient.get.mockImplementation(async (type: string, sourceId: string) => {
    if (sourceId === 'alternate')
      return {
        id: 'alternate',
        attributes: { metricAlias: 'alternatebeat-*' },
        type,
        references: [],
      };
    if (sourceId === 'empty-response')
      return {
        id: 'empty',
        attributes: { metricAlias: 'empty-response' },
        type,
        references: [],
      };
    return { id: 'default', attributes: { metricAlias: 'metricbeat-*' }, type, references: [] };
  });
};

describe('The custom threshold alert type', () => {
  describe('with average aggregation', () => {
    setup();

    describe('check error scenarios', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold,
              },
            ],
          },
        });
      const setResults = (
        comparator: COMPARATORS,
        threshold: number[],
        shouldFire: boolean = false,
        isNoData: boolean = false
      ) =>
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator,
              threshold,
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire,
              shouldWarn: false,
              isNoData,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
      test('should throw user error if data view is not found', async () => {
        searchSourceCommonMock.createLazy.mockImplementationOnce(() => {
          throw SavedObjectsErrorHelpers.createGenericNotFoundError('index-pattern', 'abc');
        });

        try {
          setResults(COMPARATORS.GREATER_THAN, [0.75], true);
          await execute(COMPARATORS.GREATER_THAN, [0.75]);
        } catch (err) {
          expect(getErrorSource(err)).toBe(TaskErrorSource.USER);
          expect(err.message).toBe('Saved object [index-pattern/abc] not found');
        }
      });
    });

    describe('querying the entire infrastructure', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold,
              },
            ],
          },
        });
      const setResults = (
        comparator: COMPARATORS,
        threshold: number[],
        shouldFire: boolean = false,
        isNoData: boolean = false
      ) =>
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator,
              threshold,
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire,
              shouldWarn: false,
              isNoData,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
      test('alerts as expected with the > comparator', async () => {
        setResults(COMPARATORS.GREATER_THAN, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN, [1.5], false);
        await execute(COMPARATORS.GREATER_THAN, [1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the < comparator', async () => {
        setResults(COMPARATORS.LESS_THAN, [1.5], true);
        await execute(COMPARATORS.LESS_THAN, [1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN, [0.75], false);
        await execute(COMPARATORS.LESS_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the >= comparator', async () => {
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], true);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.5], false);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the <= comparator', async () => {
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [1.5], true);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0], true);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [0.75], false);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the between comparator', async () => {
        setResults(COMPARATORS.BETWEEN, [0, 1.5], true);
        await execute(COMPARATORS.BETWEEN, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN, [0, 0.75], false);
        await execute(COMPARATORS.BETWEEN, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the not between comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN, [0, 0.75], true);
        await execute(COMPARATORS.NOT_BETWEEN, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.NOT_BETWEEN, [0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the between (inclusive) comparator', async () => {
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0, 1.5], true);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0, 0.75], false);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected on both boundaries with the between (inclusive) comparator', async () => {
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [1.0, 1.5], true);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [1.0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0.5, 1.0], true);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0.5, 1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
      });
      test('alerts as expected with the not between (inclusive) comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 0.75], true);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('does not alert on both boundaries with the not between (inclusive) comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [1.0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [1.0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0.5, 1.0], false);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0.5, 1.0]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('reports expected values to the action context', async () => {
        setResults(COMPARATORS.GREATER_THAN, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        const reportedAlert = getLastReportedAlert(instanceID);
        expect(reportedAlert?.context?.group).toBeUndefined();
        expect(reportedAlert?.context?.reason).toBe(
          'Average test.metric.1 is 1, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName)'
        );
      });
    });

    describe('querying the entire infrastructure with warning threshold', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = () =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [9.999],
                warningComparator: COMPARATORS.GREATER_THAN,
                warningThreshold: [2.49],
              },
            ],
          },
        });

      const setResults = ({
        currentValue = 7.59,
        shouldWarn = false,
      }: {
        currentValue?: number;
        shouldWarn?: boolean;
      }) =>
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [9.999],
              warningComparator: COMPARATORS.GREATER_THAN,
              warningThreshold: [2.49],
              currentValue,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);

      test('warns as expected with the > comparator', async () => {
        setResults({ currentValue: 2.5, shouldWarn: true });
        await execute();
        expect(getLastReportedAlert(instanceID)).toHaveWarningAction();

        setResults({ currentValue: 1.23, shouldWarn: false });
        await execute();
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });

      test('writes kibana.alert.severity: warning and the warning-threshold reason', async () => {
        setResults({ currentValue: 2.5, shouldWarn: true });
        await execute();
        const reportedAlert = getLastReportedAlert(instanceID);
        expect(reportedAlert?.actionGroup).toBe(WARNING_ACTION.id);
        expect(reportedAlert?.payload).toMatchObject({ 'kibana.alert.severity': 'warning' });
        expect(reportedAlert?.context?.reason).toBe(
          'Average test.metric.1 is 2.5, above the threshold of 2.49. (duration: 1 min, data view: mockedDataViewName)'
        );
      });
    });

    describe('querying with a groupBy parameter', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        groupBy: string[] = ['groupByField'],
        metrics?: CustomThresholdExpressionMetric[],
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdNonCountCriterion.metrics,
              },
            ],
          },
          state: state ?? mockOptions.state.wrapped,
        });
      const instanceIdA = 'a';
      const instanceIdB = 'b';
      test('sends an alert when all groups pass the threshold', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
      });
      test('sends an alert when only some groups pass the threshold', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1.5],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1.5],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.LESS_THAN, [1.5]);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
      });
      test('sends no alert when no groups pass the threshold', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [5],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [5],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [5]);
        expect(getLastReportedAlert(instanceIdA)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
      });
      test('reports group values to the action context', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceIdA)?.context?.group).toEqual([
          { field: 'groupByField', value: 'a' },
        ]);
        expect(getLastReportedAlert(instanceIdB)?.context?.group).toEqual([
          { field: 'groupByField', value: 'b' },
        ]);
      });
      test('persists previous groups that go missing, until the groupBy param changes', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
            },
          },
        ]);
        const { state: stateResult1 } = await execute(
          COMPARATORS.GREATER_THAN,
          [0.75],
          ['groupByField'],
          [
            {
              aggType: Aggregators.AVERAGE,
              name: 'A',
              field: 'test.metric.2',
            },
          ]
        );
        expect(stateResult1.missingGroups).toEqual(expect.arrayContaining([]));
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'c' },
            },
          },
        ]);
        const { state: stateResult2 } = await execute(
          COMPARATORS.GREATER_THAN,
          [0.75],
          ['groupByField'],
          [
            {
              aggType: Aggregators.AVERAGE,
              name: 'A',
              field: 'test.metric.1',
            },
          ],
          stateResult1
        );
        expect(stateResult2.missingGroups).toEqual(
          expect.arrayContaining([{ key: 'c', bucketKey: { groupBy0: 'c' } }])
        );
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
          },
        ]);
        const { state: stateResult3 } = await execute(
          COMPARATORS.GREATER_THAN,
          [0.75],
          ['groupByField', 'groupByField-else'],
          [
            {
              aggType: Aggregators.AVERAGE,
              name: 'A',
              field: 'test.metric.2',
            },
          ],
          stateResult2
        );
        expect(stateResult3.missingGroups).toEqual(expect.arrayContaining([]));
      });

      const executeWithFilter = (
        comparator: COMPARATORS,
        threshold: number[],
        filterQuery: string,
        metrics?: any,
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy: ['groupByField'],
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdNonCountCriterion.metrics,
              },
            ],
            searchConfiguration: {
              index: 'valid-index-name',
              query: {
                query: filterQuery,
                language: 'kuery',
              },
            },
          },
          state: state ?? mockOptions.state.wrapped,
        });
      test('persists previous groups that go missing, until the filterQuery param changes', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
            },
          },
        ]);
        const { state: stateResult1 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.2'
        );
        expect(stateResult1.missingGroups).toEqual(expect.arrayContaining([]));
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'c' },
            },
          },
        ]);
        const { state: stateResult2 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.1',
          stateResult1
        );
        expect(stateResult2.missingGroups).toEqual(
          expect.arrayContaining([{ key: 'c', bucketKey: { groupBy0: 'c' } }])
        );
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
          },
        ]);
        const { state: stateResult3 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'different' }),
          [
            {
              aggType: Aggregators.AVERAGE,
              name: 'A',
              field: 'test.metric.1',
            },
          ],
          stateResult2
        );
        expect(stateResult3.missingGroups).toEqual(expect.arrayContaining([]));
      });
      test('should remove a group from previous missing groups if the related alert is untracked', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
            },
          },
        ]);
        const { state: stateResult1 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.2'
        );
        expect(stateResult1.missingGroups).toEqual(expect.arrayContaining([]));
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'c' },
            },
          },
        ]);
        const { state: stateResult2 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.1',
          stateResult1
        );
        expect(stateResult2.missingGroups).toEqual(
          expect.arrayContaining([
            { key: 'b', bucketKey: { groupBy0: 'b' } },
            { key: 'c', bucketKey: { groupBy0: 'c' } },
          ])
        );
        const mockedEvaluateRule = setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'b' },
            },
          },
        ]);
        // Consider c as untracked
        services.alertsClient.isTrackedAlert.mockImplementation((id: string) => id !== 'c');
        const { state: stateResult3 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.1',
          stateResult2
        );
        expect(stateResult3.missingGroups).toEqual([{ key: 'b', bucketKey: { groupBy0: 'b' } }]);
        expect(mockedEvaluateRule.mock.calls[2][12]).toEqual([
          { bucketKey: { groupBy0: 'b' }, key: 'b' },
        ]);
      });
    });

    describe('querying with a groupBy parameter host.name and rule tags', () => {
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        groupBy: string[] = ['host.name'],
        metrics?: any,
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdNonCountCriterion.metrics,
              },
            ],
          },
          state: state ?? mockOptions.state.wrapped,
          rule: {
            ...mockOptions.rule,
            tags: ['ruleTag1', 'ruleTag2'],
          },
        });
      const instanceIdA = 'host-01';
      const instanceIdB = 'host-02';

      test('rule tags and source tags are combined in alert context', async () => {
        setEvaluationResults([
          {
            'host-01': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'host-01' },
              flattenGrouping: { 'host.name': 'host-01' },
              context: {
                tags: ['host-01_tag1', 'host-01_tag2'],
              },
            },
            'host-02': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'host-02' },
              flattenGrouping: { 'host.name': 'host-02' },
              context: {
                tags: ['host-02_tag1', 'host-02_tag2'],
              },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);

        const reportedAlertInstanceIdA = getLastReportedAlert(instanceIdA);
        const reportedAlertInstanceIdB = getLastReportedAlert(instanceIdB);
        expect(reportedAlertInstanceIdA?.context?.tags).toStrictEqual([
          'host-01_tag1',
          'host-01_tag2',
          'ruleTag1',
          'ruleTag2',
        ]);
        // Payload should include group field (i.e. 'host.name': 'host-01')
        expect(reportedAlertInstanceIdA?.payload).toStrictEqual({
          'kibana.alert.severity': 'critical',
          'host.name': 'host-01',
          'kibana.alert.evaluation.threshold': [0.75],
          'kibana.alert.evaluation.time_range': expect.any(Object),
          'kibana.alert.evaluation.values': [1],
          'kibana.alert.group': [
            {
              field: 'host.name',
              value: 'host-01',
            },
          ],
          'kibana.alert.grouping': {
            host: { name: 'host-01' },
          },
          'kibana.alert.reason':
            'Average test.metric.1 is 1, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName, group: host-01)',
          tags: ['host-01_tag1', 'host-01_tag2', 'ruleTag1', 'ruleTag2'],
        });
        expect(reportedAlertInstanceIdB?.context?.tags).toStrictEqual([
          'host-02_tag1',
          'host-02_tag2',
          'ruleTag1',
          'ruleTag2',
        ]);
        // Payload should include group field (i.e. 'host.name': 'host-02')
        expect(reportedAlertInstanceIdB?.payload).toStrictEqual({
          'kibana.alert.severity': 'critical',
          'host.name': 'host-02',
          'kibana.alert.evaluation.threshold': [0.75],
          'kibana.alert.evaluation.time_range': expect.any(Object),
          'kibana.alert.evaluation.values': [3],
          'kibana.alert.group': [
            {
              field: 'host.name',
              value: 'host-02',
            },
          ],
          'kibana.alert.grouping': {
            host: { name: 'host-02' },
          },
          'kibana.alert.reason':
            'Average test.metric.1 is 3, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName, group: host-02)',
          tags: ['host-02_tag1', 'host-02_tag2', 'ruleTag1', 'ruleTag2'],
        });
      });

      test('when source tags is a string, it is treated as a single tag', async () => {
        setEvaluationResults([
          {
            'host-01': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'host-01' },
              flattenGrouping: { 'host.name': 'host-01' },
              context: {
                tags: 'host-01_tag1',
              },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);

        const reportedAlert = getLastReportedAlert(instanceIdA);
        expect(reportedAlert?.context?.tags).toStrictEqual([
          'host-01_tag1',
          'ruleTag1',
          'ruleTag2',
        ]);
      });
    });

    describe('querying without a groupBy parameter and rule tags', () => {
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        groupBy: string = '',
        metrics?: any,
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdNonCountCriterion.metrics,
              },
            ],
          },
          state: state ?? mockOptions.state.wrapped,
          rule: {
            ...mockOptions.rule,
            tags: ['ruleTag1', 'ruleTag2'],
          },
        });

      test('rule tags are added in alert context', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);

        const instanceID = '*';
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)?.context?.tags).toStrictEqual([
          'ruleTag1',
          'ruleTag2',
        ]);
      });
    });

    describe('querying with multiple criteria', () => {
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        thresholdA: number[],
        thresholdB: number[],
        groupBy: string = '',
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            groupBy,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold: thresholdA,
              },
              {
                ...customThresholdNonCountCriterion,
                comparator,
                threshold: thresholdB,
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.2',
                  },
                ],
              },
            ],
          },
        });
      test('sends an alert when all criteria cross the threshold', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        const instanceID = '*';
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], [3.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
      });
      test('sends no alert when some, but not all, criteria cross the threshold', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.LESS_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
          {},
        ]);
        const instanceID = '*';
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0], [2.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts only on groups that meet all criteria when querying with a groupBy parameter', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        const instanceIdA = 'a';
        const instanceIdB = 'b';
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], [3.0], 'groupByField');
        const reportedAlertInstanceIdA = getLastReportedAlert(instanceIdA);
        const reportedAlertInstanceIdB = getLastReportedAlert(instanceIdB);
        expect(reportedAlertInstanceIdA).toHaveAlertAction();
        // Payload should not include group field (i.e. groupByField)
        expect(reportedAlertInstanceIdA?.payload).toEqual({
          'kibana.alert.severity': 'critical',
          'kibana.alert.evaluation.threshold': [1, 3],
          'kibana.alert.evaluation.time_range': expect.any(Object),
          'kibana.alert.evaluation.values': [1, 3],
          'kibana.alert.group': [
            {
              field: 'groupByField',
              value: 'a',
            },
          ],
          'kibana.alert.grouping': {
            groupByField: 'a',
          },
          'kibana.alert.reason':
            'Average test.metric.1 is 1, above or equal the threshold of 1; Average test.metric.2 is 3, above or equal the threshold of 3. (duration: 1 min, data view: mockedDataViewName, group: a)',
          tags: [],
        });
        expect(reportedAlertInstanceIdB).toBe(undefined);
      });
      test('sends all criteria to the action context', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        const instanceID = '*';
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], [3.0]);
        const reportedAlert = getLastReportedAlert(instanceID);
        const reasons = reportedAlert?.context?.reason;
        expect(reasons).toBe(
          'Average test.metric.1 is 1, above or equal the threshold of 1; Average test.metric.2 is 3, above or equal the threshold of 3. (duration: 1 min, data view: mockedDataViewName)'
        );
      });
    });

    describe('with a group that only appears in a later condition', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        clearInstances();
      });
      afterAll(() => clearInstances());
      const execute = (noDataBehavior: 'recover' | 'alertOnNoData') =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId: 'default',
            groupBy: 'host.name',
            noDataBehavior,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0.9],
              },
              {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0.5],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.2',
                  },
                ],
              },
            ],
          },
        });

      // The first condition omits `new-host` because it has a value and is not breaching,
      // the second one reports it as no data because the field is missing.
      const setResults = () =>
        setEvaluationResults([
          {},
          {
            'new-host': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.5],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'new-host' },
              flattenGrouping: { 'host.name': 'new-host' },
              context: { cloud: { provider: 'aws' } },
            },
          },
        ]);

      test('tracks the group as missing without throwing', async () => {
        setResults();
        const { state } = await execute('recover');
        expect(state.missingGroups).toEqual([
          { key: 'new-host', bucketKey: { groupBy0: 'new-host' } },
        ]);
        expect(getLastReportedAlert('new-host')).toBe(undefined);
      });

      test('reports the no data alert with the group details', async () => {
        setResults();
        await execute('alertOnNoData');
        const reportedAlert = getLastReportedAlert('new-host');
        expect(reportedAlert).toHaveNoDataAction();
        expect(reportedAlert?.payload).toEqual(
          expect.objectContaining({
            'kibana.alert.group': [{ field: 'host.name', value: 'new-host' }],
            'kibana.alert.grouping': { host: { name: 'new-host' } },
            'kibana.alert.evaluation.values': [null],
          })
        );
        expect(reportedAlert?.context).toEqual(
          expect.objectContaining({ value: [null, '[NO DATA]'] })
        );
      });
    });

    describe('querying with the count aggregator', () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdCountCriterion,
                comparator,
                threshold,
              },
            ],
          },
        });
      test('alerts based on the doc_count value instead of the aggregatedValue', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.9],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.9]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setEvaluationResults([
          {
            '*': {
              ...customThresholdCountCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [0.5],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        await execute(COMPARATORS.LESS_THAN, [0.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      describe('with a groupBy parameter', () => {
        const executeGroupBy = (
          comparator: COMPARATORS,
          threshold: number[],
          sourceId: string = 'default',
          state?: any
        ) =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              sourceId,
              groupBy: 'groupByField',
              criteria: [
                {
                  ...customThresholdCountCriterion,
                  comparator,
                  threshold,
                },
              ],
            },
            state: state ?? mockOptions.state.wrapped,
          });
        const instanceIdA = 'a';
        const instanceIdB = 'b';

        test('successfully detects and alerts on a document count of 0', async () => {
          setEvaluationResults([
            {
              a: {
                ...customThresholdCountCriterion,
                comparator: COMPARATORS.LESS_THAN_OR_EQUALS,
                threshold: [0],
                currentValue: 1,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdCountCriterion,
                comparator: COMPARATORS.LESS_THAN_OR_EQUALS,
                threshold: [0],
                currentValue: 1,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'b' },
                flattenGrouping: { groupByField: 'b' },
              },
            },
          ]);
          const resultState = await executeGroupBy(COMPARATORS.LESS_THAN_OR_EQUALS, [0]);
          expect(getLastReportedAlert(instanceIdA)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
          setEvaluationResults([
            {
              a: {
                ...customThresholdCountCriterion,
                comparator: COMPARATORS.LESS_THAN_OR_EQUALS,
                threshold: [0],
                currentValue: 0,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdCountCriterion,
                comparator: COMPARATORS.LESS_THAN_OR_EQUALS,
                threshold: [0],
                currentValue: 0,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'b' },
                flattenGrouping: { groupByField: 'b' },
              },
            },
          ]);
          await executeGroupBy(COMPARATORS.LESS_THAN_OR_EQUALS, [0], 'empty-response', resultState);
          expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        });
      });
    });

    describe('querying recovered alert with a count aggregator', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdCountCriterion,
                comparator,
                threshold,
              },
            ],
            groupBy: ['host.name'],
          },
        });
      test('generates viewInAppUrl for active alerts correctly', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.9],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { 'host.name': 'a' },
              flattenGrouping: { 'host.name': 'a' },
              context: {
                host: {
                  name: 'a',
                },
              },
            },
          },
        ]);
        const mockedSetContext = jest.fn();
        services.alertFactory.done.mockImplementation(() => {
          return {
            getRecoveredAlerts: jest.fn().mockReturnValue([
              {
                setContext: mockedSetContext,
                getId: jest.fn().mockReturnValue('mockedId'),
              },
            ]),
          };
        });
        await execute(COMPARATORS.GREATER_THAN, [0.9]);
        const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
        expect(services.alertsClient.setAlertData).toHaveBeenCalledTimes(1);
        expect(services.alertsClient.setAlertData).toHaveBeenCalledWith({
          context: {
            alertDetailsUrl: `http://localhost:5601/s/${MOCKED_SPACE_ID}/app/observability/alerts/uuid-a`,
            viewInAppUrl: 'mockedViewInApp',
            group: [
              {
                field: 'host.name',
                value: 'a',
              },
            ],
            grouping: {
              host: {
                name: 'a',
              },
            },
            host: {
              name: 'a',
            },
            reason:
              'Document count is 1, above the threshold of 0.9. (duration: 1 min, data view: mockedDataViewName, group: a)',
            tags: [],
            value: ['1'],
            timestamp: expect.stringMatching(ISO_DATE_REGEX),
          },
          id: 'a',
        });
        expect(getViewInAppUrl).toHaveBeenLastCalledWith({
          dataViewId: 'valid-index-name',
          spaceId: MOCKED_SPACE_ID,
          groups: [
            {
              field: 'host.name',
              value: 'a',
            },
          ],
          logsLocator: undefined,
          metrics: customThresholdCountCriterion.metrics,
          startedAt: expect.stringMatching(ISO_DATE_REGEX),
          searchConfiguration: {
            index: 'valid-index-name',
            query: {
              query: mockQuery,
              language: 'kuery',
            },
          },
          timeSize: 1,
          timeUnit: 'm',
        });
      });

      test('includes group by information in the recovered alert document', async () => {
        setEvaluationResults([{}]);
        const mockedSetContext = jest.fn();
        services.alertsClient.getRecoveredAlerts.mockImplementation((params: any) => {
          return [
            {
              alert: {
                meta: [],
                state: [],
                context: {},
                id: 'host-0',
                getId: jest.fn().mockReturnValue('host-0'),
                getUuid: jest.fn().mockReturnValue('mockedUuid'),
                getStart: jest.fn().mockReturnValue('2024-07-18T08:09:05.697Z'),
              },
              hit: {
                'host.name': 'host-0',
                [ALERT_GROUP]: [
                  {
                    field: 'host.name',
                    value: 'host-0',
                  },
                ],
                [ALERT_GROUPING]: {
                  host: {
                    name: 'host-0',
                  },
                },
              },
            },
          ];
        });
        services.alertFactory.done.mockImplementation(() => {
          return {
            getRecoveredAlerts: jest.fn().mockReturnValue([
              {
                setContext: mockedSetContext,
                getId: jest.fn().mockReturnValue('mockedId'),
              },
            ]),
          };
        });
        await execute(COMPARATORS.GREATER_THAN, [0.9]);
        const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
        expect(getViewInAppUrl).toHaveBeenCalledTimes(1);
        expect(getViewInAppUrl).toHaveBeenCalledWith({
          dataViewId: 'c34a7c79-a88b-4b4a-ad19-72f6d24104e4',
          groups: [
            {
              field: 'host.name',
              value: 'host-0',
            },
          ],
          logsLocator: undefined,
          metrics: customThresholdCountCriterion.metrics,
          startedAt: expect.stringMatching(ISO_DATE_REGEX),
          spaceId: MOCKED_SPACE_ID,
          searchConfiguration: {
            index: 'valid-index-name',
            query: {
              query: mockQuery,
              language: 'kuery',
            },
          },
          timeSize: 1,
          timeUnit: 'm',
        });
      });
      test('builds the recovered alert viewInAppUrl from the alert rule parameter snapshot', async () => {
        setEvaluationResults([{}]);
        const snapshotMetrics = [
          { name: 'A', aggType: Aggregators.COUNT, filter: 'snapshot.filter:*' },
        ];
        services.alertsClient.getRecoveredAlerts.mockImplementation((params: any) => {
          return [
            {
              alert: {
                meta: [],
                state: [],
                context: {},
                id: 'host-0',
                getId: jest.fn().mockReturnValue('host-0'),
                getUuid: jest.fn().mockReturnValue('mockedUuid'),
                getStart: jest.fn().mockReturnValue('2024-07-18T08:09:05.697Z'),
              },
              hit: {
                'host.name': 'host-0',
                [ALERT_GROUP]: [{ field: 'host.name', value: 'host-0' }],
                [ALERT_RULE_PARAMETERS]: {
                  searchConfiguration: {
                    index: 'snapshot-data-view',
                    query: { query: 'snapshot: true', language: 'kuery' },
                  },
                  criteria: [{ metrics: snapshotMetrics, timeSize: 5, timeUnit: 'h' }],
                },
              },
            },
          ];
        });
        services.alertFactory.done.mockImplementation(() => {
          return {
            getRecoveredAlerts: jest.fn().mockReturnValue([
              {
                setContext: jest.fn(),
                getId: jest.fn().mockReturnValue('mockedId'),
              },
            ]),
          };
        });
        await execute(COMPARATORS.GREATER_THAN, [0.9]);

        expect(getViewInAppUrl).toHaveBeenCalledTimes(1);
        expect(getViewInAppUrl).toHaveBeenCalledWith(
          expect.objectContaining({
            dataViewId: 'snapshot-data-view',
            metrics: snapshotMetrics,
            spaceId: MOCKED_SPACE_ID,
            searchConfiguration: {
              index: 'snapshot-data-view',
              query: { query: 'snapshot: true', language: 'kuery' },
            },
            timeSize: 5,
            timeUnit: 'h',
          })
        );
      });

      test('includes reason message in the recovered alert context pulled from the last active alert ', async () => {
        setEvaluationResults([{}]);
        const mockedSetContext = jest.fn();
        services.alertsClient.getRecoveredAlerts.mockImplementation((params: any) => {
          return [
            {
              alert: {
                meta: [],
                state: [],
                context: {},
                id: 'host-0',
                getId: jest.fn().mockReturnValue('host-0'),
                getUuid: jest.fn().mockReturnValue('mockedUuid'),
                getStart: jest.fn().mockReturnValue('2024-07-18T08:09:05.697Z'),
              },
              hit: {
                'host.name': 'host-0',
                'kibana.alert.reason': 'This is reason msg for the alert',
              },
            },
          ];
        });
        services.alertFactory.done.mockImplementation(() => {
          return {
            getRecoveredAlerts: jest.fn().mockReturnValue([
              {
                setContext: mockedSetContext,
                getId: jest.fn().mockReturnValue('mockedId'),
              },
            ]),
          };
        });
        await execute(COMPARATORS.GREATER_THAN, [0.9]);
        expect(services.alertsClient.setAlertData).toHaveBeenCalledWith(
          expect.objectContaining({
            context: expect.objectContaining({
              reason: 'This is reason msg for the alert',
            }),
          })
        );
      });
    });

    describe("querying a metric that hasn't reported data", () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (alertOnNoData: boolean, sourceId: string = 'default') =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
              },
            ],
            alertOnNoData,
            ...(alertOnNoData === false ? { alertOnGroupDisappear: false } : {}),
          },
        });
      test('sends a No Data alert when configured to do so', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        await execute(true);
        const reportedAlert = getLastReportedAlert(instanceID);
        expect(reportedAlert?.context?.reason).toEqual(
          'Average test.metric.3 reported no data in the last 1m'
        );
        expect(reportedAlert).toHaveNoDataAction();
      });
      test('does not send a No Data alert when not configured to do so', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        await execute(false);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
    });

    describe('alerts with NO_DATA where one condition is an aggregation and the other is a document count', () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (alertOnNoData: boolean, sourceId: string = 'default') =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
              },
              {
                ...customThresholdCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [30],
              },
            ],
            alertOnNoData,
          },
        });
      test('sends a No Data alert when configured to do so', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: STARTED_AT_MOCK_DATE.toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
          {},
        ]);
        await execute(true);
        const recentAlert = getLastReportedAlert(instanceID);
        expect(recentAlert?.context).toEqual({
          alertDetailsUrl: `http://localhost:5601/s/${MOCKED_SPACE_ID}/app/observability/alerts/uuid-*`,
          reason: 'Average test.metric.3 reported no data in the last 1m',
          timestamp: STARTED_AT_MOCK_DATE.toISOString(),
          value: ['[NO DATA]', null],
          tags: [],
          viewInAppUrl: 'mockedViewInApp',
        });
        expect(recentAlert).toHaveNoDataAction();
      });
    });

    describe('querying a groupBy alert that starts reporting no data, and then later reports data', () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const instanceIdA = 'a';
      const instanceIdB = 'b';
      const instanceIdC = 'c';
      const execute = (metrics: any, alertOnGroupDisappear: boolean = true, state?: any) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy: 'groupByField',
            sourceId: 'default',
            criteria: [
              {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics,
              },
            ],
            alertOnNoData: true,
            alertOnGroupDisappear,
          },
          state: state ?? mockOptions.state.wrapped,
        });

      const executeEmptyResponse = (...args: [boolean?, any?]) => execute('test.metric.3', ...args);
      const execute3GroupsABCResponse = (...args: [boolean?, any?]) =>
        execute('test.metric.2', ...args);
      const execute2GroupsABResponse = (...args: [boolean?, any?]) =>
        execute('test.metric.1', ...args);

      // Store state between tests. Jest won't preserve reassigning a let so use an array instead.
      const interTestStateStorage: any[] = [];

      test('first sends a No Data alert with the * group, but then reports groups when data is available', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        let resultState = await executeEmptyResponse();
        expect(getLastReportedAlert(instanceID)).toHaveNoDataAction();
        setEvaluationResults([
          {
            '*': {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        resultState = await executeEmptyResponse(true, resultState);
        expect(getLastReportedAlert(instanceID)).toHaveNoDataAction();
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        resultState = await execute2GroupsABResponse(true, resultState);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        interTestStateStorage.push(resultState); // Hand off resultState to the next test
      });
      test('sends No Data alerts for the previously detected groups when they stop reporting data, but not the * group', async () => {
        // Pop a previous execution result instead of defining it manually
        // The type signature of alert executor states are complex
        const resultState = interTestStateStorage.pop();
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await executeEmptyResponse(true, resultState);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveNoDataAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveNoDataAction();
      });
      test('does not send individual No Data alerts when groups disappear if alertOnGroupDisappear is disabled', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.AVERAGE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const resultState = await execute3GroupsABCResponse(false);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdC)).toHaveAlertAction();
        setEvaluationResults([
          {
            a: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdNonCountCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute2GroupsABResponse(false, resultState);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdC)).toBe(undefined);
      });

      describe('if alertOnNoData is disabled but alertOnGroupDisappear is enabled', () => {
        const executeWeirdNoDataConfig = (metrics: any, state?: any) =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: 'groupByField',
              sourceId: 'default',
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [0],
                  metrics,
                },
              ],
              alertOnNoData: false,
              alertOnGroupDisappear: true,
            },
            state: state ?? mockOptions.state.wrapped,
          });

        const executeWeirdEmptyResponse = (...args: [any?]) =>
          executeWeirdNoDataConfig('test.metric.3', ...args);
        const executeWeird2GroupsABResponse = (...args: [any?]) =>
          executeWeirdNoDataConfig('test.metric.1', ...args);

        test('does not send a No Data alert with the * group, but then reports groups when data is available', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          let resultState = await executeWeirdEmptyResponse();
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          resultState = await executeWeirdEmptyResponse(resultState);
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                currentValue: 1,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                currentValue: 3,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'b' },
                flattenGrouping: { groupByField: 'b' },
              },
            },
          ]);
          resultState = await executeWeird2GroupsABResponse(resultState);
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
          interTestStateStorage.push(resultState); // Hand off resultState to the next test
        });
        test('sends No Data alerts for the previously detected groups when they stop reporting data, but not the * group', async () => {
          const resultState = interTestStateStorage.pop(); // Import the resultState from the previous test
          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.AVERAGE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
                flattenGrouping: { groupByField: 'b' },
              },
            },
          ]);
          await executeWeirdEmptyResponse(resultState);
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdA)).toHaveNoDataAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveNoDataAction();
        });
      });
    });

    describe('noDataBehavior parameter', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        clearInstances();
      });
      afterAll(() => clearInstances());
      const instanceID = '*';

      describe("noDataBehavior: 'recover' (default)", () => {
        const execute = (sourceId: string = 'default') =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              sourceId,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'recover',
            },
          });

        test('should not report any alerts when there is no data', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          await execute();
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
        });

        test('should report alert when condition is met', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: 2,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          await execute();
          const reportedAlert = getLastReportedAlert(instanceID);
          expect(reportedAlert?.context?.reason).toEqual(
            'Average test.metric.1 is 2, above the threshold of 1. (duration: 1 min, data view: mockedDataViewName)'
          );
          expect(reportedAlert).toHaveAlertAction();
        });
      });

      describe("noDataBehavior: 'recover' with groupBy", () => {
        const instanceIdA = 'a';
        const instanceIdB = 'b';
        const execute = () =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: ['groupByField'],
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'recover',
            },
          });

        test('should not report alerts for groups with no data (all groups recover)', async () => {
          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          // No alerts should be reported - all groups recover
          expect(getLastReportedAlert(instanceIdA)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
        });

        test('should report alert only for groups that meet condition, not for no-data groups', async () => {
          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: 2,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          // Only group 'a' should be reported (has data and meets condition)
          // Group 'b' should recover (no alert)
          expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
          expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
        });
      });

      describe("noDataBehavior: 'alertOnNoData'", () => {
        const execute = (sourceId: string = 'default') =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              sourceId,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'alertOnNoData',
            },
          });

        test('should report NO_DATA alert when there is no data', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          await execute();
          const reportedAlert = getLastReportedAlert(instanceID);
          expect(reportedAlert?.context?.reason).toEqual(
            'Average test.metric.1 reported no data in the last 1m'
          );
          expect(reportedAlert).toHaveNoDataAction();
        });
      });

      describe("noDataBehavior: 'remainActive'", () => {
        const execute = (state?: any) =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'remainActive',
            },
            state: state ?? mockOptions.state.wrapped,
          });

        test('should keep alert in ALERT state when there is no data and alert was previously active', async () => {
          services.alertsClient.isTrackedAlert.mockReturnValue(true);

          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);

          await execute();
          const reportedAlert = getLastReportedAlert(instanceID);
          expect(reportedAlert?.context?.reason).toEqual(
            'Average test.metric.1 reported no data in the last 1m'
          );
          expect(reportedAlert?.actionGroup).toEqual(FIRED_ACTION.id);
          expect(reportedAlert?.context?.reason).toContain('no data');

          services.alertsClient.isTrackedAlert.mockReturnValue(false);
        });

        test('should not create new alert when there is no data and alert was not previously active', async () => {
          services.alertsClient.isTrackedAlert.mockReturnValue(false);

          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);

          await execute();
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
        });
      });

      describe('noDataBehavior takes precedence over alertOnNoData', () => {
        test("noDataBehavior: 'recover' should override alertOnNoData: true", async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);

          await executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              alertOnNoData: true,
              noDataBehavior: 'recover',
            },
          });

          expect(getLastReportedAlert(instanceID)).toBe(undefined);
        });

        test("noDataBehavior: 'alertOnNoData' should override alertOnNoData: false", async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);

          await executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              alertOnNoData: false,
              noDataBehavior: 'alertOnNoData',
            },
          });

          const reportedAlert = getLastReportedAlert(instanceID);
          expect(reportedAlert?.context?.reason).toEqual(
            'Average test.metric.1 reported no data in the last 1m'
          );
          expect(reportedAlert).toHaveNoDataAction();
        });
      });

      describe('backward compatibility - when noDataBehavior is not set', () => {
        test('should use alertOnNoData: true behavior (trigger NO_DATA alert)', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);

          await executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              alertOnNoData: true,
            },
          });

          const reportedAlert = getLastReportedAlert(instanceID);
          expect(reportedAlert?.context?.reason).toEqual(
            'Average test.metric.1 reported no data in the last 1m'
          );
          expect(reportedAlert).toHaveNoDataAction();
        });

        test('should use alertOnNoData: false behavior (recover/no alert)', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);

          await executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              alertOnNoData: false,
              alertOnGroupDisappear: false,
            },
          });

          expect(getLastReportedAlert(instanceID)).toBe(undefined);
        });
      });

      describe("noDataBehavior: 'remainActive' with groupBy", () => {
        const instanceIdA = 'a';
        const instanceIdB = 'b';
        const execute = () =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: ['groupByField'],
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'remainActive',
            },
          });

        test('should keep only tracked group alerts active when there is no data', async () => {
          // Mock: group 'a' is tracked, group 'b' is not tracked
          services.alertsClient.isTrackedAlert.mockImplementation(
            (id: string) => id === instanceIdA
          );

          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          // Only group 'a' should be reported (it was tracked)
          const reportedAlertA = getLastReportedAlert(instanceIdA);
          expect(reportedAlertA?.context?.reason).toContain('no data');
          expect(reportedAlertA?.actionGroup).toEqual(FIRED_ACTION.id);
          expect(getLastReportedAlert(instanceIdB)).toBe(undefined);

          // Reset mock
          services.alertsClient.isTrackedAlert.mockReturnValue(false);
        });
      });

      describe('legacy alertOnGroupDisappear: false with noDataBehavior', () => {
        const runWith = async (params: Record<string, unknown>) => {
          setEvaluationResults([{}]);
          await executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: ['groupByField'],
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              ...params,
            },
          });
        };

        const trackedMissingGroups = () =>
          jest.requireMock('./lib/evaluate_rule').evaluateRule.mock.calls[0][6];

        test('remainActive still tracks missing groups', async () => {
          await runWith({
            noDataBehavior: 'remainActive',
            alertOnGroupDisappear: false,
            alertOnNoData: false,
          });
          expect(trackedMissingGroups()).toBe(true);
        });

        test('alertOnNoData still tracks missing groups', async () => {
          await runWith({
            noDataBehavior: 'alertOnNoData',
            alertOnGroupDisappear: false,
            alertOnNoData: false,
          });
          expect(trackedMissingGroups()).toBe(true);
        });

        test('recover does not track missing groups', async () => {
          await runWith({
            noDataBehavior: 'recover',
            alertOnGroupDisappear: true,
          });
          expect(trackedMissingGroups()).toBe(false);
        });

        test('legacy alertOnGroupDisappear: false without noDataBehavior does not track', async () => {
          await runWith({
            alertOnGroupDisappear: false,
            alertOnNoData: false,
          });
          expect(trackedMissingGroups()).toBe(false);
        });
      });

      describe('rule schedule', () => {
        test('passes the rule schedule interval in milliseconds to the rule evaluation', async () => {
          setEvaluationResults([{}]);
          await executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              criteria: [customThresholdNonCountCriterion],
            },
          });
          expect(jest.requireMock('./lib/evaluate_rule').evaluateRule.mock.calls[0][13]).toEqual(
            3600000
          );
        });
      });

      describe("noDataBehavior: 'alertOnNoData' with groupBy", () => {
        const instanceIdA = 'a';
        const instanceIdB = 'b';
        const execute = () =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: ['groupByField'],
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'alertOnNoData',
            },
          });

        test('should report NO_DATA alerts for all groups with no data', async () => {
          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          // Both groups should get NO_DATA alerts
          expect(getLastReportedAlert(instanceIdA)).toHaveNoDataAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveNoDataAction();
        });

        test('should report FIRED alert for firing group and NO_DATA for no-data group', async () => {
          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: 2,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveNoDataAction();
        });
      });

      describe("noDataBehavior: 'remainActive' with groupBy - mixed scenarios", () => {
        const instanceIdA = 'a';
        const instanceIdB = 'b';
        const instanceIdC = 'c';
        const execute = () =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: ['groupByField'],
              criteria: [
                {
                  ...customThresholdNonCountCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [1],
                },
              ],
              noDataBehavior: 'remainActive',
            },
          });

        test('should handle mixed scenario: firing, no-data tracked, and no-data untracked groups', async () => {
          // Mock: group 'a' is tracked (was previously active), group 'b' is not tracked, group 'c' has data
          services.alertsClient.isTrackedAlert.mockImplementation(
            (id: string) => id === instanceIdA || id === instanceIdC
          );

          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
              c: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: 2,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'c' },
                flattenGrouping: { groupByField: 'c' },
              },
            },
          ]);

          await execute();

          // Group 'a': tracked + no data → should remain active (FIRED)
          // Group 'b': not tracked + no data → should NOT create new alert
          // Group 'c': has data + firing → should report FIRED alert
          expect(getLastReportedAlert(instanceIdA)?.actionGroup).toEqual(FIRED_ACTION.id);
          expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdC)).toHaveAlertAction();

          // Reset mock
          services.alertsClient.isTrackedAlert.mockReturnValue(false);
        });

        test('should keep all tracked groups active when all have no data', async () => {
          // All groups are tracked
          services.alertsClient.isTrackedAlert.mockReturnValue(true);

          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          // Both groups are tracked, both should remain active
          expect(getLastReportedAlert(instanceIdA)?.actionGroup).toEqual(FIRED_ACTION.id);
          expect(getLastReportedAlert(instanceIdB)?.actionGroup).toEqual(FIRED_ACTION.id);

          // Reset mock
          services.alertsClient.isTrackedAlert.mockReturnValue(false);
        });

        test('should not create any alerts when no groups are tracked and all have no data', async () => {
          // No groups are tracked
          services.alertsClient.isTrackedAlert.mockReturnValue(false);

          setEvaluationResults([
            {
              a: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
              },
              b: {
                ...customThresholdNonCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
              },
            },
          ]);

          await execute();

          // No groups are tracked, no alerts should be created
          expect(getLastReportedAlert(instanceIdA)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
        });
      });
    });
  });

  describe('with last_value aggregation', () => {
    setup();

    describe('querying the entire infrastructure', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold,
              },
            ],
          },
        });
      const setResults = (
        comparator: COMPARATORS,
        threshold: number[],
        shouldFire: boolean = false,
        isNoData: boolean = false
      ) =>
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator,
              threshold,
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire,
              shouldWarn: false,
              isNoData,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
      test('alerts as expected with the > comparator', async () => {
        setResults(COMPARATORS.GREATER_THAN, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN, [1.5], false);
        await execute(COMPARATORS.GREATER_THAN, [1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the < comparator', async () => {
        setResults(COMPARATORS.LESS_THAN, [1.5], true);
        await execute(COMPARATORS.LESS_THAN, [1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN, [0.75], false);
        await execute(COMPARATORS.LESS_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the >= comparator', async () => {
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], true);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.5], false);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the <= comparator', async () => {
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [1.5], true);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0], true);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [0.75], false);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the between comparator', async () => {
        setResults(COMPARATORS.BETWEEN, [0, 1.5], true);
        await execute(COMPARATORS.BETWEEN, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN, [0, 0.75], false);
        await execute(COMPARATORS.BETWEEN, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the not between comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN, [0, 0.75], true);
        await execute(COMPARATORS.NOT_BETWEEN, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.NOT_BETWEEN, [0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the between (inclusive) comparator', async () => {
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0, 1.5], true);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0, 0.75], false);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the not between (inclusive) comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 0.75], true);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('reports expected values to the action context', async () => {
        setResults(COMPARATORS.GREATER_THAN, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        const reportedAlert = getLastReportedAlert(instanceID);
        expect(reportedAlert?.context?.group).toBeUndefined();
        expect(reportedAlert?.context?.reason).toBe(
          'Last value of test.metric.1 is 1, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName)'
        );
      });
    });

    describe('querying with a groupBy parameter', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        groupBy: string[] = ['groupByField'],
        metrics?: CustomThresholdExpressionMetric[],
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdLastValueCriterion.metrics,
              },
            ],
          },
          state: state ?? mockOptions.state.wrapped,
        });
      const instanceIdA = 'a';
      const instanceIdB = 'b';
      test('sends an alert when all groups pass the threshold', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
      });
      test('sends an alert when only some groups pass the threshold', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1.5],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1.5],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.LESS_THAN, [1.5]);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
      });
      test('sends no alert when no groups pass the threshold', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [5],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [5],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [5]);
        expect(getLastReportedAlert(instanceIdA)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdB)).toBe(undefined);
      });
      test('reports group values to the action context', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceIdA)?.context?.group).toEqual([
          { field: 'groupByField', value: 'a' },
        ]);
        expect(getLastReportedAlert(instanceIdB)?.context?.group).toEqual([
          { field: 'groupByField', value: 'b' },
        ]);
      });
      test('persists previous groups that go missing, until the groupBy param changes', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const { state: stateResult1 } = await execute(
          COMPARATORS.GREATER_THAN,
          [0.75],
          ['groupByField'],
          [
            {
              aggType: Aggregators.LAST_VALUE,
              name: 'A',
              field: 'test.metric.2',
            },
          ]
        );
        expect(stateResult1.missingGroups).toEqual(expect.arrayContaining([]));
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const { state: stateResult2 } = await execute(
          COMPARATORS.GREATER_THAN,
          [0.75],
          ['groupByField'],
          [
            {
              aggType: Aggregators.LAST_VALUE,
              name: 'A',
              field: 'test.metric.1',
            },
          ],
          stateResult1
        );
        expect(stateResult2.missingGroups).toEqual(
          expect.arrayContaining([{ key: 'c', bucketKey: { groupBy0: 'c' } }])
        );
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        const { state: stateResult3 } = await execute(
          COMPARATORS.GREATER_THAN,
          [0.75],
          ['groupByField', 'groupByField-else'],
          [
            {
              aggType: Aggregators.LAST_VALUE,
              name: 'A',
              field: 'test.metric.2',
            },
          ],
          stateResult2
        );
        expect(stateResult3.missingGroups).toEqual(expect.arrayContaining([]));
      });

      const executeWithFilter = (
        comparator: COMPARATORS,
        threshold: number[],
        filterQuery: string,
        metrics?: any,
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy: ['groupByField'],
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdLastValueCriterion.metrics,
              },
            ],
            searchConfiguration: {
              index: 'mockedIndexId',
              query: {
                query: filterQuery,
                language: 'kuery',
              },
            },
          },
          state: state ?? mockOptions.state.wrapped,
        });
      test('persists previous groups that go missing, until the filterQuery param changes', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const { state: stateResult1 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.2'
        );
        expect(stateResult1.missingGroups).toEqual(expect.arrayContaining([]));
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const { state: stateResult2 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.1',
          stateResult1
        );
        expect(stateResult2.missingGroups).toEqual(
          expect.arrayContaining([{ key: 'c', bucketKey: { groupBy0: 'c' } }])
        );
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        const { state: stateResult3 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'different' }),
          [
            {
              aggType: Aggregators.LAST_VALUE,
              name: 'A',
              field: 'test.metric.1',
            },
          ],
          stateResult2
        );
        expect(stateResult3.missingGroups).toEqual(expect.arrayContaining([]));
      });
      test('should remove a group from previous missing groups if the related alert is untracked', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const { state: stateResult1 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.2'
        );
        expect(stateResult1.missingGroups).toEqual(expect.arrayContaining([]));
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const { state: stateResult2 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.1',
          stateResult1
        );
        expect(stateResult2.missingGroups).toEqual(
          expect.arrayContaining([
            { key: 'b', bucketKey: { groupBy0: 'b' } },
            { key: 'c', bucketKey: { groupBy0: 'c' } },
          ])
        );
        const mockedEvaluateRule = setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        // Consider c as untracked
        services.alertsClient.isTrackedAlert.mockImplementation((id: string) => id !== 'c');
        const { state: stateResult3 } = await executeWithFilter(
          COMPARATORS.GREATER_THAN,
          [0.75],
          JSON.stringify({ query: 'q' }),
          'test.metric.1',
          stateResult2
        );
        expect(stateResult3.missingGroups).toEqual([{ key: 'b', bucketKey: { groupBy0: 'b' } }]);
        expect(mockedEvaluateRule.mock.calls[2][12]).toEqual([
          { bucketKey: { groupBy0: 'b' }, key: 'b' },
        ]);
      });
    });

    describe('querying with a groupBy parameter host.name and rule tags', () => {
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        groupBy: string[] = ['host.name'],
        metrics?: any,
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdLastValueCriterion.metrics,
              },
            ],
          },
          state: state ?? mockOptions.state.wrapped,
          rule: {
            ...mockOptions.rule,
            tags: ['ruleTag1', 'ruleTag2'],
          },
        });
      const instanceIdA = 'host-01';
      const instanceIdB = 'host-02';

      test('rule tags and source tags are combined in alert context', async () => {
        setEvaluationResults([
          {
            'host-01': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'host-01' },
              flattenGrouping: { 'host.name': 'host-01' },
              context: {
                tags: ['host-01_tag1', 'host-01_tag2'],
              },
            },
            'host-02': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'host-02' },
              flattenGrouping: { 'host.name': 'host-02' },
              context: {
                tags: ['host-02_tag1', 'host-02_tag2'],
              },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);

        const reportedAlertInstanceIdA = getLastReportedAlert(instanceIdA);
        const reportedAlertInstanceIdB = getLastReportedAlert(instanceIdB);
        expect(reportedAlertInstanceIdA?.context?.tags).toStrictEqual([
          'host-01_tag1',
          'host-01_tag2',
          'ruleTag1',
          'ruleTag2',
        ]);
        // Payload should include group field (i.e. 'host.name': 'host-01')
        expect(reportedAlertInstanceIdA?.payload).toStrictEqual({
          'kibana.alert.severity': 'critical',
          'host.name': 'host-01',
          'kibana.alert.evaluation.threshold': [0.75],
          'kibana.alert.evaluation.time_range': expect.any(Object),
          'kibana.alert.evaluation.values': [1],
          'kibana.alert.group': [
            {
              field: 'host.name',
              value: 'host-01',
            },
          ],
          'kibana.alert.grouping': {
            host: { name: 'host-01' },
          },
          'kibana.alert.reason':
            'Last value of test.metric.1 is 1, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName, group: host-01)',
          tags: ['host-01_tag1', 'host-01_tag2', 'ruleTag1', 'ruleTag2'],
        });
        expect(reportedAlertInstanceIdB?.context?.tags).toStrictEqual([
          'host-02_tag1',
          'host-02_tag2',
          'ruleTag1',
          'ruleTag2',
        ]);
        // Payload should include group field (i.e. 'host.name': 'host-02')
        expect(reportedAlertInstanceIdB?.payload).toStrictEqual({
          'kibana.alert.severity': 'critical',
          'host.name': 'host-02',
          'kibana.alert.evaluation.threshold': [0.75],
          'kibana.alert.evaluation.time_range': expect.any(Object),
          'kibana.alert.evaluation.values': [3],
          'kibana.alert.group': [
            {
              field: 'host.name',
              value: 'host-02',
            },
          ],
          'kibana.alert.grouping': {
            host: { name: 'host-02' },
          },
          'kibana.alert.reason':
            'Last value of test.metric.1 is 3, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName, group: host-02)',
          tags: ['host-02_tag1', 'host-02_tag2', 'ruleTag1', 'ruleTag2'],
        });
      });

      test('when source tags is a string, it is treated as a single tag', async () => {
        setEvaluationResults([
          {
            'host-01': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'host-01' },
              flattenGrouping: { 'host.name': 'host-01' },
              context: {
                tags: 'host-01_tag1',
              },
            },
          },
        ]);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);

        const reportedAlert = getLastReportedAlert(instanceIdA);
        expect(reportedAlert?.context?.tags).toStrictEqual([
          'host-01_tag1',
          'ruleTag1',
          'ruleTag2',
        ]);
      });
    });

    describe('querying without a groupBy parameter and rule tags', () => {
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        groupBy: string = '',
        metrics?: any,
        state?: any
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold,
                metrics: metrics ?? customThresholdLastValueCriterion.metrics,
              },
            ],
          },
          state: state ?? mockOptions.state.wrapped,
          rule: {
            ...mockOptions.rule,
            tags: ['ruleTag1', 'ruleTag2'],
          },
        });

      test('rule tags are added in alert context', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0.75],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);

        const instanceID = '*';
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)?.context?.tags).toStrictEqual([
          'ruleTag1',
          'ruleTag2',
        ]);
      });
    });

    describe('querying with multiple criteria', () => {
      afterAll(() => clearInstances());
      const execute = (
        comparator: COMPARATORS,
        thresholdA: number[],
        thresholdB: number[],
        groupBy: string = '',
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            groupBy,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold: thresholdA,
              },
              {
                ...customThresholdLastValueCriterion,
                comparator,
                threshold: thresholdB,
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.2',
                  },
                ],
              },
            ],
          },
        });
      test('sends an alert when all criteria cross the threshold', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        const instanceID = '*';
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], [3.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
      });
      test('sends no alert when some, but not all, criteria cross the threshold', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.LESS_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
          {},
        ]);
        const instanceID = '*';
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0], [2.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts only on groups that meet all criteria when querying with a groupBy parameter', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        const instanceIdA = 'a';
        const instanceIdB = 'b';
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], [3.0], 'groupByField');
        const reportedAlertInstanceIdA = getLastReportedAlert(instanceIdA);
        const reportedAlertInstanceIdB = getLastReportedAlert(instanceIdB);
        expect(reportedAlertInstanceIdA).toHaveAlertAction();
        // Payload should not include group field (i.e. groupByField)
        expect(reportedAlertInstanceIdA?.payload).toEqual({
          'kibana.alert.severity': 'critical',
          'kibana.alert.evaluation.threshold': [1, 3],
          'kibana.alert.evaluation.time_range': expect.any(Object),
          'kibana.alert.evaluation.values': [1, 3],
          'kibana.alert.group': [
            {
              field: 'groupByField',
              value: 'a',
            },
          ],
          'kibana.alert.grouping': {
            groupByField: 'a',
          },
          'kibana.alert.reason':
            'Last value of test.metric.1 is 1, above or equal the threshold of 1; Last value of test.metric.2 is 3, above or equal the threshold of 3. (duration: 1 min, data view: mockedDataViewName, group: a)',
          tags: [],
        });
        expect(reportedAlertInstanceIdB).toBe(undefined);
      });
      test('sends all criteria to the action context', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [1.0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN_OR_EQUALS,
              threshold: [3.0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        const instanceID = '*';
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], [3.0]);
        const reportedAlert = getLastReportedAlert(instanceID);
        const reasons = reportedAlert?.context?.reason;
        expect(reasons).toBe(
          'Last value of test.metric.1 is 1, above or equal the threshold of 1; Last value of test.metric.2 is 3, above or equal the threshold of 3. (duration: 1 min, data view: mockedDataViewName)'
        );
      });
    });

    describe("querying a metric that hasn't reported data", () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (alertOnNoData: boolean, sourceId: string = 'default') =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
              },
            ],
            alertOnNoData,
            ...(alertOnNoData === false ? { alertOnGroupDisappear: false } : {}),
          },
        });
      test('sends a No Data alert when configured to do so', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        await execute(true);
        const reportedAlert = getLastReportedAlert(instanceID);
        expect(reportedAlert?.context?.reason).toEqual(
          'Last value of test.metric.3 reported no data in the last 1m'
        );
        expect(reportedAlert).toHaveNoDataAction();
      });
      test('does not send a No Data alert when not configured to do so', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        await execute(false);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
    });

    describe('alerts with NO_DATA where one condition is an aggregation and the other is a document count', () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (alertOnNoData: boolean, sourceId: string = 'default') =>
        executor({
          ...mockOptions,
          spaceId: DEFAULT_SPACE_ID,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [1],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
              },
              {
                ...customThresholdCountCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [30],
              },
            ],
            alertOnNoData,
          },
        });
      test('sends a No Data alert when configured to do so', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.LESS_THAN,
              threshold: [1],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: STARTED_AT_MOCK_DATE.toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
          {},
        ]);
        await execute(true);
        const recentAlert = getLastReportedAlert(instanceID);
        expect(recentAlert?.context).toEqual({
          alertDetailsUrl: 'http://localhost:5601/app/observability/alerts/uuid-*',
          reason: 'Last value of test.metric.3 reported no data in the last 1m',
          timestamp: STARTED_AT_MOCK_DATE.toISOString(),
          value: ['[NO DATA]', null],
          tags: [],
          viewInAppUrl: 'mockedViewInApp',
        });
        expect(recentAlert).toHaveNoDataAction();
      });
    });

    describe('querying a groupBy alert that starts reporting no data, and then later reports data', () => {
      afterAll(() => clearInstances());
      const instanceID = '*';
      const instanceIdA = 'a';
      const instanceIdB = 'b';
      const instanceIdC = 'c';
      const execute = (metrics: any, alertOnGroupDisappear: boolean = true, state?: any) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            groupBy: 'groupByField',
            sourceId: 'default',
            criteria: [
              {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics,
              },
            ],
            alertOnNoData: true,
            alertOnGroupDisappear,
          },
          state: state ?? mockOptions.state.wrapped,
        });

      const executeEmptyResponse = (...args: [boolean?, any?]) => execute('test.metric.3', ...args);
      const execute3GroupsABCResponse = (...args: [boolean?, any?]) =>
        execute('test.metric.2', ...args);
      const execute2GroupsABResponse = (...args: [boolean?, any?]) =>
        execute('test.metric.1', ...args);

      // Store state between tests. Jest won't preserve reassigning a let so use an array instead.
      const interTestStateStorage: any[] = [];

      test('first sends a No Data alert with the * group, but then reports groups when data is available', async () => {
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        let resultState = await executeEmptyResponse();
        expect(getLastReportedAlert(instanceID)).toHaveNoDataAction();
        setEvaluationResults([
          {
            '*': {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
        resultState = await executeEmptyResponse(true, resultState);
        expect(getLastReportedAlert(instanceID)).toHaveNoDataAction();
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        resultState = await execute2GroupsABResponse(true, resultState);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        interTestStateStorage.push(resultState); // Hand off resultState to the next test
      });
      test('sends No Data alerts for the previously detected groups when they stop reporting data, but not the * group', async () => {
        // Pop a previous execution result instead of defining it manually
        // The type signature of alert executor states are complex
        const resultState = interTestStateStorage.pop();
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.3',
                },
              ],
              currentValue: null,
              timestamp: new Date().toISOString(),
              shouldFire: false,
              shouldWarn: false,
              isNoData: true,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await executeEmptyResponse(true, resultState);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveNoDataAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveNoDataAction();
      });
      test('does not send individual No Data alerts when groups disappear if alertOnGroupDisappear is disabled', async () => {
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
            c: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              metrics: [
                {
                  aggType: Aggregators.LAST_VALUE,
                  name: 'A',
                  field: 'test.metric.2',
                },
              ],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'c' },
              flattenGrouping: { groupByField: 'c' },
            },
          },
        ]);
        const resultState = await execute3GroupsABCResponse(false);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdC)).toHaveAlertAction();
        setEvaluationResults([
          {
            a: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 1,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'a' },
              flattenGrouping: { groupByField: 'a' },
            },
            b: {
              ...customThresholdLastValueCriterion,
              comparator: COMPARATORS.GREATER_THAN,
              threshold: [0],
              currentValue: 3,
              timestamp: new Date().toISOString(),
              shouldFire: true,
              shouldWarn: false,
              isNoData: false,
              bucketKey: { groupBy0: 'b' },
              flattenGrouping: { groupByField: 'b' },
            },
          },
        ]);
        await execute2GroupsABResponse(false, resultState);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
        expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
        expect(getLastReportedAlert(instanceIdC)).toBe(undefined);
      });

      describe('if alertOnNoData is disabled but alertOnGroupDisappear is enabled', () => {
        const executeWeirdNoDataConfig = (metrics: any, state?: any) =>
          executor({
            ...mockOptions,
            services,
            params: {
              ...mockOptions.params,
              groupBy: 'groupByField',
              sourceId: 'default',
              criteria: [
                {
                  ...customThresholdLastValueCriterion,
                  comparator: COMPARATORS.GREATER_THAN,
                  threshold: [0],
                  metrics,
                },
              ],
              alertOnNoData: false,
              alertOnGroupDisappear: true,
            },
            state: state ?? mockOptions.state.wrapped,
          });

        const executeWeirdEmptyResponse = (...args: [any?]) =>
          executeWeirdNoDataConfig('test.metric.3', ...args);
        const executeWeird2GroupsABResponse = (...args: [any?]) =>
          executeWeirdNoDataConfig('test.metric.1', ...args);

        test('does not send a No Data alert with the * group, but then reports groups when data is available', async () => {
          setEvaluationResults([
            {
              '*': {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          let resultState = await executeWeirdEmptyResponse();
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          setEvaluationResults([
            {
              '*': {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: '*' },
              },
            },
          ]);
          resultState = await executeWeirdEmptyResponse(resultState);
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          setEvaluationResults([
            {
              a: {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                currentValue: 1,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                currentValue: 3,
                timestamp: new Date().toISOString(),
                shouldFire: true,
                shouldWarn: false,
                isNoData: false,
                bucketKey: { groupBy0: 'b' },
                flattenGrouping: { groupByField: 'b' },
              },
            },
          ]);
          resultState = await executeWeird2GroupsABResponse(resultState);
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdA)).toHaveAlertAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveAlertAction();
          interTestStateStorage.push(resultState); // Hand off resultState to the next test
        });
        test('sends No Data alerts for the previously detected groups when they stop reporting data, but not the * group', async () => {
          const resultState = interTestStateStorage.pop(); // Import the resultState from the previous test
          setEvaluationResults([
            {
              a: {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'a' },
                flattenGrouping: { groupByField: 'a' },
              },
              b: {
                ...customThresholdLastValueCriterion,
                comparator: COMPARATORS.GREATER_THAN,
                threshold: [0],
                metrics: [
                  {
                    aggType: Aggregators.LAST_VALUE,
                    name: 'A',
                    field: 'test.metric.3',
                  },
                ],
                currentValue: null,
                timestamp: new Date().toISOString(),
                shouldFire: false,
                shouldWarn: false,
                isNoData: true,
                bucketKey: { groupBy0: 'b' },
                flattenGrouping: { groupByField: 'b' },
              },
            },
          ]);
          await executeWeirdEmptyResponse(resultState);
          expect(getLastReportedAlert(instanceID)).toBe(undefined);
          expect(getLastReportedAlert(instanceIdA)).toHaveNoDataAction();
          expect(getLastReportedAlert(instanceIdB)).toHaveNoDataAction();
        });
      });
    });
  });

  describe('with median aggregation', () => {
    setup();

    describe('querying the entire infrastructure', () => {
      beforeEach(() => jest.clearAllMocks());
      afterAll(() => clearInstances());
      const instanceID = '*';
      const execute = (
        comparator: COMPARATORS,
        threshold: number[],
        sourceId: string = 'default'
      ) =>
        executor({
          ...mockOptions,
          services,
          params: {
            ...mockOptions.params,
            sourceId,
            criteria: [
              {
                ...customThresholdMedianCriterion,
                comparator,
                threshold,
              },
            ],
          },
        });
      const setResults = (
        comparator: COMPARATORS,
        threshold: number[],
        shouldFire: boolean = false,
        isNoData: boolean = false
      ) =>
        setEvaluationResults([
          {
            '*': {
              ...customThresholdMedianCriterion,
              comparator,
              threshold,
              currentValue: 1.0,
              timestamp: new Date().toISOString(),
              shouldFire,
              shouldWarn: false,
              isNoData,
              bucketKey: { groupBy0: '*' },
            },
          },
        ]);
      test('alerts as expected with the > comparator', async () => {
        setResults(COMPARATORS.GREATER_THAN, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN, [1.5], false);
        await execute(COMPARATORS.GREATER_THAN, [1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the < comparator', async () => {
        setResults(COMPARATORS.LESS_THAN, [1.5], true);
        await execute(COMPARATORS.LESS_THAN, [1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN, [0.75], false);
        await execute(COMPARATORS.LESS_THAN, [0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the >= comparator', async () => {
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0], true);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.5], false);
        await execute(COMPARATORS.GREATER_THAN_OR_EQUALS, [1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the <= comparator', async () => {
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [1.5], true);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0], true);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [1.0]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.LESS_THAN_OR_EQUALS, [0.75], false);
        await execute(COMPARATORS.LESS_THAN_OR_EQUALS, [0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the between comparator', async () => {
        setResults(COMPARATORS.BETWEEN, [0, 1.5], true);
        await execute(COMPARATORS.BETWEEN, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN, [0, 0.75], false);
        await execute(COMPARATORS.BETWEEN, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the not between comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN, [0, 0.75], true);
        await execute(COMPARATORS.NOT_BETWEEN, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.NOT_BETWEEN, [0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the between (inclusive) comparator', async () => {
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0, 1.5], true);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.BETWEEN_INCLUSIVE, [0, 0.75], false);
        await execute(COMPARATORS.BETWEEN_INCLUSIVE, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('alerts as expected with the not between (inclusive) comparator', async () => {
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 0.75], true);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 0.75]);
        expect(getLastReportedAlert(instanceID)).toHaveAlertAction();
        setResults(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 1.5], false);
        await execute(COMPARATORS.NOT_BETWEEN_INCLUSIVE, [0, 1.5]);
        expect(getLastReportedAlert(instanceID)).toBe(undefined);
      });
      test('reports expected values to the action context', async () => {
        setResults(COMPARATORS.GREATER_THAN, [0.75], true);
        await execute(COMPARATORS.GREATER_THAN, [0.75]);
        const reportedAlert = getLastReportedAlert(instanceID);
        expect(reportedAlert?.context?.group).toBeUndefined();
        expect(reportedAlert?.context?.reason).toBe(
          'Median of test.metric.1 is 1, above the threshold of 0.75. (duration: 1 min, data view: mockedDataViewName)'
        );
      });
    });
  });
});

function getLastReportedAlert(id: string): ReportedAlert | undefined {
  const alert = alerts.get(id);
  if (!alert) return undefined;
  return alert.pop();
}

function clearInstances() {
  alerts.clear();
}

interface Action {
  actionGroup: string;
  context: {
    alertDetailsUrl: string;
    reason: string;
    timestamp: string;
  };
}

expect.extend({
  toHaveAlertAction(action?: Action) {
    const pass =
      action?.actionGroup === FIRED_ACTION.id && !action?.context?.reason?.includes('no data');
    const message = () => `expected ${action} to be an ALERT action`;
    return {
      message,
      pass,
    };
  },
  toHaveNoDataAction(action?: Action) {
    const pass =
      action?.actionGroup === NO_DATA_ACTION.id && action?.context?.reason?.includes('no data');
    const message = () => `expected ${action} to be a NO DATA action`;
    return {
      message,
      pass,
    };
  },
  toHaveWarningAction(action?: Action) {
    const pass = action?.actionGroup === WARNING_ACTION.id;
    const message = () => `expected ${action} to be a WARNING action`;
    return {
      message,
      pass,
    };
  },
});

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace jest {
    interface Matchers<R> {
      toHaveAlertAction(action?: Action): R;
      toHaveNoDataAction(action?: Action): R;
      toHaveWarningAction(action?: Action): R;
    }
  }
}

const customThresholdNonCountCriterion: CustomMetricExpressionParams = {
  comparator: COMPARATORS.GREATER_THAN,
  metrics: [
    {
      aggType: Aggregators.AVERAGE,
      name: 'A',
      field: 'test.metric.1',
    },
  ],
  timeSize: 1,
  timeUnit: 'm',
  threshold: [0],
};

const mockedCountFilter = 'mockedCountFilter';
const customThresholdCountCriterion: CustomMetricExpressionParams = {
  comparator: COMPARATORS.GREATER_THAN,
  metrics: [
    {
      aggType: Aggregators.COUNT,
      name: 'A',
      filter: mockedCountFilter,
    },
  ],
  timeSize: 1,
  timeUnit: 'm',
  threshold: [0],
};

const customThresholdLastValueCriterion: CustomMetricExpressionParams = {
  comparator: COMPARATORS.GREATER_THAN,
  metrics: [
    {
      aggType: Aggregators.LAST_VALUE,
      name: 'A',
      field: 'test.metric.1',
    },
  ],
  timeSize: 1,
  timeUnit: 'm',
  threshold: [0],
};

const customThresholdMedianCriterion: CustomMetricExpressionParams = {
  comparator: COMPARATORS.GREATER_THAN,
  metrics: [
    {
      aggType: Aggregators.MED,
      name: 'A',
      field: 'test.metric.1',
    },
  ],
  timeSize: 1,
  timeUnit: 'm',
  threshold: [0],
};
