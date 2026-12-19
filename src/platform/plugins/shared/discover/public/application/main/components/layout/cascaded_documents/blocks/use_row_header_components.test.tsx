/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type PropsWithChildren } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AggregateQuery } from '@kbn/es-query';
import { copyToClipboard, useIsWithinMaxBreakpoint } from '@elastic/eui';
import { createStubDataView } from '@kbn/data-views-plugin/common/stubs';
import type { DataViewField } from '@kbn/data-views-plugin/common';
import type { ESQLStatsQueryMeta } from '@kbn/esql-utils';
import { ESQLVariableType, type ESQLControlVariable } from '@kbn/esql-types';
import { DiscoverTestProvider } from '../../../../../../__mocks__/test_provider';
import { createDiscoverServicesMock } from '../../../../../../__mocks__/services';
import { createProfileStateRegistry } from '../../../../../../../common/context_awareness';
import {
  createInMemoryContextAwarenessToolkit,
  DataSourceCategory,
} from '../../../../../../context_awareness';
import { createProfileProviderSharedServicesMock } from '../../../../../../context_awareness/__mocks__';
import { createPatternsDataSourceProfileProvider } from '../../../../../../context_awareness/profile_providers/common/patterns_data_source_profile/profile';
import { useOptionalObservable } from '../../../../hooks/use_histogram_comparison_state';
import type { ESQLDataGroupNode } from './types';
import {
  useEsqlDataCascadeRowHeaderComponents,
  useEsqlDataCascadeRowActionHelpers,
} from './use_row_header_components';
import { MAX_AGGREGATE_FILTER_VALUES } from '../cascaded_documents_provider';

jest.mock(
  '../../../../../../context_awareness/profile_providers/common/sparkline_data_source_profile/sparkline_cell_renderer',
  () => ({
    SparklineRenderer: ({ comparison }: { comparison?: string }) => (
      <div data-test-subj="cascadeSparkline" data-comparison={comparison ?? 'none'} />
    ),
  })
);

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: jest.fn(),
  useIsWithinMaxBreakpoint: jest.fn().mockReturnValue(false),
}));

const mockUseIsWithinMaxBreakpoint = jest.mocked(useIsWithinMaxBreakpoint);

const services = createDiscoverServicesMock();

const TestProvider = ({ children }: PropsWithChildren) => (
  <DiscoverTestProvider services={services}>{children}</DiscoverTestProvider>
);

const queryMeta: ESQLStatsQueryMeta = {
  groupByFields: [{ field: 'category', type: 'column' }],
  appliedFunctions: [{ identifier: 'host', aggregation: 'values' }],
};

const rowData: ESQLDataGroupNode = {
  id: 'row-1',
  groupColumn: 'category',
  groupValue: 'category-a',
  aggregatedValues: {
    host: [0, '', 'host-1'],
  },
};

const TestComponent = () => {
  const { rowHeaderMeta } = useEsqlDataCascadeRowHeaderComponents(
    queryMeta,
    ['host'],
    function () {},
    new Map([['host', 'array']])
  );

  return rowHeaderMeta({ rowDepth: 0, rowData, nodePath: ['category'] });
};

