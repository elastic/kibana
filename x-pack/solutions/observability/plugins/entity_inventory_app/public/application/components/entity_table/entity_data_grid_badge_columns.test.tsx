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
import type {
  InventoryRow,
  InventoryType,
  ListResponse,
} from '@kbn/entity-inventory-plugin/common';
import {
  HOST_TYPE_FIXTURE,
  K8S_DEPLOYMENT_TYPE_FIXTURE,
} from '../../../__fixtures__/inventory_data';
import { buildScenarioListResponse } from '../../../__fixtures__/inventory_scenarios';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../../mocks';
import { BADGE_CELL_VALUE_TEST_SUBJ } from './badge_cell';
import type { EntityDataGridProps } from './entity_data_grid';
import { EntityDataGrid } from './entity_data_grid';
import { NO_VALUE_LABEL } from './translations';
import type { EntityTablePreferences } from './use_entity_table_state';
import { NO_PREFERENCES } from './use_entity_table_state';

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

const noop = () => {};

const CLUSTER_COLUMN_ID = 'k8s.cluster.name';
const NAMESPACE_COLUMN_ID = 'kubernetes.namespace';
const DEPLOYMENT_COLUMN_ID = 'kubernetes.deployment.name';
const AVAILABLE_COLUMN_ID = 'k8s.deployment.available';
const LAST_SEEN_COLUMN_ID = 'last_seen';
const HOST_NAME_COLUMN_ID = 'host.name';

