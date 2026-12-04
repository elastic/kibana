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
import { EpisodeRuleCell } from '../episodes_table_cell_renderers';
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
      externalAdditionalControls?: React.ReactNode;
      renderCustomToolbar?: (toolbar: {
        toolbarProps: Record<string, unknown>;
        gridProps: Record<string, unknown>;
      }) => React.ReactNode;
    }) =>
      props.renderCustomToolbar
        ? props.renderCustomToolbar({
            toolbarProps: {},
            gridProps: { additionalControls: props.externalAdditionalControls },
          })
        : null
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
        };
        gridProps?: { additionalControls?: React.ReactNode };
      }) => (
        <>
          {leftSide}
          {gridProps?.additionalControls}
          {toolbarProps.columnControl}
          {toolbarProps.columnSortingControl}
          {toolbarProps.displayControl}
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
  return { ...actual, EpisodeRuleCell: jest.fn(() => null) };
});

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

      const reordered = [
        'alerting_source',
        'severity',
        'episode.status',
        ...DEFAULT_EPISODES_TABLE_VISIBLE_COLUMNS.slice(3),
      ];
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

  describe('grouping', () => {
    beforeAll(() => {
      setUpDataCascadeJsdomLayout();
    });

    it('omits the group-by selector when onGroupByChange is not provided', () => {
      renderTable();

      expect(screen.queryByTestId('episodesGroupBySelectorButton')).not.toBeInTheDocument();
      expect(screen.queryByTestId('episodesCascadeView')).not.toBeInTheDocument();
    });

    it('renders the group-by selector in the flat toolbar when onGroupByChange is provided', () => {
      renderTable({ groupBy: [], onGroupByChange: jest.fn() });

      expect(screen.getByTestId('episodesGroupBySelectorButton')).toHaveTextContent('Group by');
      expect(screen.queryByTestId('episodesCascadeView')).not.toBeInTheDocument();
    });

    it('renders GroupedEpisodesCascadeView and lazily mounts leaf UnifiedDataTable only when a group expands', async () => {
      setEpisodes([episode('a'), episode('b')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
        'rule-b': { id: 'rule-b', metadata: { name: 'Rule Beta' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });

      expect(screen.getByTestId('episodesCascadeView')).toBeInTheDocument();
      expect(screen.getByTestId('alertEpisodesGroupCount')).toHaveTextContent('2 groups');
      expect(UnifiedDataTable).not.toHaveBeenCalled();

      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));

      expect(UnifiedDataTable).toHaveBeenCalledTimes(1);
      expect(lastGridProps().rows).toHaveLength(1);
      expect(lastGridProps().rows[0].id).toBe('a');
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

      // The cascade mounts each leaf asynchronously, so wait for both before driving one of them.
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

      await userEvent.click(
        await screen.findByTestId('episodesGroupTakeActionButton-0:rule:rule-a')
      );
      await userEvent.click(await screen.findByTestId('episodesGroupAction-0:rule:rule-a-ACK'));

      expect(ackAction.execute).toHaveBeenCalledWith({
        episodes: [epA],
        onSuccess: expect.any(Function),
      });
    });

    it('hoists Columns, Sort fields, and Display controls to the outer cascade header and leaves leaf toolbars empty when nothing is selected', async () => {
      setEpisodes([episode('a')]);
      setRulesCache({
        'rule-a': { id: 'rule-a', metadata: { name: 'Rule Alpha' } },
      });

      renderTable({ groupBy: ['rule'], onGroupByChange: jest.fn() });

      expect(screen.getByTestId('episodesGroupBySelectorButton')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridColumnSelectorButton')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridColumnSortingButton')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridDisplaySelectorButton')).toBeInTheDocument();

      await userEvent.click(await screen.findByTestId('toggle-row-0:rule:rule-a-button'));
      await waitFor(() => expect(UnifiedDataTable).toHaveBeenCalled());

      const leafRenderToolbar = lastGridProps().renderCustomToolbar;
      const { container: emptyContainer } = render(
        leafRenderToolbar({
          toolbarProps: {
            columnControl: <div data-test-subj="innerCol" />,
            columnSortingControl: <div data-test-subj="innerSort" />,
            displayControl: <div data-test-subj="innerDisplay" />,
          },
          gridProps: {},
        })
      );
      expect(emptyContainer).toBeEmptyDOMElement();

      render(
        leafRenderToolbar({
          toolbarProps: {},
          gridProps: {
            additionalControls: <button data-test-subj="innerSelected">Selected</button>,
          },
        })
      );
      expect(screen.getByTestId('episodesCascadeLeafToolbar')).toBeInTheDocument();
      expect(screen.getByTestId('innerSelected')).toBeInTheDocument();
    });
  });
});
