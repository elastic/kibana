/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { AlertCountsError, ListResponse } from '@kbn/entity-inventory-plugin/common';
import { HOST_TYPE_FIXTURE } from '../../../__fixtures__/inventory_data';
import { buildScenarioListResponse } from '../../../__fixtures__/inventory_scenarios';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../../mocks';
import { EntityTablePreferencesProvider } from '../../context/entity_table_preferences_context';
import type { EntityListResult } from '../../hooks/use_entity_list';
import { INITIAL_LIST_RESPONSE } from '../../hooks/use_entity_list';
import { EntityTable } from './entity_table';
import { ALERT_COUNT_COLUMN_ID } from '../../utils/alert_counts';
import { UNKNOWN_ALERT_COUNT_PLACEHOLDER } from './entity_table_cells';
import {
  ALERT_COUNTS_FAILED_TEXT,
  ALERT_COUNTS_FAILED_TITLE,
  ALERT_COUNTS_INCOMPLETE_TITLE,
  getActiveAlertsBadgeLabel,
} from './translations';

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

const getHostList = (): ListResponse => {
  const list = buildScenarioListResponse('host', 'normal');
  if (!list) {
    throw new Error('Missing host fixture');
  }
  return list;
};

const renderTable = (listResult: Partial<EntityListResult>) => {
  const refresh = jest.fn();
  const services = createAppServicesMock();
  const history = createMemoryHistory();
  const buildTable = (nextListResult: Partial<EntityListResult>) => (
    <I18nProvider>
      <MockEntityInventoryProvider entityCategory="hosts" services={services} history={history}>
        <EntityTablePreferencesProvider>
          <EntityTable
            entityType={HOST_TYPE_FIXTURE}
            listResult={{ data: INITIAL_LIST_RESPONSE, loading: false, refresh, ...nextListResult }}
            onDetailsSourceProblemsChange={jest.fn()}
          />
        </EntityTablePreferencesProvider>
      </MockEntityInventoryProvider>
    </I18nProvider>
  );
  const { rerender } = render(buildTable(listResult));
  return {
    refresh,
    rerenderWith: (nextListResult: Partial<EntityListResult>) =>
      rerender(buildTable(nextListResult)),
  };
};

// The rows sort by the count, most first, so the counted entity comes first.
const getAlertCountCell = (rowIndex: number) =>
  document.querySelector(
    `[data-gridcell-row-index="${rowIndex}"][data-gridcell-column-id="${ALERT_COUNT_COLUMN_ID}"]`
  );

