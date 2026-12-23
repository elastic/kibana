/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PropsWithChildren } from 'react';
import React from 'react';
import { fireEvent, render, waitFor, screen, act } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { httpServiceMock } from '@kbn/core/public/mocks';
import { cpsPluginMock } from '@kbn/cps/public/mocks';
import { EsqlQueryExpression, getTimeFilter } from './esql_query_expression';
import type { EsQueryRuleParams } from '../types';
import { SearchType } from '../types';

jest.mock('../validation', () => ({
  hasExpressionValidationErrors: jest.fn(),
}));
const { hasExpressionValidationErrors } = jest.requireMock('../validation');

jest.mock('@kbn/data-plugin/public', () => {
  const actual = jest.requireActual('@kbn/data-plugin/public');
  return {
    ...actual,
    getEsQueryConfig: jest.fn().mockReturnValue({
      allowLeadingWildcards: true,
      queryStringOptions: {},
      ignoreFilterIfFieldNotInIndex: false,
    }),
  };
});

jest.mock('@kbn/triggers-actions-ui-plugin/public', () => {
  const module = jest.requireActual('@kbn/kibana-react-plugin/public');
  return {
    ...module,
  };
});

jest.mock('@kbn/triggers-actions-ui-plugin/public/common', () => {
  const module = jest.requireActual('@kbn/triggers-actions-ui-plugin/public/common');
  return {
    ...module,
    getTimeOptions: jest.fn(),
    firstFieldOption: { text: '@timestamp', value: '@timestamp' },
    getTimeFieldOptions: jest.fn().mockReturnValue([
      { value: '@timestamp', text: '@timestamp' },
      { value: 'event.ingested', text: 'event.ingested' },
    ]),
  };
});

jest.mock('@kbn/esql-utils', () => {
  return {
    getIndexPattern: jest.fn(),
    getIndexPatternFromESQLQuery: jest.fn().mockReturnValue('index1'),
    getESQLTimeField: jest.fn().mockResolvedValue('@timestamp'),
    getEsqlSourceColumns: jest.fn().mockResolvedValue([]),
    getSourceCommandQueryFromESQLQuery: jest.fn((esql: string) => esql),
    formatESQLColumns: jest.fn().mockReturnValue([]),
    getProjectRoutingFromEsqlQuery: jest.fn().mockReturnValue(undefined),
  };
});

const mockHttp = httpServiceMock.createStartContract();
const mockCps = cpsPluginMock.createStartContract();
const mockGetDefaultProjectRouting = jest.mocked(mockCps.cpsManager!.getDefaultProjectRouting);
const mockServices = {
  http: mockHttp,
  isServerless: false,
  uiSettings: { get: jest.fn() },
  cps: mockCps,
};
jest.mock('../util', () => ({
  ...jest.requireActual('../util'),
  useTriggerUiActionServices: () => mockServices,
}));

const esqlUtilsMock = jest.requireMock('@kbn/esql-utils');
const triggersActionsCommonMock = jest.requireMock('@kbn/triggers-actions-ui-plugin/public/common');
const { getProjectRoutingFromEsqlQuery } = esqlUtilsMock;

const AppWrapper = React.memo<PropsWithChildren<unknown>>(({ children }) => (
  <I18nProvider>{children}</I18nProvider>
));

const dataMock = dataPluginMock.createStartContract();
const dataViewMock = dataViewPluginMocks.createStartContract();

const defaultSourceColumns = [
  { name: '@timestamp', type: 'date' },
  { name: 'event.ingested', type: 'date' },
];

const unifiedSearchMock = unifiedSearchPluginMock.createStartContract();
const chartsStartMock = chartPluginMock.createStartContract();

const defaultEsqlQueryExpressionParams: EsQueryRuleParams<SearchType.esqlQuery> = {
  size: 100,
  thresholdComparator: '>',
  threshold: [0],
  timeWindowSize: 15,
  timeWindowUnit: 's',
  index: ['test-index'],
  timeField: '@timestamp',
  aggType: 'count',
  groupBy: 'all',
  searchType: SearchType.esqlQuery,
  esqlQuery: { esql: '' },
  excludeHitsFromPreviousRun: false,
};

