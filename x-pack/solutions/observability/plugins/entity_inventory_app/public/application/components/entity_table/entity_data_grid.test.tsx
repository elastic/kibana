/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { createMemoryHistory } from 'history';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { UI_SETTINGS } from '@kbn/data-service';
import { HOST_TYPE_FIXTURE } from '../../../__fixtures__/inventory_data';
import { createFixtureEntityInventoryApiClient } from '../../../__fixtures__/inventory_client';
import { buildScenarioListResponse } from '../../../__fixtures__/inventory_scenarios';
import type {
  DetailsResponse,
  InventoryRow,
  InventoryType,
  ListResponse,
  MetricSeriesByEntityId,
} from '@kbn/entity-inventory-plugin/common';
import type { StartServices } from '../../../hooks/use_kibana';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../../mocks';
import { SPARKLINES_LOAD_ERROR_TOAST_TITLE } from '../../translations';
import type { EntityDataGridProps } from './entity_data_grid';
import { EntityDataGrid } from './entity_data_grid';
import { NO_VALUE_LABEL, RESET_TO_DEFAULT_LABEL } from './translations';
import type { EntityTablePreferences } from './use_entity_table_state';
import { DEFAULT_PAGE_SIZE, NO_PREFERENCES } from './use_entity_table_state';

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

const noop = () => {};

/** The grid of a loaded list with the preferences kept in state, as `EntityTable` keeps them. */
const StatefulEntityDataGrid = (
  props: Omit<
    EntityDataGridProps,
    'isListLoading' | 'preferences' | 'onPreferencesChange' | 'onDetailsSourceProblemsChange'
  >
) => {
  const [preferences, setPreferences] = useState<EntityTablePreferences>(NO_PREFERENCES);
  return (
    <EntityDataGrid
      {...props}
      isListLoading={false}
      preferences={preferences}
      onPreferencesChange={setPreferences}
      onDetailsSourceProblemsChange={noop}
    />
  );
};

const getFixture = (scenario: 'normal' | 'truncated'): ListResponse => {
  const list = buildScenarioListResponse('host', scenario);
  if (!list) {
    throw new Error('Missing host fixture');
  }
  return list;
};

const HOST_COLUMNS = getFixture('normal').columns;

const hostRow = (overrides: InventoryRow): InventoryRow => ({
  ...Object.fromEntries(HOST_COLUMNS.map(({ name }) => [name, null])),
  ...overrides,
});

const smallList = (rows: InventoryRow[]): ListResponse => ({
  columns: HOST_COLUMNS,
  rows,
  provenance: {},
  truncated: false,
  queries: [],
  probes: [],
  timings: {
    definitionMs: 0,
    planningMs: 0,
    probesMs: 0,
    queriesMs: 0,
    processingMs: 0,
    totalMs: 0,
  },
  unavailableColumns: [],
  unsupportedMetrics: [],
});

const NAME_COLUMN_ID = 'host.name';

/** The providers the grid reads: services, and the page's search state for the metric series range. */
const Providers = ({
  services,
  children,
}: {
  services: StartServices;
  children?: React.ReactNode;
}) => {
  const [history] = useState(createMemoryHistory);
  return (
    <I18nProvider>
      <MockEntityInventoryProvider entityCategory="hosts" services={services} history={history}>
        {children}
      </MockEntityInventoryProvider>
    </I18nProvider>
  );
};

const renderTable = (
  list: ListResponse,
  services: StartServices = createAppServicesMock(),
  entityType: InventoryType = HOST_TYPE_FIXTURE
) =>
  render(
    <Providers services={services}>
      <StatefulEntityDataGrid entityType={entityType} list={list} />
    </Providers>
  );

// A type the app has never seen: the table knows only what the response says about it.
const WIDGET_COLUMNS: ListResponse['columns'] = [
  { name: 'entity.id', kind: 'id' },
  { name: 'widget.name', kind: 'identity' },
  { name: 'widget.size', kind: 'attribute' },
  { name: 'last_seen', kind: 'last_seen' },
];

const WIDGET_TYPE: InventoryType = {
  type: 'widget',
  name: 'Widget',
  identityFields: ['widget.name'],
  columns: WIDGET_COLUMNS,
  suggestedFilters: [],
  sources: [{ indexPattern: 'metrics-widget-*' }],
};

