/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DataView } from '@kbn/data-views-plugin/public';
import { ESQLDataGridAccordion } from './esql_data_grid_accordion';
import type { ESQLDataGridAttrs } from './helpers';

jest.mock('@kbn/esql-datagrid/public', () => ({
  ESQLDataGrid: () => <div data-test-subj="mockESQLDataGrid" />,
}));

const dataGridAttrs: ESQLDataGridAttrs = {
  rows: [['a'], ['b'], ['c']],
  columns: [],
  dataView: {} as DataView,
};

const renderAccordion = (props: Partial<React.ComponentProps<typeof ESQLDataGridAccordion>> = {}) =>
  render(
    <ESQLDataGridAccordion
      isAccordionOpen={false}
      query={{ esql: 'from index1' }}
      isTableView
      isApproximate={false}
      setIsAccordionOpen={jest.fn()}
      onAccordionToggleCb={jest.fn()}
      {...props}
    />
  );

describe('ESQLDataGridAccordion', () => {
  it('shows the row count once the results are available', () => {
    renderAccordion({ dataGridAttrs });

    expect(screen.getByTestId('ESQLQueryResults')).toBeInTheDocument();
    expect(within(screen.getByTestId('ESQLQueryResultsBadge')).getByText('3')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('renders the header with a spinner while the results are loading', () => {
    renderAccordion({ isLoading: true });

    expect(screen.getByTestId('ESQLQueryResults')).toBeInTheDocument();
    expect(screen.getByText('ES|QL Query Results')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('ESQLQueryResultsBadge')).getByLabelText(
        'Loading ES|QL query results'
      )
    ).toBeInTheDocument();
  });

  it('renders the header without a badge when the results failed to load', () => {
    renderAccordion({ isLoading: false });

    expect(screen.getByTestId('ESQLQueryResults')).toBeInTheDocument();
    expect(screen.getByTestId('ESQLQueryResultsBadge')).toBeEmptyDOMElement();
  });

  it('shows the spinner instead of the row count while refreshing existing results', () => {
    renderAccordion({ dataGridAttrs, isLoading: true });

    const badge = screen.getByTestId('ESQLQueryResultsBadge');
    expect(within(badge).getByLabelText('Loading ES|QL query results')).toBeInTheDocument();
    expect(within(badge).queryByText('3')).not.toBeInTheDocument();
  });

  it('keeps the previous results in the open grid while refreshing', () => {
    renderAccordion({ dataGridAttrs, isLoading: true, isAccordionOpen: true });

    expect(screen.getByTestId('mockESQLDataGrid')).toBeInTheDocument();
    expect(screen.queryByTestId('ESQLQueryResultsEmpty')).not.toBeInTheDocument();
  });

  it('returns to the row count once the refresh finishes', () => {
    const { rerender } = renderAccordion({ dataGridAttrs, isLoading: true });
    expect(screen.queryByText('3')).not.toBeInTheDocument();

    rerender(
      <ESQLDataGridAccordion
        isAccordionOpen={false}
        dataGridAttrs={{ ...dataGridAttrs, rows: [['a'], ['b']] }}
        isLoading={false}
        query={{ esql: 'from index1' }}
        isTableView
        isApproximate={false}
        setIsAccordionOpen={jest.fn()}
        onAccordionToggleCb={jest.fn()}
      />
    );

    const badge = screen.getByTestId('ESQLQueryResultsBadge');
    expect(within(badge).getByText('2')).toBeInTheDocument();
    expect(within(badge).queryByLabelText('Loading ES|QL query results')).not.toBeInTheDocument();
  });

  it('mounts the data grid only when open and results are available', () => {
    const { rerender } = renderAccordion({ dataGridAttrs, isAccordionOpen: false });
    expect(screen.queryByTestId('mockESQLDataGrid')).not.toBeInTheDocument();

    rerender(
      <ESQLDataGridAccordion
        isAccordionOpen
        dataGridAttrs={dataGridAttrs}
        query={{ esql: 'from index1' }}
        isTableView
        isApproximate={false}
        setIsAccordionOpen={jest.fn()}
        onAccordionToggleCb={jest.fn()}
      />
    );
    expect(screen.getByTestId('mockESQLDataGrid')).toBeInTheDocument();
    expect(screen.queryByTestId('ESQLQueryResultsEmpty')).not.toBeInTheDocument();
  });

  it('shows an empty message when opened without results', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: false });

    expect(screen.getByTestId('ESQLQueryResultsEmpty')).toHaveTextContent('No results to display');
    expect(screen.queryByTestId('mockESQLDataGrid')).not.toBeInTheDocument();
  });

  it('shows no empty message while opened and still loading', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: true });

    expect(screen.queryByTestId('ESQLQueryResultsEmpty')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mockESQLDataGrid')).not.toBeInTheDocument();
  });

  it('reports toggles through the callbacks', async () => {
    const setIsAccordionOpen = jest.fn();
    const onAccordionToggleCb = jest.fn();
    renderAccordion({ isLoading: true, setIsAccordionOpen, onAccordionToggleCb });

    await userEvent.click(screen.getByRole('button', { name: /ES\|QL Query Results/ }));

    expect(setIsAccordionOpen).toHaveBeenCalledWith(true);
    expect(onAccordionToggleCb).toHaveBeenCalledWith(true);
  });
});
