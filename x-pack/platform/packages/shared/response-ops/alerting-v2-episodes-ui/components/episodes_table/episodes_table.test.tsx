/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { I18nProvider } from '@kbn/i18n-react';
import { UnifiedDataTable, getRowHeight } from '@kbn/unified-data-table';
import { createEpisodeActions } from '../../actions';
import { useFetchAlertingEpisodesQuery } from '../../hooks/use_fetch_alerting_episodes_query';
import { useAlertingRulesCache } from '../../hooks/use_alerting_rules_cache';
import { AlertHostProvider, type AlertHostContextValue } from '../../context/alert_host_context';
import { EpisodeGroupingCell, EpisodeRuleCell } from '../episodes_table_cell_renderers';
import { ClassicAlertDetailsFlyoutContent } from '../classic_alert_details_flyout';
import { AlertEpisodeDetailsFlyoutContent } from '../details/details_flyout';
import { AlertDetailsFrame } from '../details/alert_details_frame';
import { setUpDataCascadeJsdomLayout } from '../grouping/data_cascade_test_setup';
import {
  EpisodesTable,
  type EpisodesTableProps,
  type EpisodesTableServices,
} from './episodes_table';
import {
  DEFAULT_EPISODES_TABLE_SORT,
  DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS,
} from '../../utils/episodes_table_config';

// Captures the column selector's drag handler, since drag-and-drop can't measure layout in jsdom.
let mockColumnSelectorDragEnd: ((result: unknown) => void) | undefined;
jest.mock('@elastic/eui/test-env/components/drag_and_drop', () => {
  const actual = jest.requireActual('@elastic/eui/test-env/components/drag_and_drop');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    EuiDragDropContext: (props: { onDragEnd: (result: unknown) => void }) => {
      mockColumnSelectorDragEnd = props.onDragEnd;
      return createElement(actual.EuiDragDropContext, props);
    },
  };
});

const episode = (id: string) => ({ 'episode.id': id, 'rule.id': `rule-${id}` });

const setEpisodes = (data: Array<ReturnType<typeof episode>>) => {
  (useFetchAlertingEpisodesQuery as unknown as jest.Mock).mockReturnValue({
    data,
    dataView: { timeFieldName: '@timestamp' },
    isLoading: false,
    error: null,
    sourceErrors: [],
    refetch: jest.fn(),
  });
};

const setRulesCache = (rulesCache: Record<string, unknown>) => {
  (useAlertingRulesCache as unknown as jest.Mock).mockReturnValue({ rulesCache, loading: false });
};

const ruleCellProps = () => {
  const { calls } = (EpisodeRuleCell as unknown as jest.Mock).mock;
  return calls[calls.length - 1][0];
};

const lastGridProps = () => {
  const { calls } = (UnifiedDataTable as unknown as jest.Mock).mock;
  return calls[calls.length - 1][0];
};

jest.mock('@kbn/unified-data-table', () => ({
  DataLoadingState: { loading: 'loading', loaded: 'loaded' },
  ROWS_HEIGHT_OPTIONS: { auto: -1, single: 1, default: 3 },
  RowHeightSettings: jest.fn(() => null),
  UnifiedDataTable: jest.fn(
    (props: {
      className?: string;
      externalAdditionalControls?: React.ReactNode;
      renderCustomToolbar?: (toolbar: {
        toolbarProps: Record<string, unknown>;
        gridProps: Record<string, unknown>;
      }) => React.ReactNode;
    }) => (
      <div className={props.className} data-test-subj="mockUnifiedDataTable">
        {props.renderCustomToolbar
          ? props.renderCustomToolbar({
              toolbarProps: {},
              gridProps: { additionalControls: props.externalAdditionalControls },
            })
          : null}
      </div>
    )
  ),
  getRenderCustomToolbarWithElements: jest.fn(
    ({ leftSide }: { leftSide: React.ReactNode }) =>
      ({
        toolbarProps,
        gridProps,
      }: {
        toolbarProps: {
          columnControl?: React.ReactNode;
          columnSortingControl?: React.ReactNode;
          displayControl?: React.ReactNode;
          keyboardShortcutsControl?: React.ReactNode;
          fullScreenControl?: React.ReactNode;
        };
        gridProps?: { additionalControls?: React.ReactNode };
      }) => (
        <>
          {leftSide}
          {gridProps?.additionalControls}
          {toolbarProps.columnControl}
          {toolbarProps.columnSortingControl}
          {toolbarProps.displayControl}
          {toolbarProps.keyboardShortcutsControl}
          {toolbarProps.fullScreenControl}
        </>
      )
  ),
  getRowHeight: jest.fn(() => 1),
}));

const ackAction = {
  id: 'ACK',
  order: 10,
  displayName: 'Acknowledge',
  iconType: 'checkCircle',
  isCompatible: () => true,
  execute: jest.fn(),
};
const discoverAction = {
  id: 'DISCOVER',
  order: 20,
  displayName: 'Open in Discover',
  iconType: 'discoverApp',
  enforcesOwnPrivileges: true,
  isCompatible: () => true,
  execute: jest.fn(),
};

jest.mock('../../actions', () => ({
  ...jest.requireActual('../../actions'),
  createEpisodeActions: jest.fn(() => [ackAction, discoverAction]),
}));