describe('EsqlQueryRuleTypeExpression', () => {
  const fakeNow = new Date('2020-02-09T23:15:41.941Z');

  beforeEach(() => {
    jest.clearAllMocks();

    hasExpressionValidationErrors.mockReturnValue(false);
    global.Date.now = jest.fn(() => fakeNow.getTime());

    esqlUtilsMock.getESQLTimeField.mockResolvedValue('@timestamp');
    esqlUtilsMock.getEsqlSourceColumns.mockResolvedValue(defaultSourceColumns);
    esqlUtilsMock.getSourceCommandQueryFromESQLQuery.mockImplementation((esql: string) => esql);
    esqlUtilsMock.getProjectRoutingFromEsqlQuery.mockReturnValue(undefined);
    mockGetDefaultProjectRouting.mockReturnValue(undefined);

    triggersActionsCommonMock.getTimeFieldOptions.mockReturnValue([
      { value: '@timestamp', text: '@timestamp' },
      { value: 'event.ingested', text: 'event.ingested' },
    ]);
  });

  test('should render EsqlQueryRuleTypeExpression with chosen time field', async () => {
    await act(async () => {
      render(
        <EsqlQueryExpression
          unifiedSearch={unifiedSearchMock}
          ruleInterval="1m"
          ruleThrottle="1m"
          alertNotifyWhen="onThrottleInterval"
          ruleParams={{
            ...defaultEsqlQueryExpressionParams,
            timeField: 'event.ingested',
            esqlQuery: { esql: 'FROM *' },
          }}
          setRuleParams={() => {}}
          setRuleProperty={() => {}}
          errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
          data={dataMock}
          dataViews={dataViewMock}
          defaultActionGroupId=""
          actionGroups={[]}
          charts={chartsStartMock}
          onChangeMetaData={() => {}}
        />,
        {
          wrapper: AppWrapper,
        }
      );
    });

    const timeFieldText = await screen.findByText('event.ingested');
    expect(timeFieldText).toBeInTheDocument();
  });

  test('should pass projectRouting to the source columns and time field lookups when query contains SET project_routing', async () => {
    const mockProjectRouting = '_alias:my-project-id';
    getProjectRoutingFromEsqlQuery.mockReturnValue(mockProjectRouting);
    mockGetDefaultProjectRouting.mockReturnValue('_alias:*');

    await act(async () => {
      render(
        <EsqlQueryExpression
          unifiedSearch={unifiedSearchMock}
          ruleInterval="1m"
          ruleThrottle="1m"
          alertNotifyWhen="onThrottleInterval"
          ruleParams={{
            ...defaultEsqlQueryExpressionParams,
            esqlQuery: {
              esql: `SET project_routing="${mockProjectRouting}"; FROM cps*`,
            },
          }}
          setRuleParams={() => {}}
          setRuleProperty={() => {}}
          errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
          data={dataMock}
          dataViews={dataViewMock}
          defaultActionGroupId=""
          actionGroups={[]}
          charts={chartsStartMock}
          onChangeMetaData={() => {}}
        />,
        {
          wrapper: AppWrapper,
        }
      );
    });

    await waitFor(() => expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalled());
    expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalledWith(
      expect.objectContaining({ http: mockHttp, projectRouting: mockProjectRouting })
    );
    expect(esqlUtilsMock.getESQLTimeField).toHaveBeenCalledWith(
      expect.objectContaining({ http: mockHttp, projectRouting: mockProjectRouting })
    );
  });

  test('should not pass projectRouting to the source columns lookup when query has no SET project_routing', async () => {
    getProjectRoutingFromEsqlQuery.mockReturnValue(undefined);

    await act(async () => {
      render(
        <EsqlQueryExpression
          unifiedSearch={unifiedSearchMock}
          ruleInterval="1m"
          ruleThrottle="1m"
          alertNotifyWhen="onThrottleInterval"
          ruleParams={{
            ...defaultEsqlQueryExpressionParams,
            esqlQuery: { esql: 'FROM my_index' },
          }}
          setRuleParams={() => {}}
          setRuleProperty={() => {}}
          errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
          data={dataMock}
          dataViews={dataViewMock}
          defaultActionGroupId=""
          actionGroups={[]}
          charts={chartsStartMock}
          onChangeMetaData={() => {}}
        />,
        {
          wrapper: AppWrapper,
        }
      );
    });

    await waitFor(() => expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalled());
    expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalledWith(
      expect.objectContaining({ esqlQuery: 'FROM my_index', projectRouting: undefined })
    );
  });

  test('should fall back to the space default projectRouting when query has no SET project_routing', async () => {
    getProjectRoutingFromEsqlQuery.mockReturnValue(undefined);
    mockGetDefaultProjectRouting.mockReturnValue('_alias:*');

    await act(async () => {
      render(
        <EsqlQueryExpression
          unifiedSearch={unifiedSearchMock}
          ruleInterval="1m"
          ruleThrottle="1m"
          alertNotifyWhen="onThrottleInterval"
          ruleParams={{
            ...defaultEsqlQueryExpressionParams,
            esqlQuery: { esql: 'FROM my_index' },
          }}
          setRuleParams={() => {}}
          setRuleProperty={() => {}}
          errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
          data={dataMock}
          dataViews={dataViewMock}
          defaultActionGroupId=""
          actionGroups={[]}
          charts={chartsStartMock}
          onChangeMetaData={() => {}}
        />,
        {
          wrapper: AppWrapper,
        }
      );
    });

    await waitFor(() => expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalled());
    expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalledWith(
      expect.objectContaining({ projectRouting: '_alias:*' })
    );
    expect(esqlUtilsMock.getESQLTimeField).toHaveBeenCalledWith(
      expect.objectContaining({ projectRouting: '_alias:*' })
    );
  });

  test('should load time field options from the source columns of federated datasets', async () => {
    const { getTimeFieldOptions: actualGetTimeFieldOptions } = jest.requireActual(
      '@kbn/triggers-actions-ui-plugin/public/common'
    );
    triggersActionsCommonMock.getTimeFieldOptions.mockImplementation(actualGetTimeFieldOptions);
    esqlUtilsMock.getSourceCommandQueryFromESQLQuery.mockReturnValue('FROM my_dataset');
    esqlUtilsMock.getESQLTimeField.mockResolvedValue(undefined);
    esqlUtilsMock.getEsqlSourceColumns.mockResolvedValue([
      { name: 'event_time', type: 'date_nanos' },
      { name: 'message', type: 'keyword' },
    ]);
    const mockSetRuleParams = jest.fn();

    await act(async () => {
      render(
        <EsqlQueryExpression
          unifiedSearch={unifiedSearchMock}
          ruleInterval="1m"
          ruleThrottle="1m"
          alertNotifyWhen="onThrottleInterval"
          ruleParams={{
            ...defaultEsqlQueryExpressionParams,
            timeField: 'event_time',
            esqlQuery: { esql: 'FROM my_dataset | KEEP message' },
          }}
          setRuleParams={mockSetRuleParams}
          setRuleProperty={() => {}}
          errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
          data={dataMock}
          dataViews={dataViewMock}
          defaultActionGroupId=""
          actionGroups={[]}
          charts={chartsStartMock}
          onChangeMetaData={() => {}}
        />,
        {
          wrapper: AppWrapper,
        }
      );
    });

    expect(await screen.findByRole('option', { name: 'event_time' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'message' })).not.toBeInTheDocument();
    expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalledWith(
      expect.objectContaining({ esqlQuery: 'FROM my_dataset' })
    );
    expect(mockSetRuleParams).not.toHaveBeenCalledWith('timeField', undefined);
  });

  test.each([
    [
      'preselects the detected time field on a new rule',
      '',
      '@timestamp',
      [['timeField', '@timestamp']],
    ],
    ['keeps the current time field if still available', 'event.ingested', '@timestamp', []],
    [
      'switches to the detected time field if the current one is gone',
      'gone',
      '@timestamp',
      [['timeField', '@timestamp']],
    ],
    [
      'clears the time field if neither is available',
      'gone',
      'missing',
      [['timeField', undefined]],
    ],
  ])('%s', async (_, currentTimeField, detectedTimeField, expectedTimeFieldCalls) => {
    esqlUtilsMock.getESQLTimeField.mockResolvedValue(detectedTimeField);
    const mockSetRuleParams = jest.fn();

    await act(async () => {
      render(
        <EsqlQueryExpression
          unifiedSearch={unifiedSearchMock}
          ruleInterval="1m"
          ruleThrottle="1m"
          alertNotifyWhen="onThrottleInterval"
          ruleParams={{
            ...defaultEsqlQueryExpressionParams,
            timeField: currentTimeField,
            esqlQuery: { esql: 'FROM my_index' },
          }}
          setRuleParams={mockSetRuleParams}
          setRuleProperty={() => {}}
          errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
          data={dataMock}
          dataViews={dataViewMock}
          defaultActionGroupId=""
          actionGroups={[]}
          charts={chartsStartMock}
          onChangeMetaData={() => {}}
        />,
        {
          wrapper: AppWrapper,
        }
      );
    });

    await waitFor(() => expect(esqlUtilsMock.getEsqlSourceColumns).toHaveBeenCalled());
    const timeFieldCalls = mockSetRuleParams.mock.calls.filter(([param]) => param === 'timeField');
    expect(timeFieldCalls).toEqual(expectedTimeFieldCalls);
  });

  describe('time field error', () => {
    const TIME_FIELD_ERROR = 'Time field is required.';

    const renderWithoutTimeField = async (esql: string) => {
      esqlUtilsMock.getESQLTimeField.mockResolvedValue('missing');
      await act(async () => {
        render(
          <EsqlQueryExpression
            unifiedSearch={unifiedSearchMock}
            ruleInterval="1m"
            ruleThrottle="1m"
            alertNotifyWhen="onThrottleInterval"
            ruleParams={{
              ...defaultEsqlQueryExpressionParams,
              // The form clears the time field when none can be selected for the query
              timeField: undefined as unknown as string,
              esqlQuery: { esql },
            }}
            setRuleParams={jest.fn()}
            setRuleProperty={() => {}}
            errors={{
              esqlQuery: [],
              timeField: [TIME_FIELD_ERROR],
              timeWindowSize: [],
              groupBy: [],
            }}
            data={dataMock}
            dataViews={dataViewMock}
            defaultActionGroupId=""
            actionGroups={[]}
            charts={chartsStartMock}
            onChangeMetaData={() => {}}
          />,
          {
            wrapper: AppWrapper,
          }
        );
      });
    };

    it('shows the error when no time field can be selected for the query', async () => {
      await renderWithoutTimeField('FROM my_index');

      expect(await screen.findByText(TIME_FIELD_ERROR)).toBeInTheDocument();
      expect(screen.getByTestId('timeFieldSelect')).toBeInvalid();
    });

    it('does not show the error before a query was checked', async () => {
      await renderWithoutTimeField('');

      expect(screen.queryByText(TIME_FIELD_ERROR)).not.toBeInTheDocument();
    });
  });

  it('should render EsqlQueryRuleTypeExpression with expected components', () => {
    const result = render(
      <EsqlQueryExpression
        unifiedSearch={unifiedSearchMock}
        ruleInterval="1m"
        ruleThrottle="1m"
        alertNotifyWhen="onThrottleInterval"
        ruleParams={defaultEsqlQueryExpressionParams}
        setRuleParams={() => {}}
        setRuleProperty={() => {}}
        errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
        data={dataMock}
        dataViews={dataViewMock}
        defaultActionGroupId=""
        actionGroups={[]}
        charts={chartsStartMock}
        onChangeMetaData={() => {}}
      />,
      {
        wrapper: AppWrapper,
      }
    );

    expect(result.getByTestId('queryEsqlEditor')).toBeInTheDocument();
    expect(result.getByTestId('timeFieldSelect')).toBeInTheDocument();
    expect(result.getByTestId('timeWindowSizeNumber')).toBeInTheDocument();
    expect(result.getByTestId('timeWindowUnitSelect')).toBeInTheDocument();
    expect(result.getByTestId('groupByRadioGroup')).toBeInTheDocument();
    expect(result.queryByTestId('testQuerySuccess')).not.toBeInTheDocument();
    expect(result.queryByTestId('testQueryError')).not.toBeInTheDocument();
  });

  test('should render Test Query button disabled if alert params are invalid', async () => {
    hasExpressionValidationErrors.mockReturnValue(true);
    const result = render(
      <EsqlQueryExpression
        unifiedSearch={unifiedSearchMock}
        ruleInterval="1m"
        ruleThrottle="1m"
        alertNotifyWhen="onThrottleInterval"
        ruleParams={defaultEsqlQueryExpressionParams}
        setRuleParams={() => {}}
        setRuleProperty={() => {}}
        errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
        data={dataMock}
        dataViews={dataViewMock}
        defaultActionGroupId=""
        actionGroups={[]}
        charts={chartsStartMock}
        onChangeMetaData={() => {}}
      />,
      {
        wrapper: AppWrapper,
      }
    );

    const button = result.getByTestId('testQuery');
    expect(button).toBeInTheDocument();
    expect(button).toBeDisabled();
  });

  test('should show success message if Test Query is successful', async () => {
    const esql = dataMock.search.esql as jest.Mock;

    esql.mockResolvedValue({
      rawResponse: {
        type: 'datatable',
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: 'ecs.version', type: 'string' },
          { name: 'error.code', type: 'string' },
        ],
        values: [['2023-07-12T13:32:04.174Z', '1.8.0', null]],
      },
    });
    render(
      <EsqlQueryExpression
        unifiedSearch={unifiedSearchMock}
        ruleInterval="1m"
        ruleThrottle="1m"
        alertNotifyWhen="onThrottleInterval"
        ruleParams={defaultEsqlQueryExpressionParams}
        setRuleParams={() => {}}
        setRuleProperty={() => {}}
        errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
        data={dataMock}
        dataViews={dataViewMock}
        defaultActionGroupId=""
        actionGroups={[]}
        charts={chartsStartMock}
        onChangeMetaData={() => {}}
      />,
      {
        wrapper: AppWrapper,
      }
    );

    fireEvent.click(screen.getByTestId('testQuery'));
    await waitFor(() => expect(esql).toHaveBeenCalled());

    expect(screen.getByTestId('testQuerySuccess')).toBeInTheDocument();
    expect(screen.getByText('Query matched 1 documents in the last 15s.')).toBeInTheDocument();
    expect(screen.queryByTestId('testQueryError')).not.toBeInTheDocument();
  });

  test('should show grouped success message if Test Query is successful', async () => {
    const esql = dataMock.search.esql as jest.Mock;

    esql.mockResolvedValue({
      rawResponse: {
        type: 'datatable',
        columns: [
          { name: '@timestamp', type: 'date' },
          { name: 'ecs.version', type: 'string' },
          { name: 'error.code', type: 'string' },
        ],
        values: [['2023-07-12T13:32:04.174Z', '1.8.0', null]],
      },
    });
    render(
      <EsqlQueryExpression
        unifiedSearch={unifiedSearchMock}
        ruleInterval="1m"
        ruleThrottle="1m"
        alertNotifyWhen="onThrottleInterval"
        ruleParams={{ ...defaultEsqlQueryExpressionParams, groupBy: 'row' }}
        setRuleParams={() => {}}
        setRuleProperty={() => {}}
        errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
        data={dataMock}
        dataViews={dataViewMock}
        defaultActionGroupId=""
        actionGroups={[]}
        charts={chartsStartMock}
        onChangeMetaData={() => {}}
      />,
      {
        wrapper: AppWrapper,
      }
    );

    fireEvent.click(screen.getByTestId('testQuery'));
    await waitFor(() => expect(esql).toHaveBeenCalled());

    expect(screen.getByTestId('testQuerySuccess')).toBeInTheDocument();
    expect(screen.getByText('Query returned 1 rows in the last 15s.')).toBeInTheDocument();
    expect(screen.queryByTestId('testQueryError')).not.toBeInTheDocument();
  });

  test('should show error message if Test Query is throws error', async () => {
    const esql = dataMock.search.esql as jest.Mock;

    esql.mockRejectedValue('Error getting test results.!');

    const result = render(
      <EsqlQueryExpression
        unifiedSearch={unifiedSearchMock}
        ruleInterval="1m"
        ruleThrottle="1m"
        alertNotifyWhen="onThrottleInterval"
        ruleParams={defaultEsqlQueryExpressionParams}
        setRuleParams={() => {}}
        setRuleProperty={() => {}}
        errors={{ esqlQuery: [], timeField: [], timeWindowSize: [], groupBy: [] }}
        data={dataMock}
        dataViews={dataViewMock}
        defaultActionGroupId=""
        actionGroups={[]}
        charts={chartsStartMock}
        onChangeMetaData={() => {}}
      />,
      {
        wrapper: AppWrapper,
      }
    );

    fireEvent.click(result.getByTestId('testQuery'));
    await waitFor(() => expect(esql).toHaveBeenCalled());

    expect(result.queryByTestId('testQuerySuccess')).not.toBeInTheDocument();
    expect(result.getByTestId('testQueryError')).toBeInTheDocument();
  });

  test('getTimeFilter should return the correct filters', async () => {
    expect(getTimeFilter('@timestamp', '3h')).toEqual({
      timeFilter: {
        bool: {
          filter: [
            {
              range: {
                '@timestamp': {
                  format: 'strict_date_optional_time',
                  gt: '2020-02-09T20:15:41.941Z',
                  lte: '2020-02-09T23:15:41.941Z',
                },
              },
            },
          ],
        },
      },
      timeRange: { from: '2020-02-09T20:15:41.941Z', to: '2020-02-09T23:15:41.941Z' },
    });
  });
});