describe('useEsqlDataCascadeRowHeaderComponents', () => {
  it('renders numeric zero values in array aggregations without losing blank placeholders', () => {
    render(<TestComponent />, { wrapper: TestProvider });

    expect(screen.getByText('0, (blank), host-1')).toBeInTheDocument();
  });

  describe('rowHeaderMeta', () => {
    const RowHeaderMetaTestComponent = ({
      metaQueryMeta,
      selectedColumns,
      metaRowData,
      columnTypes,
    }: {
      metaQueryMeta: ESQLStatsQueryMeta;
      selectedColumns: string[];
      metaRowData: ESQLDataGroupNode;
      columnTypes: Map<string, 'number' | 'array'>;
    }) => {
      const { rowHeaderMeta } = useEsqlDataCascadeRowHeaderComponents(
        metaQueryMeta,
        selectedColumns,
        function () {},
        columnTypes
      );

      return (
        <>
          {rowHeaderMeta({ rowDepth: 0, rowData: metaRowData, nodePath: ['category'] }).map(
            (slot, index) => (
              <React.Fragment key={index}>{slot}</React.Fragment>
            )
          )}
        </>
      );
    };

    it('renders "-" rather than "0" when a numeric aggregate holds null', () => {
      render(
        <RowHeaderMetaTestComponent
          metaQueryMeta={{
            groupByFields: [{ field: 'category', type: 'column' }],
            appliedFunctions: [{ identifier: 'avgBytes', aggregation: 'avg' }],
          }}
          selectedColumns={['avgBytes']}
          metaRowData={{
            id: 'row-null-num',
            groupColumn: 'category',
            groupValue: 'category-a',
            aggregatedValues: { avgBytes: null },
          }}
          columnTypes={new Map([['avgBytes', 'number']])}
        />,
        { wrapper: TestProvider }
      );

      expect(screen.getByText('-')).toBeInTheDocument();
      expect(screen.queryByText('0')).not.toBeInTheDocument();
    });

    it('renders "0" when a numeric aggregate genuinely holds zero', () => {
      render(
        <RowHeaderMetaTestComponent
          metaQueryMeta={{
            groupByFields: [{ field: 'category', type: 'column' }],
            appliedFunctions: [{ identifier: 'avgBytes', aggregation: 'avg' }],
          }}
          selectedColumns={['avgBytes']}
          metaRowData={{
            id: 'row-zero-num',
            groupColumn: 'category',
            groupValue: 'category-a',
            aggregatedValues: { avgBytes: 0 },
          }}
          columnTypes={new Map([['avgBytes', 'number']])}
        />,
        { wrapper: TestProvider }
      );

      expect(screen.getByText('0')).toBeInTheDocument();
    });

    it('renders "-" in an array badge when a VALUES aggregate is null across all rows', () => {
      const { container } = render(
        <RowHeaderMetaTestComponent
          metaQueryMeta={{
            groupByFields: [{ field: 'category', type: 'column' }],
            appliedFunctions: [{ identifier: 'host', aggregation: 'values' }],
          }}
          selectedColumns={['host']}
          metaRowData={{
            id: 'row-all-null-values',
            groupColumn: 'category',
            groupValue: 'category-a',
            aggregatedValues: { host: null },
          }}
          columnTypes={new Map()}
        />,
        { wrapper: TestProvider }
      );

      const badge = container.querySelector('.euiBadge');
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveTextContent('-');
      expect(screen.queryByText('0')).not.toBeInTheDocument();
    });
  });

  describe('rowHeaderTitle', () => {
    const RowHeaderTitleTestComponent = ({
      titleQueryMeta,
      titleRowData,
      nodePath,
    }: {
      titleQueryMeta: ESQLStatsQueryMeta;
      titleRowData: ESQLDataGroupNode;
      nodePath: string[];
    }) => {
      const { rowHeaderTitle } = useEsqlDataCascadeRowHeaderComponents(
        titleQueryMeta,
        [],
        function () {},
        new Map()
      );

      return <>{rowHeaderTitle({ rowData: titleRowData, nodePath })}</>;
    };

    it('renders the pattern cell renderer for a categorize-grouped row', () => {
      const categorizeQueryMeta: ESQLStatsQueryMeta = {
        groupByFields: [{ field: 'Pattern', type: 'categorize' }],
        appliedFunctions: [],
      };
      const categorizeRowData: ESQLDataGroupNode = {
        id: 'row-pattern',
        groupColumn: 'Pattern',
        groupValue: 'user .* logged in',
        aggregatedValues: {},
      };

      render(
        <RowHeaderTitleTestComponent
          titleQueryMeta={categorizeQueryMeta}
          titleRowData={categorizeRowData}
          nodePath={['Pattern']}
        />,
        { wrapper: TestProvider }
      );

      expect(
        screen.getByTestId('row-pattern-dscCascadeRowTitlePatternCellRenderer')
      ).toBeInTheDocument();
    });

    it('renders plain text (not the pattern cell renderer) for a non-categorize-grouped row', () => {
      render(
        <RowHeaderTitleTestComponent
          titleQueryMeta={queryMeta}
          titleRowData={rowData}
          nodePath={['category']}
        />,
        { wrapper: TestProvider }
      );

      expect(screen.getByText('category-a')).toBeInTheDocument();
      expect(
        screen.queryByTestId('row-1-dscCascadeRowTitlePatternCellRenderer')
      ).not.toBeInTheDocument();
    });
  });

  describe('histogram comparison', () => {
    const categorizeQueryMeta: ESQLStatsQueryMeta = {
      groupByFields: [{ field: 'Pattern', type: 'categorize' }],
      appliedFunctions: [
        { identifier: 'Count', aggregation: 'count' },
        { identifier: 'Sparkline', aggregation: 'sparkline' },
      ],
    };
    const patternRowData: ESQLDataGroupNode = {
      id: 'row-pattern',
      groupColumn: 'Pattern',
      groupValue: 'user .* logged in',
      aggregatedValues: {
        Count: 3000,
        Sparkline: [1, 2],
      },
    };

    const selectedColumns = ['Count', 'Sparkline'];
    const togglePopover = jest.fn();
    const columnTypes = new Map<string, 'number' | 'array'>([['Sparkline', 'array']]);

    const createComparison = () => {
      const toolkit = createInMemoryContextAwarenessToolkit({
        profileStateRegistry: createProfileStateRegistry(),
      });
      const { profile } = createPatternsDataSourceProfileProvider(
        createProfileProviderSharedServicesMock()
      );
      const profileContext = {
        context: {
          category: DataSourceCategory.Default,
          patternColumns: ['Pattern'],
          sparklineColumns: ['Sparkline'],
        },
        toolkit,
      };
      const params = {
        dataView: createStubDataView({ spec: {} }),
        query: {
          esql: 'FROM logs | STATS Count = COUNT(*), Sparkline = SPARKLINE(COUNT(*), @timestamp, 40, ?_tstart, ?_tend) BY Pattern = CATEGORIZE(message)',
        },
        isHistogramComparisonAvailable: true,
      };
      const configureRow = profile.getCascadeRowHeaderConfiguration?.(
        () => undefined,
        profileContext
      )(params);
      const controller = profile.getHistogramComparison?.(() => undefined, profileContext)(params);
      return { configureRow, key$: controller?.key$ };
    };

    const ComparisonTestComponent = ({
      comparison,
      testRowData = patternRowData,
    }: {
      comparison?: ReturnType<typeof createComparison>;
      testRowData?: ESQLDataGroupNode;
    }) => {
      const comparisonKey = useOptionalObservable(comparison?.key$);
      const { rowActions, rowHeaderMeta, rowHeaderTitle } = useEsqlDataCascadeRowHeaderComponents(
        categorizeQueryMeta,
        selectedColumns,
        togglePopover,
        columnTypes,
        comparison?.configureRow,
        comparisonKey
      );
      const actions = rowActions({ rowData: testRowData, nodePath: ['Pattern'] });

      return (
        <>
          {rowHeaderTitle({ rowData: testRowData, nodePath: ['Pattern'] })}
          <div data-test-subj="row-sections">
            {rowHeaderMeta({ rowData: testRowData, rowDepth: 0, nodePath: ['Pattern'] }).map(
              (slot, index) => (
                <React.Fragment key={index}>{slot}</React.Fragment>
              )
            )}
          </div>
          <div data-test-subj="row-actions">
            {actions.map((action) => (
              <React.Fragment key={action['data-test-subj']}>
                <button
                  aria-label={action['aria-label']}
                  data-test-subj={action['data-test-subj']}
                  data-icon-type={action.iconType}
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
                <span data-test-subj={`${action['data-test-subj']}-tooltip`}>
                  {action.tooltipContent}
                </span>
              </React.Fragment>
            ))}
          </div>
        </>
      );
    };

    it('only renders the row menu action without a comparison', () => {
      render(<ComparisonTestComponent />, { wrapper: TestProvider });

      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(
        screen.getByTestId('row-pattern-dscCascadeRowContextActionButton')
      ).toBeInTheDocument();
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute('data-comparison', 'none');
    });

    it('renders an eye action before the row menu and toggles the row', async () => {
      render(<ComparisonTestComponent comparison={createComparison()} />, {
        wrapper: TestProvider,
      });

      const actions = screen.getByTestId('row-actions');
      const compareButton = screen.getByTestId('row-pattern-dscCascadeRowCompareWithTotalButton');
      const menuButton = screen.getByTestId('row-pattern-dscCascadeRowContextActionButton');
      expect(actions).toContainElement(compareButton);
      expect(compareButton.compareDocumentPosition(menuButton)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
      expect(compareButton).toHaveAccessibleName('Compare with total');
      expect(
        screen.getByTestId('row-pattern-dscCascadeRowCompareWithTotalButton-tooltip')
      ).toHaveTextContent(
        'Show this pattern on the histogram to compare with total document volume.'
      );
      expect(compareButton).toHaveAttribute('data-icon-type', 'eye');
      expect(compareButton).not.toHaveTextContent('Compare');
      expect(
        screen.queryByTestId('row-pattern-dscCascadeRowComparingBadge')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute(
        'data-comparison',
        'unselected'
      );

      await userEvent.click(compareButton);

      expect(compareButton).toHaveAccessibleName('Stop comparing with total');
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute('data-comparison', 'selected');
    });

    it('offers to stop comparing on the selected row', async () => {
      render(<ComparisonTestComponent comparison={createComparison()} />, {
        wrapper: TestProvider,
      });
      await userEvent.click(screen.getByRole('button', { name: 'Compare with total' }));

      expect(
        screen.queryByTestId('row-pattern-dscCascadeRowComparingBadge')
      ).not.toBeInTheDocument();
      const stopButton = screen.getByRole('button', { name: 'Stop comparing with total' });
      expect(
        screen.getByTestId('row-pattern-dscCascadeRowCompareWithTotalButton-tooltip')
      ).toHaveTextContent('Stop comparing this pattern with total document volume.');
      expect(stopButton).toHaveAttribute('data-icon-type', 'eyeSlash');
      expect(stopButton).not.toHaveTextContent('Stop comparing');
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute('data-comparison', 'selected');
      await userEvent.click(stopButton);
      expect(stopButton).toHaveAttribute('data-icon-type', 'eye');
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute(
        'data-comparison',
        'unselected'
      );
    });

    it('switches the eye icon and sparkline together between rows', async () => {
      const comparison = createComparison();
      render(
        <>
          <ComparisonTestComponent comparison={comparison} />
          <ComparisonTestComponent
            comparison={comparison}
            testRowData={{ ...patternRowData, id: 'other', groupValue: 'failed .* login' }}
          />
        </>,
        { wrapper: TestProvider }
      );
      const [first, second] = screen.getAllByRole('button', { name: 'Compare with total' });
      const [firstSparkline, secondSparkline] = screen.getAllByTestId('cascadeSparkline');
      await userEvent.click(first);
      expect(first).toHaveAttribute('data-icon-type', 'eyeSlash');
      expect(firstSparkline).toHaveAttribute('data-comparison', 'selected');
      await userEvent.click(second);
      expect(first).toHaveAttribute('data-icon-type', 'eye');
      expect(firstSparkline).toHaveAttribute('data-comparison', 'unselected');
      expect(second).toHaveAttribute('data-icon-type', 'eyeSlash');
      expect(secondSparkline).toHaveAttribute('data-comparison', 'selected');
    });

    it('does not offer a comparison on mobile, where the cascade hides actions in a menu', () => {
      mockUseIsWithinMaxBreakpoint.mockReturnValueOnce(true);
      render(<ComparisonTestComponent comparison={createComparison()} />, {
        wrapper: TestProvider,
      });

      expect(
        screen.queryByTestId('row-pattern-dscCascadeRowCompareWithTotalButton')
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId('row-pattern-dscCascadeRowContextActionButton')
      ).toBeInTheDocument();
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute('data-comparison', 'none');
    });

    it('keeps the selected sparkline highlighted on mobile', async () => {
      const comparison = createComparison();
      const view = render(<ComparisonTestComponent comparison={comparison} />, {
        wrapper: TestProvider,
      });
      await userEvent.click(screen.getByRole('button', { name: 'Compare with total' }));
      mockUseIsWithinMaxBreakpoint.mockReturnValueOnce(true);
      view.rerender(<ComparisonTestComponent comparison={comparison} />);
      expect(
        screen.queryByTestId('row-pattern-dscCascadeRowCompareWithTotalButton')
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId('row-pattern-dscCascadeRowContextActionButton')
      ).toBeInTheDocument();
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute('data-comparison', 'selected');
    });

    it('does not offer a comparison for a row without a pattern', () => {
      render(
        <ComparisonTestComponent
          comparison={createComparison()}
          testRowData={{ ...patternRowData, groupValue: '' }}
        />,
        { wrapper: TestProvider }
      );

      expect(
        screen.queryByTestId('row-pattern-dscCascadeRowCompareWithTotalButton')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('cascadeSparkline')).toHaveAttribute('data-comparison', 'none');
    });
  });
});

describe('useEsqlDataCascadeRowActionHelpers', () => {
  const dataView = createStubDataView({ spec: {} });

  const RowActionsTestComponent = ({
    editorQuery,
    openInNewTab,
    updateESQLQuery,
    groupId = 'clientip',
    groupValue = '192.168.1.1',
    aggregatedValues = {},
    esqlVariables,
  }: {
    editorQuery: AggregateQuery;
    openInNewTab: (...args: unknown[]) => Promise<void>;
    updateESQLQuery: (...args: unknown[]) => void;
    groupId?: string;
    groupValue?: string;
    aggregatedValues?: ESQLDataGroupNode['aggregatedValues'];
    esqlVariables?: ESQLControlVariable[];
  }) => {
    const { renderRowActionPopover, togglePopover } = useEsqlDataCascadeRowActionHelpers({
      dataView,
      esqlVariables,
      editorQuery,
      statsFieldSummary: undefined,
      updateESQLQuery,
      openInNewTab,
    });

    return (
      <div>
        <button onClick={togglePopover.bind({ groupId, groupValue, aggregatedValues })}>
          toggle row actions
        </button>
        {renderRowActionPopover()}
      </div>
    );
  };

  const openRowActionsMenu = async () => {
    const user = userEvent.setup();
    await user.click(screen.getByText('toggle row actions'));
    return screen.findByTestId('dscCascadeRowContextActionMenu');
  };

  it('copies the row group value to the clipboard when "Copy to clipboard" is clicked', async () => {
    const editorQuery: AggregateQuery = {
      esql: 'FROM logstash-* | STATS count = COUNT(bytes) BY clientip',
    };
    const updateESQLQuery = jest.fn();
    const openInNewTab = jest.fn();

    render(
      <RowActionsTestComponent
        editorQuery={editorQuery}
        openInNewTab={openInNewTab}
        updateESQLQuery={updateESQLQuery}
      />,
      { wrapper: TestProvider }
    );

    await openRowActionsMenu();

    const user = userEvent.setup();
    await user.click(screen.getByTestId('dscCascadeRowContextActionCopyToClipboard'));

    expect(copyToClipboard).toHaveBeenCalledWith('192.168.1.1');
    expect(screen.queryByTestId('dscCascadeRowContextActionMenu')).not.toBeInTheDocument();
  });

  it('calls updateESQLQuery with a "filter in" clause appended when "Filter in" is clicked', async () => {
    const editorQuery: AggregateQuery = {
      esql: 'FROM logstash-* | STATS count = COUNT(bytes) BY ??field',
    };
    const esqlVariables: ESQLControlVariable[] = [
      { key: 'field', type: ESQLVariableType.FIELDS, value: 'clientip' },
    ];
    const updateESQLQuery = jest.fn();
    const openInNewTab = jest.fn();

    render(
      <RowActionsTestComponent
        editorQuery={editorQuery}
        esqlVariables={esqlVariables}
        groupId="??field"
        openInNewTab={openInNewTab}
        updateESQLQuery={updateESQLQuery}
      />,
      { wrapper: TestProvider }
    );

    await openRowActionsMenu();

    const user = userEvent.setup();
    await user.click(screen.getByTestId('dscCascadeRowContextActionFilterIn'));

    expect(updateESQLQuery).toHaveBeenCalledWith(
      'FROM logstash-* | WHERE clientip == "192.168.1.1" | STATS count = COUNT(bytes) BY ??field'
    );
    expect(screen.queryByTestId('dscCascadeRowContextActionMenu')).not.toBeInTheDocument();
  });

  it('calls updateESQLQuery with a "filter out" clause appended when "Filter out" is clicked', async () => {
    const editorQuery: AggregateQuery = {
      esql: 'FROM logstash-* | STATS count = COUNT(bytes) BY ??field',
    };
    const esqlVariables: ESQLControlVariable[] = [
      { key: 'field', type: ESQLVariableType.FIELDS, value: 'clientip' },
    ];
    const updateESQLQuery = jest.fn();
    const openInNewTab = jest.fn();

    render(
      <RowActionsTestComponent
        editorQuery={editorQuery}
        esqlVariables={esqlVariables}
        groupId="??field"
        openInNewTab={openInNewTab}
        updateESQLQuery={updateESQLQuery}
      />,
      { wrapper: TestProvider }
    );

    await openRowActionsMenu();

    const user = userEvent.setup();
    await user.click(screen.getByTestId('dscCascadeRowContextActionFilterOut'));

    expect(updateESQLQuery).toHaveBeenCalledWith(
      'FROM logstash-* | WHERE clientip != "192.168.1.1" | STATS count = COUNT(bytes) BY ??field'
    );
    expect(screen.queryByTestId('dscCascadeRowContextActionMenu')).not.toBeInTheDocument();
  });

  it('opens a new tab with a rewritten MATCH query when "Open in new tab" is clicked for a CATEGORIZE grouping', async () => {
    const editorQuery: AggregateQuery = {
      esql: 'FROM logstash-* | STATS count = COUNT(bytes) BY CATEGORIZE(message)',
    };
    const updateESQLQuery = jest.fn();
    const openInNewTab = jest.fn();

    render(
      <RowActionsTestComponent
        editorQuery={editorQuery}
        openInNewTab={openInNewTab}
        updateESQLQuery={updateESQLQuery}
        groupId="CATEGORIZE(message)"
        groupValue="some random pattern"
      />,
      { wrapper: TestProvider }
    );

    await openRowActionsMenu();

    const user = userEvent.setup();
    await user.click(screen.getByTestId('dscCascadeRowContextActionOpenInNewTab'));

    expect(openInNewTab).toHaveBeenCalledWith({
      appState: {
        query: {
          esql: 'FROM logstash-* | WHERE MATCH(message, "some random pattern", {"auto_generate_synonyms_phrase_query": FALSE, "fuzziness": 0, "operator": "AND"})',
        },
      },
    });
  });

  describe('when "Open in new tab" is clicked for a TS query', () => {
    const mockDataViewFields = (tagsField: Partial<DataViewField>) => {
      jest.spyOn(dataView.fields, 'getByName').mockImplementation(
        (fieldName) =>
          ({
            name: fieldName,
            type: 'string',
            esTypes: ['keyword'],
            aggregatable: true,
            searchable: true,
            filterable: true,
            ...(fieldName === 'tags' ? tagsField : {}),
          }) as unknown as DataViewField
      );
    };

    const openInNewTabForTsQuery = async (displayedValues: string[] = ['info']) => {
      const openInNewTab = jest.fn();

      render(
        <RowActionsTestComponent
          editorQuery={{ esql: 'TS logstash-* | STATS values(tags) BY clientip' }}
          openInNewTab={openInNewTab}
          updateESQLQuery={jest.fn()}
          aggregatedValues={{ 'values(tags)': displayedValues }}
        />,
        { wrapper: TestProvider }
      );

      await openRowActionsMenu();

      const user = userEvent.setup();
      await user.click(screen.getByTestId('dscCascadeRowContextActionOpenInNewTab'));

      return openInNewTab;
    };

    it('opens a new tab with MV_INTERSECTS for the values displayed when the field is a text field that is not aggregatable', async () => {
      mockDataViewFields({ esTypes: ['text'], aggregatable: false });

      const openInNewTab = await openInNewTabForTsQuery();

      expect(openInNewTab).toHaveBeenCalledWith({
        appState: {
          query: {
            esql: 'FROM logstash-* | WHERE clientip == "192.168.1.1" AND MV_INTERSECTS(tags, ["info"])',
          },
        },
      });
    });

    it('opens a new tab on the group alone when the row displays more values than the cap, matching what the cascade fetched', async () => {
      mockDataViewFields({});

      const openInNewTab = await openInNewTabForTsQuery(
        Array.from({ length: MAX_AGGREGATE_FILTER_VALUES + 1 }, (_, idx) => `tag-${idx}`)
      );

      expect(openInNewTab).toHaveBeenCalledWith({
        appState: {
          query: { esql: 'FROM logstash-* | WHERE clientip == "192.168.1.1"' },
        },
      });
    });

    it('opens a new tab with MV_INTERSECTS for the values displayed when the field is an aggregatable keyword field', async () => {
      mockDataViewFields({});

      const openInNewTab = await openInNewTabForTsQuery();

      expect(openInNewTab).toHaveBeenCalledWith({
        appState: {
          query: {
            esql: 'FROM logstash-* | WHERE clientip == "192.168.1.1" AND MV_INTERSECTS(tags, ["info"])',
          },
        },
      });
    });
  });
});