jest.mock('../episodes_table_cell_renderers', () => {
  const actual = jest.requireActual('../episodes_table_cell_renderers');
  return {
    ...actual,
    EpisodeRuleCell: jest.fn(() => null),
    EpisodeGroupingCell: jest.fn(() => null),
  };
});

jest.mock('../classic_alert_details_flyout', () => ({
  CLASSIC_ALERT_DETAILS_FLYOUT_TEST_SUBJ: 'classicFlyout',
  ClassicAlertDetailsFlyoutContent: jest.fn(() => null),
}));

jest.mock('../details/details_flyout', () => ({
  ALERT_EPISODE_DETAILS_FLYOUT_TEST_SUBJ: 'episodeFlyout',
  AlertEpisodeDetailsFlyoutContent: jest.fn(() => null),
}));

jest.mock('../details/alert_details_frame', () => ({
  AlertDetailsFrame: jest.fn(({ children }: { children: React.ReactNode }) => children),
}));

jest.mock('@kbn/cell-actions', () => ({
  CellActionsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../hooks/use_fetch_alerting_episodes_query', () => ({
  useFetchAlertingEpisodesQuery: jest.fn(),
}));

jest.mock('../../hooks/use_alerting_rules_cache', () => ({
  useAlertingRulesCache: jest.fn(() => ({ rulesCache: {}, loading: false })),
}));

const emptySourceDataViews = new Map();
jest.mock('../../hooks/use_alerting_rule_source_data_views', () => ({
  useAlertingRuleSourceDataViews: jest.fn(() => emptySourceDataViews),
}));

jest.mock('../../hooks/use_invalidate_episode_queries', () => ({
  useInvalidateEpisodeQueries: jest.fn(() => jest.fn()),
}));

const services = {
  uiActions: { getTriggerCompatibleActions: jest.fn() },
  http: {},
  notifications: {},
  application: { capabilities: {} },
  dataViews: {},
} as unknown as EpisodesTableServices;

const renderTable = (
  props: Partial<EpisodesTableProps> = {},
  host: AlertHostContextValue = { canWriteAlerts: true }
) =>
  render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <AlertHostProvider value={host}>
          <EpisodesTable
            services={services}
            filterState={{}}
            timeRange={{ from: 'now-15m', to: 'now' }}
            {...props}
          />
        </AlertHostProvider>
      </QueryClientProvider>
    </I18nProvider>
  );