describe('EntityTable', () => {
  it('shows a skeleton while the first list loads', () => {
    renderTable({ loading: true });

    expect(screen.getByTestId('entityInventoryTableSkeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('entityInventoryTable')).not.toBeInTheDocument();
  });

  it('keeps the rows up with a progress bar while a new range loads', () => {
    renderTable({ data: getHostList(), loading: true });

    expect(screen.getByTestId('entityInventoryTableReloading')).toBeInTheDocument();
    expect(screen.getByTestId('entityInventoryTable')).toBeInTheDocument();
  });

  it('shows the error with a retry that loads the list again', () => {
    const { refresh } = renderTable({ error: new Error('boom') });

    expect(screen.getByTestId('entityInventoryTableError')).toHaveTextContent('boom');
    fireEvent.click(screen.getByTestId('entityInventoryTableRetry'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows the skeleton, not the error, while a retry after a failure loads', () => {
    renderTable({ error: new Error('boom'), loading: true });

    expect(screen.getByTestId('entityInventoryTableSkeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('entityInventoryTableError')).not.toBeInTheDocument();
  });

  it('shows the empty prompt when no entities match', () => {
    renderTable({ data: INITIAL_LIST_RESPONSE });

    expect(screen.getByTestId('entityInventoryTableEmpty')).toBeInTheDocument();
    expect(screen.queryByTestId('entityInventoryTable')).not.toBeInTheDocument();
  });

  describe('alert counts warning', () => {
    const CALLOUT_TEST_SUBJ = 'entityInventoryAlertCountsIncompleteCallout';
    const FAILED_CALLOUT_TEST_SUBJ = 'entityInventoryAlertCountsFailedCallout';

    const withCountErrors = (kinds: Array<AlertCountsError['kind']>): ListResponse => ({
      ...getHostList(),
      alertCounts: {
        byEntityId: {},
        inMaintenanceByEntityId: {},
        query: null,
        errors: kinds.map((kind) => ({
          indexPattern: '.alerts-*',
          kind,
          status: null,
          reason: kind,
        })),
      },
    });

    it.each(['partial', 'limitReached'] as const)(
      'warns above the grid that the counts may be incomplete when they are %s',
      (kind) => {
        renderTable({ data: withCountErrors([kind]) });

        const callout = screen.getByTestId(CALLOUT_TEST_SUBJ);
        expect(callout).toHaveTextContent(ALERT_COUNTS_INCOMPLETE_TITLE);
        // `querySelectorAll` returns elements in document order.
        const order = Array.from(
          document.querySelectorAll(
            `[data-test-subj="${CALLOUT_TEST_SUBJ}"], [data-test-subj="entityInventoryTable"]`
          )
        ).map((element) => element.getAttribute('data-test-subj'));
        expect(order).toEqual([CALLOUT_TEST_SUBJ, 'entityInventoryTable']);
      }
    );

    it('shows an entity the limited counts leave out as unknown, under the warning', () => {
      const list = withCountErrors(['limitReached']);
      const [counted] = list.rows;
      const countedId = String(counted['entity.id']);
      renderTable({
        data: {
          ...list,
          alertCounts: list.alertCounts && {
            ...list.alertCounts,
            byEntityId: { [countedId]: 4 },
          },
        },
      });

      expect(screen.getByTestId(CALLOUT_TEST_SUBJ)).toBeInTheDocument();
      expect(getAlertCountCell(0)).toHaveTextContent(getActiveAlertsBadgeLabel(4));
      expect(getAlertCountCell(1)).toHaveTextContent(UNKNOWN_ALERT_COUNT_PLACEHOLDER);
    });

    it('warns once when the counts are both partial and limited', () => {
      renderTable({ data: withCountErrors(['partial', 'limitReached']) });

      expect(screen.getAllByTestId(CALLOUT_TEST_SUBJ)).toHaveLength(1);
    });

    it('does not warn when the counts are complete', () => {
      renderTable({ data: withCountErrors([]) });

      expect(screen.queryByTestId(CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
    });

    it('says above the grid that the counts could not be loaded when they failed', () => {
      renderTable({ data: withCountErrors(['partial', 'failed']) });

      const callout = screen.getByTestId(FAILED_CALLOUT_TEST_SUBJ);
      expect(callout).toHaveTextContent(ALERT_COUNTS_FAILED_TITLE);
      expect(callout).toHaveTextContent(ALERT_COUNTS_FAILED_TEXT);
      const order = Array.from(
        document.querySelectorAll(
          `[data-test-subj="${FAILED_CALLOUT_TEST_SUBJ}"], [data-test-subj="entityInventoryTable"]`
        )
      ).map((element) => element.getAttribute('data-test-subj'));
      expect(order).toEqual([FAILED_CALLOUT_TEST_SUBJ, 'entityInventoryTable']);
      expect(screen.queryByTestId(CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
    });

    it.each(['partial', 'limitReached'] as const)(
      'does not say the counts could not be loaded when they are %s',
      (kind) => {
        renderTable({ data: withCountErrors([kind]) });

        expect(screen.queryByTestId(FAILED_CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
      }
    );

    it('shows no callout when the counts are unusable', () => {
      renderTable({ data: withCountErrors(['partial', 'failed', 'unusable']) });

      expect(screen.queryByTestId(CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
      expect(screen.queryByTestId(FAILED_CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
    });

    it('shows no callout when the response has no counts', () => {
      renderTable({ data: getHostList() });

      expect(screen.queryByTestId(CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
      expect(screen.queryByTestId(FAILED_CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
    });

    it('does not warn when no entities match', () => {
      renderTable({ data: { ...withCountErrors(['partial']), rows: [] } });

      expect(screen.queryByTestId(CALLOUT_TEST_SUBJ)).not.toBeInTheDocument();
    });
  });

  it('shows the grid when the list has rows', () => {
    renderTable({ data: getHostList() });

    expect(screen.getByTestId('entityInventoryTable')).toBeInTheDocument();
    expect(screen.queryByTestId('entityInventoryTableReloading')).not.toBeInTheDocument();
  });

  it('keeps the column choices through a failed load that unmounts the grid', async () => {
    const { rerenderWith } = renderTable({ data: getHostList() });
    fireEvent.click(screen.getByTestId('dataGridHeaderCellActionButton-cloud.account.id'));
    const hideColumn = within(screen.getByTestId('dataGridHeaderCellActionGroup-cloud.account.id'))
      .getAllByRole('button')
      .find((button) => button.textContent === 'Hide column');
    if (!hideColumn) {
      throw new Error('No hide action');
    }
    fireEvent.click(hideColumn);
    await waitFor(() =>
      expect(screen.queryByTestId('dataGridHeaderCell-cloud.account.id')).not.toBeInTheDocument()
    );

    rerenderWith({ error: new Error('boom') });
    expect(screen.queryByTestId('entityInventoryTable')).not.toBeInTheDocument();
    rerenderWith({ data: getHostList() });

    expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
    expect(screen.getByTestId('dataGridHeaderCell-host.name')).toBeInTheDocument();
    expect(screen.queryByTestId('dataGridHeaderCell-cloud.account.id')).not.toBeInTheDocument();
  });
});