const WIDGET_LIST: ListResponse = {
  columns: WIDGET_COLUMNS,
  rows: [
    {
      'entity.id': 'widget:sprocket',
      'widget.name': 'sprocket',
      'widget.size': 3,
      last_seen: '2026-10-30T12:00:00.000Z',
    },
  ],
  provenance: {},
  truncated: false,
  queries: [],
  probes: [],
  timings: {
    definitionMs: 0,
    planningMs: 0,
    probesMs: 0,
    queriesMs: 0,
    processingMs: 0,
    totalMs: 0,
  },
  unavailableColumns: [],
  unsupportedMetrics: [],
};

const renderWidgetTable = (
  preferences: EntityTablePreferences = NO_PREFERENCES,
  list: ListResponse = WIDGET_LIST,
  entityType: InventoryType = WIDGET_TYPE
) => {
  const services = createAppServicesMock();
  jest
    .mocked(services.uiSettings.get)
    .mockImplementation((key: string) =>
      key === UI_SETTINGS.DATE_FORMAT ? 'YYYY-MM-DD' : undefined
    );
  return render(
    <Providers services={services}>
      <EntityDataGrid
        entityType={entityType}
        list={list}
        isListLoading={false}
        preferences={preferences}
        onPreferencesChange={jest.fn()}
        onDetailsSourceProblemsChange={jest.fn()}
      />
    </Providers>
  );
};

const getHeaderIds = () =>
  Array.from(document.querySelectorAll('[data-test-subj^="dataGridHeaderCell-"]')).map((cell) =>
    cell.getAttribute('data-test-subj')?.replace('dataGridHeaderCell-', '')
  );

const getColumnSelectorIds = () => {
  fireEvent.click(screen.getByTestId('dataGridColumnSelectorButton'));
  return Array.from(
    document.querySelectorAll('[data-test-subj^="dataGridColumnSelectorColumnItem-"]')
  ).map((item) =>
    item.getAttribute('data-test-subj')?.replace('dataGridColumnSelectorColumnItem-', '')
  );
};

const getCell = (rowIndex: number, columnId: string) => {
  const cell = document.querySelector(
    `[data-gridcell-row-index="${rowIndex}"][data-gridcell-column-id="${columnId}"]`
  );
  if (!cell) {
    throw new Error(`No cell at row ${rowIndex} of ${columnId}`);
  }
  return cell;
};

const openColumnActions = (columnId: string) => {
  fireEvent.click(screen.getByTestId(`dataGridHeaderCellActionButton-${columnId}`));
  return screen.getByTestId(`dataGridHeaderCellActionGroup-${columnId}`);
};