describe('EpisodesTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockColumnSelectorDragEnd = undefined;
    (getRowHeight as unknown as jest.Mock).mockReturnValue(1);
    setEpisodes([]);
    setRulesCache({});
  });

  it('always shows the loaded alert count in the toolbar', () => {
    renderTable();

    expect(screen.getByTestId('alertEpisodesItemCount')).toBeInTheDocument();
  });

  it('does not show the error callout when the alerts load fine', () => {
    renderTable();

    expect(screen.queryByTestId('alertingV2EpisodesListFetchError')).not.toBeInTheDocument();
  });

  it('shows the error callout above the loaded alerts when a source fails', () => {
    const mockRefetch = jest.fn();
    jest.mocked(useFetchAlertingEpisodesQuery).mockReturnValue({
      data: [episode('1')],
      dataView: { timeFieldName: '@timestamp' },
      isLoading: false,
      error: null,
      sourceErrors: [
        {
          sourceId: 'v1',
          error: Object.assign(new Error('classic failed'), { response: { status: 500 } }),
        },
      ],
      refetch: mockRefetch,
    } as unknown as ReturnType<typeof useFetchAlertingEpisodesQuery>);

    renderTable();

    expect(screen.getByTestId('alertingV2EpisodesListFetchError')).toHaveTextContent(
      'Unable to load alerts'
    );
    expect(lastGridProps().rows).toHaveLength(1);

    fireEvent.click(screen.getByTestId('alertingV2EpisodesListFetchError-retry'));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it('renders no extra toolbar controls when the host supplies none', () => {
    renderTable();

    expect(screen.queryByTestId('hostToolbarControl')).not.toBeInTheDocument();
  });

  it('renders the host toolbar controls when supplied', () => {
    renderTable({
      renderAdditionalToolbarControls: () => <button data-test-subj="hostToolbarControl" />,
    });

    expect(screen.getByTestId('hostToolbarControl')).toBeInTheDocument();
  });

  it("seeds an uncontrolled row height from the grid's own stored value", () => {
    renderTable();

    expect(getRowHeight).toHaveBeenCalledWith(
      expect.objectContaining({ consumer: 'alertingV2Alerts' })
    );
    expect(lastGridProps().rowHeightState).toBe(1);
  });

  it('falls back to host-provided rule links when none are passed', () => {
    const getRuleDetailsHref = jest.fn(() => '/rule/1');
    renderTable({}, { getRuleDetailsHref });

    const renderRuleCell = lastGridProps().externalCustomRenderers['rule.id'];
    render(<I18nProvider>{renderRuleCell({ row: { flattened: {} } })}</I18nProvider>);

    expect(ruleCellProps().getRuleDetailsHref).toBe(getRuleDetailsHref);
  });

  it('prefers an explicitly passed rule link over the host default', () => {
    const fromContext = jest.fn();
    const fromProp = jest.fn();
    renderTable({ getRuleDetailsHref: fromProp }, { getRuleDetailsHref: fromContext });

    const renderRuleCell = lastGridProps().externalCustomRenderers['rule.id'];
    render(<I18nProvider>{renderRuleCell({ row: { flattened: {} } })}</I18nProvider>);

    expect(ruleCellProps().getRuleDetailsHref).toBe(fromProp);
  });

  it('wires the grouping column as a non-sortable column with EpisodeGroupingCell', () => {
    const cachedRule = { id: 'rule-1', metadata: { name: 'Cached rule' } };
    setRulesCache({ 'rule-1': cachedRule });
    renderTable();

    const column = lastGridProps().customGridColumnsConfiguration.grouping({
      column: { id: 'grouping', isSortable: true },
    });
    expect(column).toEqual({
      id: 'grouping',
      displayAsText: 'Grouping',
      isSortable: false,
    });

    const renderGroupingCell = lastGridProps().externalCustomRenderers.grouping;
    render(<I18nProvider>{renderGroupingCell({ row: { flattened: {} } })}</I18nProvider>);

    const { calls } = (EpisodeGroupingCell as unknown as jest.Mock).mock;
    expect(calls[calls.length - 1][0]).toEqual(
      expect.objectContaining({
        rulesCache: { 'rule-1': cachedRule },
        isLoadingRules: false,
        sourceDataViewsByRule: expect.any(Map),
      })
    );
  });

  it('uses the supplied row height when controlled', () => {
    renderTable({ rowHeight: 5, onRowHeightChange: jest.fn() });

    expect(lastGridProps().rowHeightState).toBe(5);
  });

  it('renders every loaded alert in one scrolling grid', () => {
    renderTable();

    expect(lastGridProps().paginationMode).toBe('singlePage');
  });

  it('reports a stable configRowHeight so the grid keeps the stored line count', () => {
    renderTable({ rowHeight: 5, onRowHeightChange: jest.fn() });

    expect(lastGridProps().configRowHeight).toBe(3);
  });

  it('claims a total above the cap so the grid shows its limited-results footer', () => {
    setEpisodes([episode('a'), episode('b')]);
    renderTable({ fetchSize: 2 });

    expect(lastGridProps().totalHits).toBe(3);
  });

  it('reports the loaded row count when the list is under the cap', () => {
    setEpisodes([episode('a'), episode('b')]);
    renderTable({ fetchSize: 100 });

    expect(lastGridProps().totalHits).toBe(2);
  });

  it('reports the real row count when the limited-results notice is off', () => {
    setEpisodes([episode('a'), episode('b')]);
    renderTable({ fetchSize: 2, showLimitedResultsNotice: false });

    expect(lastGridProps().totalHits).toBe(2);
  });

  it('builds the standard actions when the host passes none', () => {
    setEpisodes([episode('a')]);
    renderTable();

    expect(lastGridProps().rowAdditionalLeadingControls.map((c: { id: string }) => c.id)).toEqual([
      'ACK',
      'DISCOVER',
    ]);
  });

  it('offers bulk actions by default', () => {
    setEpisodes([episode('a')]);
    renderTable();

    expect(lastGridProps().customBulkActions.length).toBeGreaterThan(0);
  });

  it('builds the actions with write privilege when the host reports it', () => {
    setEpisodes([episode('a')]);
    renderTable();

    expect(jest.mocked(createEpisodeActions)).toHaveBeenCalledWith(
      expect.objectContaining({ canWriteNativeEpisodes: true })
    );
  });

  it('builds the actions without write privilege when the host reports read-only', () => {
    setEpisodes([episode('a')]);
    renderTable({}, { canWriteAlerts: false });

    expect(jest.mocked(createEpisodeActions)).toHaveBeenCalledWith(
      expect.objectContaining({ canWriteNativeEpisodes: false })
    );
  });

  it('builds the actions without write privilege when the host supplies none', () => {
    setEpisodes([episode('a')]);
    renderTable({}, {});

    expect(jest.mocked(createEpisodeActions)).toHaveBeenCalledWith(
      expect.objectContaining({ canWriteNativeEpisodes: undefined })
    );
  });

  it('says results are capped when the host shows the limited-results notice', () => {
    setEpisodes([episode('a'), episode('b')]);
    renderTable({ fetchSize: 2 });

    expect(screen.getByTestId('alertEpisodesItemCount')).toHaveTextContent('Showing first 2');
  });

  it('never says results are capped when the host opted out of the notice', () => {
    setEpisodes([episode('a'), episode('b')]);
    renderTable({ fetchSize: 2, showLimitedResultsNotice: false });

    expect(screen.getByTestId('alertEpisodesItemCount')).toHaveTextContent('Showing 2');
  });

  it('labels the grid with a generated id rather than a fixed one', () => {
    const { container } = renderTable();

    const labelId = lastGridProps().ariaLabelledBy;
    expect(labelId).not.toBe('alertingEpisodesTableAriaLabel');
    expect(container.querySelector(`span[id="${labelId}"]`)).toBeInTheDocument();
  });

  const openColumnSelector = async () => {
    fireEvent.click(screen.getByTestId('dataGridColumnSelectorButton'));
    await screen.findByTestId('dataGridColumnSelectorSearch');
  };

  describe('column visibility', () => {
    it("disables the grid's column selector", () => {
      renderTable();

      expect(lastGridProps().isColumnSelectorEnabled).toBe(false);
    });

    it('keeps the header remove action on every non-time column', () => {
      renderTable();

      DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS.forEach((id) => {
        const column = lastGridProps().customGridColumnsConfiguration[id]({
          column: { id, actions: { showHide: { label: 'Remove column' } } },
        });
        expect(column.actions.showHide).toEqual({ label: 'Remove column' });
      });
    });

    it('leaves columns without actions untouched', () => {
      renderTable();

      DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS.forEach((id) => {
        const column = lastGridProps().customGridColumnsConfiguration[id]({
          column: { id, actions: false },
        });
        expect(column.actions).toBe(false);
      });
    });

    it('lists every column in the selector, including hidden ones, but not the time column', async () => {
      renderTable({ visibleColumns: ['reason'], onVisibleColumnsChange: jest.fn() });
      await openColumnSelector();

      DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS.forEach((id) => {
        expect(screen.getByTestId(`dataGridColumnSelectorColumnItem-${id}`)).toBeInTheDocument();
      });
      expect(
        screen.queryByTestId('dataGridColumnSelectorColumnItem-@timestamp')
      ).not.toBeInTheDocument();
    });

    it('reports the remaining columns when one is toggled off', async () => {
      const onVisibleColumnsChange = jest.fn();
      renderTable({ visibleColumns: ['tags', 'reason'], onVisibleColumnsChange });
      await openColumnSelector();

      fireEvent.click(screen.getByTestId('dataGridColumnSelectorToggleColumnVisibility-tags'));

      expect(onVisibleColumnsChange).toHaveBeenCalledWith(['reason']);
    });

    it('reports every column on Show all and none on Hide all', async () => {
      const onVisibleColumnsChange = jest.fn();
      renderTable({ visibleColumns: ['tags'], onVisibleColumnsChange });
      await openColumnSelector();

      fireEvent.click(screen.getByTestId('dataGridColumnSelectorShowAllButton'));
      expect(onVisibleColumnsChange).toHaveBeenLastCalledWith(
        DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS
      );

      fireEvent.click(screen.getByTestId('dataGridColumnSelectorHideAllButton'));
      expect(onVisibleColumnsChange).toHaveBeenLastCalledWith([]);
    });

    it('passes no columns to the grid for an empty selection so it falls back to Summary', () => {
      renderTable({ visibleColumns: [], onVisibleColumnsChange: jest.fn() });

      expect(lastGridProps().columns).toEqual([]);
      expect(lastGridProps().showTimeCol).toBe(true);
    });

    it('passes no columns to the grid for an empty selection when the data view has no time field', () => {
      (useFetchAlertingEpisodesQuery as unknown as jest.Mock).mockReturnValue({
        data: [],
        dataView: {},
        isLoading: false,
        error: null,
        sourceErrors: [],
        refetch: jest.fn(),
      });
      renderTable({ visibleColumns: [], onVisibleColumnsChange: jest.fn() });

      expect(lastGridProps().columns).toEqual([]);
      expect(lastGridProps().showTimeCol).toBe(false);
    });

    it('keeps the time column out of the selection reported back from the grid', () => {
      const onVisibleColumnsChange = jest.fn();
      renderTable({ onVisibleColumnsChange });

      act(() => lastGridProps().onSetColumns(['@timestamp', 'tags'], false));

      expect(onVisibleColumnsChange).toHaveBeenCalledWith(['tags']);
    });

    it('drops unknown columns that come back from the grid', () => {
      const onVisibleColumnsChange = jest.fn();
      renderTable({ onVisibleColumnsChange });

      act(() => lastGridProps().onSetColumns(['tags', 'unknown.field'], false));

      expect(onVisibleColumnsChange).toHaveBeenCalledWith(['tags']);
    });

    it('resets the sort when the sorted column is hidden', () => {
      const onSortChange = jest.fn();
      renderTable({
        onVisibleColumnsChange: jest.fn(),
        sort: { sortField: 'duration', sortDirection: 'asc' },
        onSortChange,
      });

      act(() => lastGridProps().onSetColumns(['tags'], false));

      expect(onSortChange).toHaveBeenCalledWith(DEFAULT_EPISODES_TABLE_SORT);
    });

    it('keeps the sort when the sorted column stays visible', () => {
      const onSortChange = jest.fn();
      renderTable({
        onVisibleColumnsChange: jest.fn(),
        sort: { sortField: 'duration', sortDirection: 'asc' },
        onSortChange,
      });

      act(() => lastGridProps().onSetColumns(['duration'], false));

      expect(onSortChange).not.toHaveBeenCalled();
    });
  });

  describe('column order', () => {
    const ControlledTable = ({
      initialColumns,
      onVisibleColumnsChange,
    }: {
      initialColumns: string[];
      onVisibleColumnsChange: jest.Mock;
    }) => {
      const [visibleColumns, setVisibleColumns] = useState(initialColumns);
      return (
        <EpisodesTable
          services={services}
          filterState={{}}
          timeRange={{ from: 'now-15m', to: 'now' }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={(next) => {
            onVisibleColumnsChange(next);
            setVisibleColumns(next);
          }}
        />
      );
    };

    const renderControlledTable = (initialColumns: string[], onVisibleColumnsChange: jest.Mock) =>
      render(
        <I18nProvider>
          <QueryClientProvider client={new QueryClient()}>
            <AlertHostProvider value={{ canWriteAlerts: true }}>
              <ControlledTable
                initialColumns={initialColumns}
                onVisibleColumnsChange={onVisibleColumnsChange}
              />
            </AlertHostProvider>
          </QueryClientProvider>
        </I18nProvider>
      );

    it('turns off header drag and the header move actions', () => {
      renderTable();

      expect(lastGridProps().canDragAndDropColumns).toBeFalsy();
      DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS.forEach((id) => {
        const column = lastGridProps().customGridColumnsConfiguration[id]({
          column: { id, actions: { showMoveLeft: true, showMoveRight: true } },
        });
        expect(column.actions).toEqual(
          expect.objectContaining({ showMoveLeft: false, showMoveRight: false })
        );
      });
    });

    it('reorders the table when a column is dragged in the selector', async () => {
      const onVisibleColumnsChange = jest.fn();
      renderControlledTable(DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS, onVisibleColumnsChange);
      await openColumnSelector();

      act(() => mockColumnSelectorDragEnd?.({ source: { index: 0 }, destination: { index: 2 } }));

      const columns = DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS;
      const reordered = [columns[1], columns[2], columns[0], ...columns.slice(3)];
      expect(onVisibleColumnsChange).toHaveBeenLastCalledWith(reordered);
      expect(lastGridProps().columns).toEqual(['@timestamp', ...reordered]);
    });

    it('brings a reordered column back to its position after it is hidden and shown again', async () => {
      const onVisibleColumnsChange = jest.fn();
      const tagsFirst = [
        'tags',
        ...DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS.filter((id) => id !== 'tags'),
      ];
      renderControlledTable(tagsFirst, onVisibleColumnsChange);

      await openColumnSelector();
      fireEvent.click(screen.getByTestId('dataGridColumnSelectorToggleColumnVisibility-tags'));
      fireEvent.click(screen.getByTestId('dataGridColumnSelectorToggleColumnVisibility-tags'));

      expect(onVisibleColumnsChange).toHaveBeenLastCalledWith(tagsFirst);
    });
  });

  describe('time column', () => {
    it('passes the time column to the grid first, ahead of the selection', () => {
      renderTable({ visibleColumns: ['tags', 'reason'], onVisibleColumnsChange: jest.fn() });

      expect(lastGridProps().columns).toEqual(['@timestamp', 'tags', 'reason']);
      expect(lastGridProps().showTimeCol).toBe(true);
    });

    it('never offers the header remove action on the time column', () => {
      renderTable();

      const column = lastGridProps().customGridColumnsConfiguration['@timestamp']({
        column: { id: '@timestamp', actions: { showHide: { label: 'Remove column' } } },
      });

      expect(column.actions.showHide).toBe(false);
    });

    it('keeps an oldest-first time sort when other columns are hidden', () => {
      const onSortChange = jest.fn();
      renderTable({
        onVisibleColumnsChange: jest.fn(),
        sort: { sortField: '@timestamp', sortDirection: 'asc' },
        onSortChange,
      });

      act(() => lastGridProps().onSetColumns(['@timestamp', 'tags'], false));

      expect(onSortChange).not.toHaveBeenCalled();
    });
  });

  describe('rule flyout coordination', () => {
    const expandFirstRow = () => act(() => lastGridProps().setExpandedDoc({ id: 'a' }));

    it('asks the host to open the rule flyout when a rule name is clicked', () => {
      const openRuleFlyout = jest.fn();
      renderTable({}, { openRuleFlyout });

      const renderRuleCell = lastGridProps().externalCustomRenderers['rule.id'];
      render(<I18nProvider>{renderRuleCell({ row: { flattened: {} } })}</I18nProvider>);
      act(() => ruleCellProps().onRuleNameClick('rule-1'));

      expect(openRuleFlyout).toHaveBeenCalledWith('rule-1', undefined, undefined);
    });

    it('hands the host the resolved rule so its flyout opens populated', () => {
      const cachedRule = { id: 'rule-1', metadata: { name: 'Cached rule' } };
      setRulesCache({ 'rule-1': cachedRule });
      const openRuleFlyout = jest.fn();
      renderTable({}, { openRuleFlyout });

      const renderRuleCell = lastGridProps().externalCustomRenderers['rule.id'];
      render(<I18nProvider>{renderRuleCell({ row: { flattened: {} } })}</I18nProvider>);
      act(() => ruleCellProps().onRuleNameClick('rule-1'));

      expect(openRuleFlyout).toHaveBeenCalledWith('rule-1', undefined, cachedRule);
    });

    it('collapses an expanded alert when the rule flyout opens', () => {
      renderTable({}, { openRuleFlyout: jest.fn() });

      expandFirstRow();
      expect(lastGridProps().expandedDoc).toEqual({ id: 'a' });

      const renderRuleCell = lastGridProps().externalCustomRenderers['rule.id'];
      render(<I18nProvider>{renderRuleCell({ row: { flattened: {} } })}</I18nProvider>);
      act(() => ruleCellProps().onRuleNameClick('rule-1'));

      expect(lastGridProps().expandedDoc).toBeUndefined();
    });

    it('closes the host rule flyout when an alert is expanded', () => {
      const closeRuleFlyout = jest.fn();
      renderTable({}, { closeRuleFlyout });

      expandFirstRow();

      expect(closeRuleFlyout).toHaveBeenCalled();
    });

    it('leaves the host flyout alone when a row collapses', () => {
      const closeRuleFlyout = jest.fn();
      renderTable({}, { closeRuleFlyout });

      act(() => lastGridProps().setExpandedDoc(undefined));

      expect(closeRuleFlyout).not.toHaveBeenCalled();
    });
  });

  describe('details flyout', () => {
    const record = (id: string, supportsTimeline: boolean) => ({
      id,
      raw: {},
      flattened: { 'episode.id': id, supports_timeline: supportsTimeline },
    });
    const universalA = record('universal-a', true);
    const classicB = record('classic-b', false);
    const universalC = record('universal-c', true);
    const displayedRows = [universalA, classicB, universalC];

    const lastProps = (component: unknown) => {
      const { calls } = (component as jest.Mock).mock;
      return calls[calls.length - 1][0];
    };

    const documentView = (hit: ReturnType<typeof record>) => (
      <>{lastGridProps().renderDocumentView(hit, displayedRows, [])}</>
    );

    it('opens Universal details in the frame with its position in the displayed rows', () => {
      renderTable();
      render(documentView(universalA));

      expect(ClassicAlertDetailsFlyoutContent).not.toHaveBeenCalled();
      expect(lastProps(AlertEpisodeDetailsFlyoutContent).episodeId).toBe('universal-a');
      expect(lastProps(AlertDetailsFrame)).toEqual(
        expect.objectContaining({
          'data-test-subj': 'episodeFlyout',
          pagination: expect.objectContaining({ currentIndex: 0, total: 3 }),
        })
      );
    });

    it('opens Classic details in the frame with its position in the displayed rows', () => {
      renderTable();
      render(documentView(classicB));

      expect(AlertEpisodeDetailsFlyoutContent).not.toHaveBeenCalled();
      expect(lastProps(ClassicAlertDetailsFlyoutContent).alertId).toBe('classic-b');
      expect(lastProps(AlertDetailsFrame)).toEqual(
        expect.objectContaining({
          'data-test-subj': 'classicFlyout',
          pagination: expect.objectContaining({ currentIndex: 1, total: 3 }),
        })
      );
    });

    it('moves the expanded row across Universal and Classic rows', () => {
      renderTable();
      const { rerender } = render(documentView(universalA));

      act(() => lastProps(AlertDetailsFrame).pagination.onNext());
      expect(lastGridProps().expandedDoc).toBe(classicB);

      rerender(documentView(classicB));
      act(() => lastProps(AlertDetailsFrame).pagination.onNext());
      expect(lastGridProps().expandedDoc).toBe(universalC);

      rerender(documentView(universalC));
      act(() => lastProps(AlertDetailsFrame).pagination.onPrevious());
      expect(lastGridProps().expandedDoc).toBe(classicB);
    });
  });

  describe('copyValueConverters', () => {
    it('passes value converters matching every custom-rendered column to UnifiedDataTable', () => {
      setRulesCache({
        'rule-1': {
          id: 'rule-1',
          metadata: { name: 'CPU Spike', tags: ['infra'] },
          grouping: { fields: ['host.name'] },
        },
      });
      renderTable();

      const { externalCustomRenderers, copyValueConverters } = lastGridProps();
      expect(Object.keys(copyValueConverters).sort()).toEqual(
        Object.keys(externalCustomRenderers).sort()
      );

      const row = {
        flattened: {
          'episode.status': 'active',
          source: 'zabbix',
          severity: 'high',
          'rule.id': 'rule-1',
          episode_data: JSON.stringify({ host: { name: 'web-01' } }),
          last_tags: ['prod'],
          maintenance_window_ids: ['mw-1'],
        },
      };

      expect(copyValueConverters['episode.status']({ row, columnId: 'episode.status' })).toBe(
        'Active'
      );
      expect(copyValueConverters.alerting_source({ row })).toBe('zabbix');
      expect(copyValueConverters.severity({ row })).toBe('High');
      expect(copyValueConverters['rule.id']({ row, columnId: 'rule.id' })).toBe('CPU Spike');
      expect(copyValueConverters.grouping({ row })).toEqual(['web-01']);
      expect(copyValueConverters.tags({ row })).toEqual(['prod']);
      expect(copyValueConverters.rule_tags({ row })).toEqual(['infra']);
      expect(copyValueConverters.suppressed({ row })).toBe('Suppressed by maintenance window');
    });
  });

  describe('grouping', () => {
    let tearDownCascadeLayout: (() => void) | undefined;

    beforeAll(() => {
      tearDownCascadeLayout = setUpDataCascadeJsdomLayout();
    });

    afterAll(() => {
      tearDownCascadeLayout?.();
    });

    it('omits the group-by selector when onGroupByChange is not provided', () => {
      renderTable();

      expect(screen.queryByTestId('alertsGroupBySelectorButton')).not.toBeInTheDocument();
      expect(screen.queryByTestId('alertsCascadeView')).not.toBeInTheDocument();
    });

    it('renders the group-by selector in the flat toolbar when onGroupByChange is provided', () => {
      renderTable({ groupBy: [], onGroupByChange: jest.fn() });

      expect(screen.getByTestId('alertsGroupBySelectorButton')).toHaveTextContent('Group by');
      expect(screen.queryByTestId('alertsCascadeView')).not.toBeInTheDocument();
    });

    it('renders GroupedAlertsCascadeView and lazily mounts leaf UnifiedDataTable only when a group expands', async () => {
      setEpisodes([episode('a'), episode('b')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
        'rule-b': { id: 'rule-b', metadata: { name: 'Rule Beta' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });

      expect(screen.getByTestId('alertsCascadeView')).toBeInTheDocument();
      expect(screen.getByTestId('alertEpisodesGroupCount')).toHaveTextContent('2 groups');
      expect(UnifiedDataTable).not.toHaveBeenCalled();

      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));

      expect(UnifiedDataTable).toHaveBeenCalledTimes(1);
      expect(lastGridProps().rows).toHaveLength(1);
      expect(lastGridProps().rows[0].id).toBe('a');
      expect(lastGridProps().copyValueConverters).toBeDefined();
    });

    it('scopes expandedDoc only to the leaf table containing the selected alert', async () => {
      setEpisodes([episode('a'), episode('b')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
        'rule-b': { id: 'rule-b', metadata: { name: 'Rule Beta' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });

      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));
      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-b-button'));

      const latestLeafProps = (episodeId: string) =>
        [...(UnifiedDataTable as unknown as jest.Mock).mock.calls]
          .reverse()
          .find(([props]) => props.rows[0]?.id === episodeId)?.[0];

      await waitFor(() => {
        expect(latestLeafProps('a')).toBeDefined();
        expect(latestLeafProps('b')).toBeDefined();
      });

      act(() => latestLeafProps('a').setExpandedDoc({ id: 'a' }));

      await waitFor(() => expect(latestLeafProps('a')?.expandedDoc).toEqual({ id: 'a' }));
      expect(latestLeafProps('b')?.expandedDoc).toBeUndefined();
    });

    it('passes derived extraSourceFields to useFetchAlertingEpisodesQuery when grouping by custom fields', () => {
      renderTable({ groupBy: ['data.host.name'], onGroupByChange: jest.fn() });

      expect(useFetchAlertingEpisodesQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          extraSourceFields: ['host.name'],
        })
      );
    });

    it('wires tableActions into the group header Take action menu', async () => {
      const epA = episode('a');
      const epB = episode('b');
      setEpisodes([epA, epB]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
        'rule-b': { id: 'rule-b', metadata: { name: 'Rule Beta' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });

      await userEvent.click(await screen.findByTestId('alertsGroupTakeActionButton-0:rule:rule-a'));
      await userEvent.click(await screen.findByTestId('alertsGroupAction-0:rule:rule-a-ACK'));

      expect(ackAction.execute).toHaveBeenCalledWith({
        episodes: [epA],
        onSuccess: expect.any(Function),
      });
    });

    it('hoists Columns, Sort fields, and Display controls to the outer cascade header and renders alert count, keyboard shortcuts, expand, and bulk controls on leaf toolbars', async () => {
      setEpisodes([episode('a')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });

      expect(screen.getByTestId('alertsGroupBySelectorButton')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridColumnSelectorButton')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridColumnSortingButton')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridDisplaySelectorButton')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('dataGridColumnSortingButton'));
      await userEvent.click(screen.getByTestId('dataGridColumnSortingSelectionButton'));
      expect(
        screen.queryByTestId('dataGridColumnSortingPopoverColumnSelection-grouping')
      ).toBeNull();
      expect(
        screen.getByTestId('dataGridColumnSortingPopoverColumnSelection-severity')
      ).toBeInTheDocument();

      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));
      await waitFor(() => expect(UnifiedDataTable).toHaveBeenCalled());

      const leafRenderToolbar = lastGridProps().renderCustomToolbar;
      const { rerender } = render(
        leafRenderToolbar({
          toolbarProps: {
            columnControl: <div data-test-subj="innerCol" />,
            columnSortingControl: <div data-test-subj="innerSort" />,
            displayControl: <div data-test-subj="innerDisplay" />,
            keyboardShortcutsControl: <button data-test-subj="innerShortcuts">Shortcuts</button>,
            fullScreenControl: <button data-test-subj="innerExpand">Expand</button>,
          },
          gridProps: {},
        })
      );
      expect(screen.getAllByTestId('alertsCascadeLeafToolbar')[0]).toBeInTheDocument();
      expect(screen.getAllByTestId('alertsCascadeLeafItemCount')[0]).toHaveTextContent(
        'Showing 1 alert'
      );
      expect(screen.queryByTestId('innerCol')).not.toBeInTheDocument();
      expect(screen.queryByTestId('innerSort')).not.toBeInTheDocument();
      expect(screen.queryByTestId('innerDisplay')).not.toBeInTheDocument();
      expect(screen.getByTestId('innerShortcuts')).toBeInTheDocument();
      expect(screen.getByTestId('innerExpand')).toBeInTheDocument();

      rerender(
        leafRenderToolbar({
          toolbarProps: {
            keyboardShortcutsControl: <button data-test-subj="innerShortcuts">Shortcuts</button>,
            fullScreenControl: <button data-test-subj="innerExpand">Expand</button>,
          },
          gridProps: {
            additionalControls: <button data-test-subj="innerSelected">Selected</button>,
          },
        })
      );
      expect(screen.getByTestId('innerSelected')).toBeInTheDocument();
      expect(screen.getByTestId('innerShortcuts')).toBeInTheDocument();
      expect(screen.getByTestId('innerExpand')).toBeInTheDocument();
    });

    it('omits the outer panel border on nested leaf tables while keeping it on the flat table', async () => {
      setEpisodes([episode('a')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
      });

      const { unmount } = renderTable({ groupBy: [], onGroupByChange: jest.fn() });
      const flatStyle = window.getComputedStyle(screen.getByTestId('mockUnifiedDataTable'));
      expect(flatStyle.borderTopStyle).toBe('solid');
      expect(flatStyle.borderRadius).not.toBe('');
      unmount();

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });
      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));
      await waitFor(() => expect(screen.getByTestId('mockUnifiedDataTable')).toBeInTheDocument());

      const leafStyle = window.getComputedStyle(screen.getByTestId('mockUnifiedDataTable'));
      expect(leafStyle.borderTopStyle).toBe('');
      expect(leafStyle.borderRadius).toBe('');
    });

    it('detaches the cascade cell when a leaf table enters full screen and reattaches on exit', async () => {
      setEpisodes([episode('a')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });
      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));
      await waitFor(() => expect(UnifiedDataTable).toHaveBeenCalled());

      const scrollContainer = screen.getByTestId('dataCascadeScrollContainer');
      expect(window.getComputedStyle(scrollContainer).contain).not.toBe('none');

      act(() => {
        lastGridProps().onFullScreenChange(true);
      });

      await waitFor(() => {
        expect(window.getComputedStyle(scrollContainer).contain).toBe('none');
      });

      act(() => {
        lastGridProps().onFullScreenChange(false);
      });

      await waitFor(() => {
        expect(window.getComputedStyle(scrollContainer).contain).not.toBe('none');
      });
    });

    it('keeps the Group by menu open when transitioning between flat and grouped views until toggled closed', async () => {
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      setEpisodes([episode('a')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
      });

      const StatefulTable = () => {
        const [groupBy, setGroupBy] = React.useState<string[]>([]);
        return (
          <I18nProvider>
            <QueryClientProvider client={new QueryClient()}>
              <AlertHostProvider value={{ canWriteAlerts: true }}>
                <EpisodesTable
                  services={services}
                  filterState={{}}
                  timeRange={{ from: 'now-15m', to: 'now' }}
                  groupBy={groupBy}
                  onGroupByChange={setGroupBy}
                />
              </AlertHostProvider>
            </QueryClientProvider>
          </I18nProvider>
        );
      };

      render(<StatefulTable />);

      await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
      expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

      await user.click(screen.getByTestId('alertsGroupByOption-rule'));
      expect(await screen.findByTestId('alertsCascadeView')).toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByOption-rule')).toBeChecked();

      await user.click(screen.getByTestId('alertsGroupByOption-group'));
      expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByOption-group')).toBeChecked();

      await user.click(screen.getByTestId('alertsGroupByOption-none'));
      expect(screen.queryByTestId('alertsCascadeView')).not.toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

      await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
      await waitFor(() => {
        expect(screen.queryByTestId('alertsGroupByContextMenu')).not.toBeInTheDocument();
      });
    });

    it('keeps custom fields in the Group by menu after deselecting them back to the flat table', async () => {
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      setEpisodes([episode('a')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
      });

      const StatefulTable = () => {
        const [groupBy, setGroupBy] = React.useState<string[]>(['data.host.name']);
        return (
          <I18nProvider>
            <QueryClientProvider client={new QueryClient()}>
              <AlertHostProvider value={{ canWriteAlerts: true }}>
                <EpisodesTable
                  services={services}
                  filterState={{}}
                  timeRange={{ from: 'now-15m', to: 'now' }}
                  groupBy={groupBy}
                  onGroupByChange={setGroupBy}
                />
              </AlertHostProvider>
            </QueryClientProvider>
          </I18nProvider>
        );
      };

      render(<StatefulTable />);

      await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeChecked();

      await user.click(screen.getByTestId('alertsGroupByOption-data.host.name'));
      expect(screen.queryByTestId('alertsCascadeView')).not.toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).not.toBeChecked();

      await user.click(screen.getByTestId('alertsGroupByOption-data.host.name'));
      expect(await screen.findByTestId('alertsCascadeView')).toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeChecked();
    });

    it('persists custom group-by fields in storage across reloads even when deselected', async () => {
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      setEpisodes([episode('a')]);
      const store = new Map<string, unknown>();
      const servicesWithStorage = {
        ...services,
        storage: {
          get: (key: string) => store.get(key) ?? null,
          set: (key: string, value: unknown) => {
            store.set(key, value);
          },
          remove: (key: string) => {
            store.delete(key);
          },
        },
      } as unknown as EpisodesTableServices;

      const StatefulTable = ({ initialGroupBy }: { initialGroupBy: string[] }) => {
        const [groupBy, setGroupBy] = React.useState<string[]>(initialGroupBy);
        return (
          <I18nProvider>
            <QueryClientProvider client={new QueryClient()}>
              <AlertHostProvider value={{ canWriteAlerts: true }}>
                <EpisodesTable
                  services={servicesWithStorage}
                  filterState={{}}
                  timeRange={{ from: 'now-15m', to: 'now' }}
                  groupBy={groupBy}
                  onGroupByChange={setGroupBy}
                />
              </AlertHostProvider>
            </QueryClientProvider>
          </I18nProvider>
        );
      };

      const { unmount } = render(<StatefulTable initialGroupBy={['data.host.name']} />);

      await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
      await user.click(screen.getByTestId('alertsGroupByOption-data.host.name'));
      expect(store.get('alertingV2Alerts.customGroupByFields')).toEqual(['data.host.name']);

      unmount();

      render(<StatefulTable initialGroupBy={[]} />);

      await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeInTheDocument();
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).not.toBeChecked();
    });
  });
});
