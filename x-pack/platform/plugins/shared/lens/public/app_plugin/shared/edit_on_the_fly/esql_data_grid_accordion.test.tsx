/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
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

  it('shows a spinner instead of the empty message while opened and still loading', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: true });

    expect(screen.getByTestId('ESQLQueryResultsLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('ESQLQueryResultsEmpty')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mockESQLDataGrid')).not.toBeInTheDocument();
  });

  it('shows a spinner in the header and in the body while opened with no results yet', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: true });

    expect(
      within(screen.getByTestId('ESQLQueryResultsBadge')).getByLabelText(
        'Loading ES|QL query results'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('ESQLQueryResultsLoading')).toBeInTheDocument();
  });

  it('announces the loading state once, from the header, while the body shows its own spinner', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: true });

    expect(screen.getAllByLabelText('Loading ES|QL query results')).toHaveLength(1);
    expect(
      within(screen.getByTestId('ESQLQueryResultsLoading')).queryByLabelText(
        'Loading ES|QL query results'
      )
    ).not.toBeInTheDocument();
  });

  it('keeps the header spinner when the body already shows results', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: true, dataGridAttrs });

    expect(screen.getAllByLabelText('Loading ES|QL query results')).toHaveLength(1);
    expect(screen.getByTestId('ESQLQueryResultsBadge')).not.toBeEmptyDOMElement();
  });

  it('dims the previous results while they refresh', () => {
    const { rerender } = renderAccordion({ isAccordionOpen: true, isLoading: true, dataGridAttrs });

    expect(screen.getByTestId('ESQLQueryResultsBody')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('ESQLQueryResultsBody')).toHaveStyle({ opacity: '0.5' });

    rerender(
      <ESQLDataGridAccordion
        isAccordionOpen
        isLoading={false}
        dataGridAttrs={dataGridAttrs}
        query={{ esql: 'from index1' }}
        isTableView
        isApproximate={false}
        setIsAccordionOpen={jest.fn()}
        onAccordionToggleCb={jest.fn()}
      />
    );

    expect(screen.getByTestId('ESQLQueryResultsBody')).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByTestId('ESQLQueryResultsBody')).not.toHaveStyle({ opacity: '0.5' });
  });

  it('shows no body spinner once results are available', () => {
    renderAccordion({ isAccordionOpen: true, isLoading: true, dataGridAttrs });

    expect(screen.queryByTestId('ESQLQueryResultsLoading')).not.toBeInTheDocument();
  });

  describe('when the query returns no rows', () => {
    const emptyAttrs = { ...dataGridAttrs, rows: [] };

    it('explains the empty result without mounting the data grid', () => {
      renderAccordion({ isAccordionOpen: true, dataGridAttrs: emptyAttrs });

      expect(screen.getByTestId('ESQLQueryResultsNoRows')).toHaveTextContent(
        'No rows match this query'
      );
      expect(screen.queryByTestId('mockESQLDataGrid')).not.toBeInTheDocument();
    });

    it('keeps the zero count in the header badge', () => {
      renderAccordion({ dataGridAttrs: emptyAttrs });

      expect(
        within(screen.getByTestId('ESQLQueryResultsBadge')).getByText('0')
      ).toBeInTheDocument();
    });

    describe('while a new query runs', () => {
      const props = {
        isAccordionOpen: true,
        query: { esql: 'from index1' },
        isTableView: true,
        isApproximate: false,
        dataGridAttrs: emptyAttrs,
        setIsAccordionOpen: jest.fn(),
        onAccordionToggleCb: jest.fn(),
      };

      beforeEach(() => jest.useFakeTimers());
      afterEach(() => jest.useRealTimers());

      it('keeps the message for a fast query, without showing the spinner', () => {
        const { rerender } = render(<ESQLDataGridAccordion {...props} />);

        rerender(<ESQLDataGridAccordion {...props} isLoading />);
        act(() => jest.advanceTimersByTime(100));
        expect(screen.getByTestId('ESQLQueryResultsNoRows')).toBeInTheDocument();
        expect(screen.queryByTestId('ESQLQueryResultsLoading')).not.toBeInTheDocument();

        rerender(<ESQLDataGridAccordion {...props} isLoading={false} />);
        act(() => jest.advanceTimersByTime(1000));
        expect(screen.getByTestId('ESQLQueryResultsNoRows')).toBeInTheDocument();
        expect(screen.queryByTestId('ESQLQueryResultsLoading')).not.toBeInTheDocument();
      });

      it('replaces the message with an undimmed spinner once the query is slow', () => {
        const { rerender } = render(<ESQLDataGridAccordion {...props} />);

        rerender(<ESQLDataGridAccordion {...props} isLoading />);
        act(() => jest.advanceTimersByTime(300));

        expect(screen.getByTestId('ESQLQueryResultsLoading')).toBeInTheDocument();
        expect(screen.queryByTestId('ESQLQueryResultsNoRows')).not.toBeInTheDocument();
        expect(screen.getByTestId('ESQLQueryResultsBody')).not.toHaveStyle({ opacity: '0.5' });
      });

      it('keeps the failed message for a fast query too', () => {
        const { rerender } = render(<ESQLDataGridAccordion {...props} hasError />);

        rerender(<ESQLDataGridAccordion {...props} hasError={false} isLoading />);

        expect(screen.getByTestId('ESQLQueryResultsFailed')).toBeInTheDocument();
        expect(screen.queryByTestId('ESQLQueryResultsLoading')).not.toBeInTheDocument();
      });

      it('shows the spinner right away when there is nothing to keep', () => {
        render(<ESQLDataGridAccordion {...props} dataGridAttrs={undefined} isLoading />);

        expect(screen.getByTestId('ESQLQueryResultsLoading')).toBeInTheDocument();
      });
    });

    it('prefers the failed message over the empty one', () => {
      renderAccordion({ isAccordionOpen: true, dataGridAttrs: emptyAttrs, hasError: true });

      expect(screen.getByTestId('ESQLQueryResultsFailed')).toBeInTheDocument();
      expect(screen.queryByTestId('ESQLQueryResultsNoRows')).not.toBeInTheDocument();
    });
  });

  it('reports toggles through the callbacks', async () => {
    const setIsAccordionOpen = jest.fn();
    const onAccordionToggleCb = jest.fn();
    renderAccordion({ isLoading: true, setIsAccordionOpen, onAccordionToggleCb });

    await userEvent.click(screen.getByRole('button', { name: /ES\|QL Query Results/ }));

    expect(setIsAccordionOpen).toHaveBeenCalledWith(true);
    expect(onAccordionToggleCb).toHaveBeenCalledWith(true);
  });

  describe('when the query failed', () => {
    it('replaces the count with an icon-only failed badge', () => {
      renderAccordion({ dataGridAttrs, hasError: true });

      const badge = screen.getByTestId('ESQLQueryResultsBadge');
      const errorBadge = within(badge).getByTestId('ESQLQueryResultsError');
      expect(errorBadge).toHaveAttribute('aria-label', "Couldn't load the query results");
      expect(errorBadge).not.toHaveTextContent('Failed');
      expect(within(badge).queryByText('3')).not.toBeInTheDocument();
    });

    it('explains the failure in a tooltip on the badge', async () => {
      renderAccordion({ hasError: true });

      await userEvent.hover(screen.getByTestId('ESQLQueryResultsError'));

      expect(await screen.findByText("Couldn't load the query results")).toBeInTheDocument();
    });

    it('shows the message instead of the stale results', () => {
      renderAccordion({ isAccordionOpen: true, dataGridAttrs, hasError: true });

      expect(screen.getByTestId('ESQLQueryResultsFailed')).toHaveTextContent(
        "Couldn't load the query results"
      );
      expect(screen.queryByTestId('mockESQLDataGrid')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ESQLQueryResultsEmpty')).not.toBeInTheDocument();
    });

    it('prefers the loading state while a new query runs', () => {
      renderAccordion({ isAccordionOpen: true, isLoading: true, hasError: true });

      expect(screen.queryByTestId('ESQLQueryResultsFailed')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ESQLQueryResultsError')).not.toBeInTheDocument();
      expect(screen.getByTestId('ESQLQueryResultsLoading')).toBeInTheDocument();
    });
  });
});