/** The grid of a loaded list with the preferences kept in state, as `EntityTable` keeps them. */
const StatefulEntityDataGrid = ({
  initialPreferences,
  ...props
}: Pick<EntityDataGridProps, 'entityType' | 'list'> & {
  initialPreferences: EntityTablePreferences;
}) => {
  const [preferences, setPreferences] = useState<EntityTablePreferences>(initialPreferences);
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

const getListColumns = (type: string): ListResponse['columns'] => {
  const list = buildScenarioListResponse(type, 'normal');
  if (!list) {
    throw new Error(`Missing ${type} fixture`);
  }
  return list.columns;
};

/** A list of `rows` over the fixture columns of `type`; a column a row does not set is null. */
const smallList = (type: string, rows: InventoryRow[]): ListResponse => {
  const columns = getListColumns(type);
  const emptyRow = Object.fromEntries(columns.map(({ name }) => [name, null]));
  return {
    columns,
    rows: rows.map((row) => ({ ...emptyRow, ...row })),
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
};

const k8sList = (rows: InventoryRow[]) => smallList(K8S_DEPLOYMENT_TYPE_FIXTURE.type, rows);
const hostList = (rows: InventoryRow[]) => smallList(HOST_TYPE_FIXTURE.type, rows);

/** Renders the grid and lets the metric series requests of its rows settle. */
const renderTable = async (
  list: ListResponse,
  entityType: InventoryType = K8S_DEPLOYMENT_TYPE_FIXTURE,
  initialPreferences: EntityTablePreferences = NO_PREFERENCES
) => {
  const services = createAppServicesMock();
  jest
    .mocked(services.uiSettings.get)
    .mockImplementation((key: string) =>
      key === UI_SETTINGS.DATE_FORMAT ? 'YYYY-MM-DD' : undefined
    );
  render(
    <I18nProvider>
      <MockEntityInventoryProvider
        entityCategory="hosts"
        services={services}
        history={createMemoryHistory()}
      >
        <StatefulEntityDataGrid
          entityType={entityType}
          list={list}
          initialPreferences={initialPreferences}
        />
      </MockEntityInventoryProvider>
    </I18nProvider>
  );
  await act(async () => {});
};

const getCell = (rowIndex: number, columnId: string): HTMLElement => {
  const cell = document.querySelector<HTMLElement>(
    `[data-gridcell-row-index="${rowIndex}"][data-gridcell-column-id="${columnId}"]`
  );
  if (!cell) {
    throw new Error(`No cell at row ${rowIndex} of ${columnId}`);
  }
  return cell;
};

const getBadgeTexts = (rowIndex: number, columnId: string) =>
  within(getCell(rowIndex, columnId))
    .queryAllByTestId(BADGE_CELL_VALUE_TEST_SUBJ)
    .map(({ textContent }) => textContent);

const DEPLOYMENT_ROW: InventoryRow = {
  'entity.id': 'k8s.deployment:shop/cart-0',
  [NAMESPACE_COLUMN_ID]: 'shop',
  [DEPLOYMENT_COLUMN_ID]: 'cart-0',
  [CLUSTER_COLUMN_ID]: 'prod-cluster-0',
  [AVAILABLE_COLUMN_ID]: 3,
  [LAST_SEEN_COLUMN_ID]: '2026-10-30T12:00:00.000Z',
};

describe('EntityDataGrid badge columns', () => {
  it('shows the cluster and the namespace as badges', async () => {
    await renderTable(
      k8sList([DEPLOYMENT_ROW, { ...DEPLOYMENT_ROW, [CLUSTER_COLUMN_ID]: 'prod-cluster-1' }])
    );

    expect(getBadgeTexts(0, CLUSTER_COLUMN_ID)).toEqual(['prod-cluster-0']);
    expect(getBadgeTexts(1, CLUSTER_COLUMN_ID)).toEqual(['prod-cluster-1']);
    expect(getBadgeTexts(0, NAMESPACE_COLUMN_ID)).toEqual(['shop']);
  });

  it('shows the placeholder and no badge for an empty badge cell', async () => {
    await renderTable(k8sList([{ ...DEPLOYMENT_ROW, [CLUSTER_COLUMN_ID]: null }]));

    expect(getBadgeTexts(0, CLUSTER_COLUMN_ID)).toEqual([]);
    expect(within(getCell(0, CLUSTER_COLUMN_ID)).getByText(NO_VALUE_LABEL)).toBeInTheDocument();
  });

  it('shows one badge per value of a multi-value cell', async () => {
    await renderTable(k8sList([{ ...DEPLOYMENT_ROW, [CLUSTER_COLUMN_ID]: ['a', 'b'] }]));

    expect(getBadgeTexts(0, CLUSTER_COLUMN_ID)).toEqual(['a', 'b']);
  });

  describe('the name column', () => {
    it('shows the name as text, although its field is a badge column', async () => {
      await renderTable(k8sList([DEPLOYMENT_ROW]));

      expect(getBadgeTexts(0, DEPLOYMENT_COLUMN_ID)).toEqual([]);
      expect(getCell(0, DEPLOYMENT_COLUMN_ID)).toHaveTextContent(/^cart-0$/);
    });

    it('shows the identity fallback as text when the name is empty', async () => {
      await renderTable(k8sList([{ ...DEPLOYMENT_ROW, [DEPLOYMENT_COLUMN_ID]: null }]));

      expect(getBadgeTexts(0, DEPLOYMENT_COLUMN_ID)).toEqual([]);
      expect(getCell(0, DEPLOYMENT_COLUMN_ID)).toHaveTextContent(/^shop$/);
    });

    it('shows a badge column as badges when the type declares no default columns, as nothing names the entity', async () => {
      await renderTable(k8sList([DEPLOYMENT_ROW]), {
        ...K8S_DEPLOYMENT_TYPE_FIXTURE,
        defaultColumns: undefined,
      });

      expect(getBadgeTexts(0, DEPLOYMENT_COLUMN_ID)).toEqual(['cart-0']);
    });
  });

  it('renders the metric and last seen columns as before, without badges', async () => {
    await renderTable(k8sList([DEPLOYMENT_ROW]));

    expect(getBadgeTexts(0, AVAILABLE_COLUMN_ID)).toEqual([]);
    expect(getCell(0, AVAILABLE_COLUMN_ID)).toHaveTextContent(/^3$/);
    expect(getBadgeTexts(0, LAST_SEEN_COLUMN_ID)).toEqual([]);
    expect(getCell(0, LAST_SEEN_COLUMN_ID)).toHaveTextContent(/^2026-10-30$/);
  });

  it('shows the cluster of a host as badges, with the host name as text', async () => {
    await renderTable(
      hostList([{ [HOST_NAME_COLUMN_ID]: 'web-001', [CLUSTER_COLUMN_ID]: 'prod-cluster-0' }]),
      HOST_TYPE_FIXTURE,
      { visibleColumns: [HOST_NAME_COLUMN_ID, CLUSTER_COLUMN_ID] }
    );

    expect(getBadgeTexts(0, CLUSTER_COLUMN_ID)).toEqual(['prod-cluster-0']);
    expect(getBadgeTexts(0, HOST_NAME_COLUMN_ID)).toEqual([]);
    expect(getCell(0, HOST_NAME_COLUMN_ID)).toHaveTextContent(/^web-001$/);
  });

  it('sorts the rows by the cluster value', async () => {
    await renderTable(
      k8sList(
        ['prod-cluster-b', 'prod-cluster-c', 'prod-cluster-a'].map((cluster) => ({
          ...DEPLOYMENT_ROW,
          [CLUSTER_COLUMN_ID]: cluster,
        }))
      )
    );

    fireEvent.click(screen.getByTestId(`dataGridHeaderCellActionButton-${CLUSTER_COLUMN_ID}`));
    const sortAscending = within(
      screen.getByTestId(`dataGridHeaderCellActionGroup-${CLUSTER_COLUMN_ID}`)
    )
      .getAllByRole('button')
      .find((button) => button.textContent?.startsWith('Sort'));
    if (!sortAscending) {
      throw new Error('No sort action');
    }
    fireEvent.click(sortAscending);

    await waitFor(() => expect(getBadgeTexts(0, CLUSTER_COLUMN_ID)).toEqual(['prod-cluster-a']));
    expect(getBadgeTexts(1, CLUSTER_COLUMN_ID)).toEqual(['prod-cluster-b']);
    expect(getBadgeTexts(2, CLUSTER_COLUMN_ID)).toEqual(['prod-cluster-c']);
  });
});