describe('EntityDataGrid', () => {
  describe('for a type the app has never seen', () => {
    it('shows every column of the response in response order, except the entity id', () => {
      renderWidgetTable();

      expect(getHeaderIds()).toEqual(['widget.name', 'widget.size', 'last_seen']);
    });

    it('labels every column by its name', () => {
      renderWidgetTable();

      expect(screen.getByTestId('dataGridHeaderCell-widget.name')).toHaveTextContent('widget.name');
      expect(screen.getByTestId('dataGridHeaderCell-widget.size')).toHaveTextContent('widget.size');
      expect(screen.getByTestId('dataGridHeaderCell-last_seen')).toHaveTextContent('last_seen');
    });

    it('renders the cells as returned, with last seen in the date format', () => {
      renderWidgetTable();

      expect(getCell(0, 'widget.name')).toHaveTextContent('sprocket');
      expect(getCell(0, 'widget.size')).toHaveTextContent('3');
      expect(getCell(0, 'last_seen')).toHaveTextContent('2026-10-30');
      expect(getCell(0, 'last_seen')).not.toHaveTextContent('T12:00');
    });

    it('shows the columns the user chose and ignores a chosen column the response lacks', () => {
      renderWidgetTable({ visibleColumns: ['widget.size', 'widget.color', 'last_seen'] });

      expect(getHeaderIds()).toEqual(['widget.size', 'last_seen']);
    });

    it('keeps the response order when the user sorted by a column the response lacks', () => {
      const [sprocket] = WIDGET_LIST.rows;
      const list: ListResponse = {
        ...WIDGET_LIST,
        rows: [
          { ...sprocket, 'widget.name': 'b' },
          { ...sprocket, 'widget.name': 'a' },
        ],
      };

      renderWidgetTable({ sortingColumns: [{ id: 'constructor', direction: 'asc' }] }, list);

      expect(getCell(0, 'widget.name')).toHaveTextContent('b');
      expect(getCell(1, 'widget.name')).toHaveTextContent('a');
    });
  });

  describe('for a type that declares default columns', () => {
    const DECLARING_WIDGET_TYPE: InventoryType = {
      ...WIDGET_TYPE,
      defaultColumns: ['last_seen', 'widget.name'],
    };

    it('shows the declared default columns in declared order', () => {
      renderWidgetTable(NO_PREFERENCES, WIDGET_LIST, DECLARING_WIDGET_TYPE);

      expect(getHeaderIds()).toEqual(['last_seen', 'widget.name']);
    });

    it('skips a declared default column the response does not have', () => {
      renderWidgetTable(NO_PREFERENCES, WIDGET_LIST, {
        ...WIDGET_TYPE,
        defaultColumns: ['widget.name', 'widget.color', 'last_seen'],
      });

      expect(getHeaderIds()).toEqual(['widget.name', 'last_seen']);
    });

    it('shows every column when none of the declared default columns is in the response', () => {
      renderWidgetTable(NO_PREFERENCES, WIDGET_LIST, {
        ...WIDGET_TYPE,
        defaultColumns: ['widget.color'],
      });

      expect(getHeaderIds()).toEqual(['widget.name', 'widget.size', 'last_seen']);
    });

    it('still shows the columns the user chose', () => {
      renderWidgetTable(
        { visibleColumns: ['widget.size', 'widget.name'] },
        WIDGET_LIST,
        DECLARING_WIDGET_TYPE
      );

      expect(getHeaderIds()).toEqual(['widget.size', 'widget.name']);
    });
  });

  describe('the column selector', () => {
    it('lists the default columns first, then the hidden ones in response order', () => {
      renderTable(getFixture('normal'));

      expect(getColumnSelectorIds()).toEqual([
        'host.name',
        'cloud.account.id',
        'last_seen',
        'host.id',
        'host.hostname',
        'os.type',
        'os.version',
        'host.arch',
        'host.ip',
        'k8s.cluster.name',
        'cloud.provider',
        'cloud.platform',
        'cloud.region',
        'cloud.availability_zone',
        'os.name',
        'host.os.kernel',
      ]);
    });

    it('adds a column the user turns on after the default columns, keeping the name first', async () => {
      renderTable(getFixture('normal'));
      getColumnSelectorIds();

      fireEvent.click(screen.getByTestId('dataGridColumnSelectorToggleColumnVisibility-host.id'));

      await waitFor(() =>
        expect(getHeaderIds()).toEqual(['host.name', 'cloud.account.id', 'last_seen', 'host.id'])
      );
    });
  });

  it('shows the default columns of the type, in declared order', () => {
    renderTable(getFixture('normal'));

    expect(getHeaderIds()).toEqual(['host.name', 'cloud.account.id', 'last_seen']);
  });

  it('labels the columns with the labels of the type', () => {
    renderTable(getFixture('normal'));

    expect(screen.getByTestId('dataGridHeaderCell-host.name')).toHaveTextContent('Host name');
    expect(screen.getByTestId('dataGridHeaderCell-cloud.account.id')).toHaveTextContent(
      'Cloud account'
    );
    expect(screen.getByTestId('dataGridHeaderCell-last_seen')).toHaveTextContent('Last seen');
  });

  describe('the name column', () => {
    it('shows the first identity field with a value when the name is empty', () => {
      renderTable(
        smallList([
          hostRow({ 'host.id': 'abc123', 'host.name': null, 'host.hostname': 'web-001' }),
          hostRow({ 'host.id': null, 'host.name': null, 'host.hostname': 'web-002' }),
          hostRow({ 'host.id': 'def456', 'host.name': 'db-003' }),
        ])
      );

      expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('abc123');
      expect(getCell(1, NAME_COLUMN_ID)).toHaveTextContent('web-002');
      expect(getCell(2, NAME_COLUMN_ID)).toHaveTextContent('db-003');
    });

    it('shows a placeholder when no identity field has a value', () => {
      renderTable(smallList([hostRow({})]));

      expect(
        within(getCell(0, NAME_COLUMN_ID) as HTMLElement).getByText(NO_VALUE_LABEL)
      ).toBeTruthy();
    });

    it('does not fill other empty columns from the identity fields', () => {
      renderTable(smallList([hostRow({ 'host.id': 'abc123', 'host.name': 'web-001' })]));

      expect(
        within(getCell(0, 'cloud.account.id') as HTMLElement).getByText(NO_VALUE_LABEL)
      ).toBeTruthy();
    });

    it('sorts by the name itself, with rows without a name last', async () => {
      renderTable(
        smallList([
          hostRow({ 'host.id': 'aaa-id', 'host.name': null }),
          hostRow({ 'host.name': 'web-002' }),
          hostRow({ 'host.name': 'db-001' }),
        ])
      );

      const sortAscending = within(openColumnActions(NAME_COLUMN_ID))
        .getAllByRole('button')
        .find((button) => button.textContent?.startsWith('Sort'));
      if (!sortAscending) {
        throw new Error('No sort action');
      }
      fireEvent.click(sortAscending);

      await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('db-001'));
      expect(getCell(1, NAME_COLUMN_ID)).toHaveTextContent('web-002');
      expect(getCell(2, NAME_COLUMN_ID)).toHaveTextContent('aaa-id');
    });

    it('is not filled for a type that declares no default columns', () => {
      const [sprocket] = WIDGET_LIST.rows;
      renderWidgetTable(NO_PREFERENCES, {
        ...WIDGET_LIST,
        rows: [{ ...sprocket, 'widget.name': null }],
      });

      expect(
        within(getCell(0, 'widget.name') as HTMLElement).getByText(NO_VALUE_LABEL)
      ).toBeTruthy();
    });

    it('is not filled when none of the declared default columns is in the response', () => {
      const [sprocket] = WIDGET_LIST.rows;
      renderWidgetTable(
        NO_PREFERENCES,
        { ...WIDGET_LIST, rows: [{ ...sprocket, 'widget.name': null }] },
        { ...WIDGET_TYPE, identityFields: ['widget.size'], defaultColumns: ['widget.color'] }
      );

      expect(
        within(getCell(0, 'widget.name') as HTMLElement).getByText(NO_VALUE_LABEL)
      ).toBeTruthy();
    });

    it('is not filled when the first declared default column is not in the response', () => {
      const [sprocket] = WIDGET_LIST.rows;
      renderWidgetTable(
        NO_PREFERENCES,
        { ...WIDGET_LIST, rows: [{ ...sprocket, 'widget.name': null }] },
        {
          ...WIDGET_TYPE,
          identityFields: ['widget.size'],
          defaultColumns: ['widget.color', 'widget.name'],
        }
      );

      expect(
        within(getCell(0, 'widget.name') as HTMLElement).getByText(NO_VALUE_LABEL)
      ).toBeTruthy();
    });

    it('shows the fallback as text when the name column is a date', () => {
      const [sprocket] = WIDGET_LIST.rows;
      renderWidgetTable(
        NO_PREFERENCES,
        { ...WIDGET_LIST, rows: [{ ...sprocket, 'widget.name': 'web-001', last_seen: null }] },
        { ...WIDGET_TYPE, defaultColumns: ['last_seen', 'widget.name'] }
      );

      expect(getCell(0, 'last_seen')).toHaveTextContent(/^web-001$/);
    });
  });

  it('renders a placeholder for an empty cell', () => {
    renderTable(smallList([hostRow({ 'host.name': 'web-001', 'cloud.account.id': null })]));

    expect(
      within(getCell(0, 'cloud.account.id') as HTMLElement).getByText(NO_VALUE_LABEL)
    ).toBeTruthy();
  });

  it('sorts the held rows when a column sort is picked', async () => {
    renderTable(
      smallList([
        hostRow({ 'host.name': 'web-002' }),
        hostRow({ 'host.name': 'db-001' }),
        hostRow({ 'host.name': null }),
      ])
    );
    expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('web-002');

    const sortAscending = within(openColumnActions(NAME_COLUMN_ID))
      .getAllByRole('button')
      .find((button) => button.textContent?.startsWith('Sort'));
    if (!sortAscending) {
      throw new Error('No sort action');
    }
    fireEvent.click(sortAscending);

    await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('db-001'));
    expect(getCell(1, NAME_COLUMN_ID)).toHaveTextContent('web-002');
  });

  it.each(['normal', 'truncated'] as const)(
    'does not add a summary line to the toolbar for a %s list',
    (scenario) => {
      renderTable(getFixture(scenario));

      expect(screen.queryByTestId('entityInventoryTableSummary')).not.toBeInTheDocument();
      expect(screen.queryByText(/^Showing \d/)).not.toBeInTheDocument();
    }
  );

  it('styles the grid like the design: horizontal row borders, a shaded header and no stripes', () => {
    renderTable(getFixture('normal'));

    const grid = document.querySelector('.euiDataGrid');
    expect(grid).toHaveClass('euiDataGrid--bordersHorizontal');
    expect(grid).toHaveClass('euiDataGrid--headerShade');
    expect(grid).not.toHaveClass('euiDataGrid--stripes');
  });

  it('frames the table in a panel and keeps the keyboard shortcuts control', () => {
    renderTable(getFixture('normal'));

    expect(screen.getByTestId('entityInventoryTable')).toHaveClass('euiPanel');
    expect(screen.getByTestId('dataGridKeyboardShortcutsButton')).toBeInTheDocument();
  });

  it('shows 10 rows per page by default', () => {
    renderTable(getFixture('normal'));

    expect(DEFAULT_PAGE_SIZE).toBe(10);
    expect(screen.getByRole('button', { name: 'Rows per page: 10' })).toBeInTheDocument();
  });

  it('clears an active sort on reset', async () => {
    renderTable(
      smallList([
        hostRow({ 'host.name': 'web-002' }),
        hostRow({ 'host.name': 'db-001' }),
        hostRow({ 'host.name': 'api-003' }),
      ])
    );
    const sortAscending = within(openColumnActions(NAME_COLUMN_ID))
      .getAllByRole('button')
      .find((button) => button.textContent?.startsWith('Sort'));
    if (!sortAscending) {
      throw new Error('No sort action');
    }
    fireEvent.click(sortAscending);
    await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('api-003'));

    fireEvent.click(screen.getByRole('button', { name: RESET_TO_DEFAULT_LABEL }));

    await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('web-002'));
    expect(getCell(1, NAME_COLUMN_ID)).toHaveTextContent('db-001');
    expect(getCell(2, NAME_COLUMN_ID)).toHaveTextContent('api-003');
  });

  it('restores the default columns on reset', async () => {
    renderTable(getFixture('normal'));

    const hideColumn = within(openColumnActions('cloud.account.id'))
      .getAllByRole('button')
      .find((button) => button.textContent === 'Hide column');
    if (!hideColumn) {
      throw new Error('No hide action');
    }
    fireEvent.click(hideColumn);
    await waitFor(() =>
      expect(screen.queryByTestId('dataGridHeaderCell-cloud.account.id')).not.toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole('button', { name: RESET_TO_DEFAULT_LABEL }));

    expect(await screen.findByTestId('dataGridHeaderCell-cloud.account.id')).toBeInTheDocument();
    expect(getHeaderIds()).toEqual(['host.name', 'cloud.account.id', 'last_seen']);
  });

  it('hides a column the user turned on when the table is reset', async () => {
    renderTable(getFixture('normal'));
    getColumnSelectorIds();
    fireEvent.click(screen.getByTestId('dataGridColumnSelectorToggleColumnVisibility-os.type'));
    expect(await screen.findByTestId('dataGridHeaderCell-os.type')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: RESET_TO_DEFAULT_LABEL }));

    await waitFor(() =>
      expect(getHeaderIds()).toEqual(['host.name', 'cloud.account.id', 'last_seen'])
    );
  });
  describe('pagination', () => {
    // Newest first, as the route returns them: host-23 first and host-00 last.
    const hostNames = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `host-${String(count - 1 - index).padStart(2, '0')}`
      );
    const listOf = (count: number) =>
      smallList(hostNames(count).map((name) => hostRow({ 'host.name': name })));

    const goToPage = (pageNumber: number) =>
      fireEvent.click(screen.getByTestId(`pagination-button-${pageNumber - 1}`));

    const sortNameAscending = () => {
      const sortAscending = within(openColumnActions(NAME_COLUMN_ID))
        .getAllByRole('button')
        .find((button) => button.textContent?.startsWith('Sort'));
      if (!sortAscending) {
        throw new Error('No sort action');
      }
      fireEvent.click(sortAscending);
    };

    // The grid numbers cells by their position in all rows, so page two starts at row 10.
    const expectFirstPage = (pageSize = 10) => {
      expect(getCell(0, NAME_COLUMN_ID)).toBeInTheDocument();
      expect(
        document.querySelector(`[data-gridcell-row-index="${pageSize}"]`)
      ).not.toBeInTheDocument();
    };

    it('shows the next rows when a page is picked', async () => {
      renderTable(listOf(24));
      expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('host-23');
      expect(getCell(9, NAME_COLUMN_ID)).toHaveTextContent('host-14');

      goToPage(2);

      await waitFor(() => expect(getCell(10, NAME_COLUMN_ID)).toHaveTextContent('host-13'));
      expect(getCell(19, NAME_COLUMN_ID)).toHaveTextContent('host-04');
      goToPage(3);
      await waitFor(() => expect(getCell(20, NAME_COLUMN_ID)).toHaveTextContent('host-03'));
      expect(getCell(23, NAME_COLUMN_ID)).toHaveTextContent('host-00');
    });

    it('goes back to the first page when the sort changes', async () => {
      renderTable(listOf(24));
      goToPage(2);
      await waitFor(() => expect(getCell(10, NAME_COLUMN_ID)).toHaveTextContent('host-13'));

      sortNameAscending();

      await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('host-00'));
      expectFirstPage();
    });

    it('goes back to the first page when the page size changes', async () => {
      renderTable(listOf(60));
      goToPage(2);
      await waitFor(() => expect(getCell(10, NAME_COLUMN_ID)).toHaveTextContent('host-49'));

      fireEvent.click(screen.getByRole('button', { name: 'Rows per page: 10' }));
      fireEvent.click(await screen.findByTestId('tablePagination-25-rows'));

      await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('host-59'));
      expect(getCell(24, NAME_COLUMN_ID)).toHaveTextContent('host-35');
      expectFirstPage(25);
    });

    it('goes back to the first page when the rows are replaced', async () => {
      const { rerender } = renderTable(listOf(24));
      goToPage(2);
      await waitFor(() => expect(getCell(10, NAME_COLUMN_ID)).toHaveTextContent('host-13'));

      rerender(
        <Providers services={createAppServicesMock()}>
          <StatefulEntityDataGrid
            entityType={HOST_TYPE_FIXTURE}
            list={smallList(
              ['fresh-b', 'fresh-a', ...hostNames(22)].map((name) => hostRow({ 'host.name': name }))
            )}
          />
        </Providers>
      );

      await waitFor(() => expect(getCell(0, NAME_COLUMN_ID)).toHaveTextContent('fresh-b'));
      expectFirstPage();
    });
  });

  describe('metric trends', () => {
    const CPU_COLUMN_ID = 'system.cpu.utilization';
    const METRIC_COLUMNS: ListResponse['columns'] = [
      { name: 'entity.id', kind: 'id' },
      { name: 'host.name', kind: 'identity' },
      { name: CPU_COLUMN_ID, kind: 'metric', agg: 'avg', unit: 'percent' },
    ];
    // The host type shows only its declared default columns, so the metric column must be one.
    const METRIC_HOST_TYPE: InventoryType = {
      ...HOST_TYPE_FIXTURE,
      defaultColumns: ['host.name', CPU_COLUMN_ID],
    };
    // Newest first: host-23 first and host-00 last, with 0.23 down to 0 CPU.
    const metricList = (count: number): ListResponse => ({
      ...smallList([]),
      columns: METRIC_COLUMNS,
      rows: Array.from({ length: count }, (_, index) => {
        const position = count - 1 - index;
        return {
          'entity.id': `host:${position}`,
          'host.name': `host-${String(position).padStart(2, '0')}`,
          [CPU_COLUMN_ID]: position / 100,
        };
      }),
    });
    const seriesFor = (entityIds: string[]): MetricSeriesByEntityId =>
      Object.fromEntries(
        entityIds.map((id) => [id, { [CPU_COLUMN_ID]: [{ x: '2026-12-08T00:00:00.000Z', y: 1 }] }])
      );

    const fixtureClient = createFixtureEntityInventoryApiClient();
    const respondWith = async (timeseries: MetricSeriesByEntityId): Promise<DetailsResponse> => ({
      ...(await fixtureClient.getEntityDetails('host', { from: '', to: '', entities: [] }, {})),
      timeseries,
    });
    const createGetEntityDetails = () => jest.fn(fixtureClient.getEntityDetails);
    const renderMetricTable = (
      list: ListResponse,
      getEntityDetails: ReturnType<typeof createGetEntityDetails>
    ) => {
      const services = createAppServicesMock({
        inventoryApi: { ...fixtureClient, getEntityDetails },
      });
      renderTable(list, services, METRIC_HOST_TYPE);
      return services;
    };

    // jsdom draws no canvas, so a chart is observable only as its container.
    const getSparkline = (rowIndex: number) =>
      within(
        within(getCell(rowIndex, CPU_COLUMN_ID) as HTMLElement).getByTestId(
          'entityInventoryMetricSparkline'
        )
      );
    const flushRequests = () => act(async () => {});

    it('shows a loading chart beside each value, then the chart of its series', async () => {
      const getEntityDetails = createGetEntityDetails();
      let respond: (response: DetailsResponse) => void = () => {};
      getEntityDetails.mockImplementationOnce(
        () =>
          new Promise<DetailsResponse>((resolve) => {
            respond = resolve;
          })
      );
      renderMetricTable(metricList(2), getEntityDetails);

      expect(getCell(0, CPU_COLUMN_ID)).toHaveTextContent('1%');
      expect(getSparkline(0).getByRole('progressbar', { hidden: true })).toBeInTheDocument();

      respond(await respondWith(seriesFor(['host:1', 'host:0'])));

      await waitFor(() =>
        expect(getSparkline(0).getByRole('graphics-document', { hidden: true })).toBeInTheDocument()
      );
      expect(getSparkline(0).queryByRole('progressbar', { hidden: true })).not.toBeInTheDocument();
      expect(getCell(0, CPU_COLUMN_ID)).toHaveTextContent('1%');
    });

    it('keeps the values and shows an error toast when the series fail to load', async () => {
      const getEntityDetails = createGetEntityDetails();
      const error = new Error('boom');
      getEntityDetails.mockRejectedValueOnce(error);
      const { notifications } = renderMetricTable(metricList(2), getEntityDetails);

      await waitFor(() =>
        expect(notifications.toasts.addError).toHaveBeenCalledWith(error, {
          title: SPARKLINES_LOAD_ERROR_TOAST_TITLE,
        })
      );
      expect(notifications.toasts.addError).toHaveBeenCalledTimes(1);
      expect(getCell(0, CPU_COLUMN_ID)).toHaveTextContent('1%');
      expect(getCell(1, CPU_COLUMN_ID)).toHaveTextContent('0%');
      expect(getSparkline(0).queryByRole('graphics-document', { hidden: true })).toBeNull();
    });

    it('requests no series for a list without metric columns', async () => {
      const getEntityDetails = createGetEntityDetails();
      const { notifications } = renderMetricTable(getFixture('normal'), getEntityDetails);
      await flushRequests();

      expect(getEntityDetails).not.toHaveBeenCalled();
      expect(notifications.toasts.addError).not.toHaveBeenCalled();
    });

    it('requests the series once', async () => {
      const getEntityDetails = createGetEntityDetails();
      // After the first call a request never answers, so a request loop stops growing here and the
      // assertion below fails with the call count, instead of the test never finishing.
      getEntityDetails
        .mockImplementationOnce(() => respondWith(seriesFor(['host:1', 'host:0'])))
        .mockImplementation(() => new Promise<DetailsResponse>(() => {}));
      renderMetricTable(metricList(2), getEntityDetails);

      // The response renders the grid again; each flush gives a request loop another turn to start.
      await flushRequests();

      expect(getSparkline(0).getByRole('graphics-document', { hidden: true })).toBeInTheDocument();
      expect(getEntityDetails).toHaveBeenCalledTimes(1);
    });

    it("requests the series of the new page's entities when a page is picked", async () => {
      const getEntityDetails = createGetEntityDetails();
      renderMetricTable(metricList(24), getEntityDetails);
      await flushRequests();
      expect(getEntityDetails).toHaveBeenCalledTimes(1);
      expect(getEntityDetails.mock.calls[0][1].entities).toHaveLength(10);
      expect(getEntityDetails.mock.calls[0][1].entities[0]).toEqual({ 'host.name': 'host-23' });

      fireEvent.click(screen.getByTestId('pagination-button-1'));
      await flushRequests();

      expect(getEntityDetails).toHaveBeenCalledTimes(2);
      expect(getEntityDetails.mock.calls[1][1].entities).toEqual(
        Array.from({ length: 10 }, (_, index) => ({
          'host.name': `host-${String(13 - index).padStart(2, '0')}`,
        }))
      );
    });
  });
});
