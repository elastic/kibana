/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverOpen } from '@elastic/eui/lib/test/rtl';
import { renderWithTestingProviders } from '../../common/mock';
import type { ObservablesPaginationProps } from './observables_pagination';
import { ObservablesPagination } from './observables_pagination';

describe('ObservablesPagination', () => {
  const setupPagination = (overrides: Partial<ObservablesPaginationProps> = {}) => {
    const props: ObservablesPaginationProps = {
      pageIndex: 1,
      pageSize: 25,
      total: 120,
      pageItemCount: 25,
      hasPreviousPage: true,
      hasNextPage: true,
      isPreviousData: false,
      goToPreviousPage: jest.fn(),
      goToNextPage: jest.fn(),
      setPageSize: jest.fn(),
      ...overrides,
    };
    renderWithTestingProviders(<ObservablesPagination {...props} />);
    return props;
  };

  it('shows the range of the page and the total', () => {
    setupPagination();

    expect(screen.getByTestId('cases-observables-table-page-range')).toHaveTextContent(
      '26–50 of 120'
    );
    expect(screen.getByRole('navigation', { name: 'Observables pages' })).toBeInTheDocument();
  });

  it('ends the range at the last observable of a short last page', () => {
    setupPagination({ pageIndex: 4, pageItemCount: 20, hasNextPage: false });

    expect(screen.getByTestId('cases-observables-table-page-range')).toHaveTextContent(
      '101–120 of 120'
    );
  });

  it('leaves out the range while the rows on screen belong to the page before', () => {
    setupPagination({ isPreviousData: true });

    expect(screen.getByTestId('cases-observables-table-page-range')).toBeEmptyDOMElement();
  });

  it('moves to the previous and next pages', async () => {
    const props = setupPagination();

    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));

    expect(props.goToPreviousPage).toHaveBeenCalled();
    expect(props.goToNextPage).toHaveBeenCalled();
  });

  it('disables the buttons with no page to move to', () => {
    setupPagination({ pageIndex: 0, hasPreviousPage: false, hasNextPage: false });

    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('changes the number of rows per page', async () => {
    const props = setupPagination();

    await userEvent.click(screen.getByTestId('cases-observables-table-page-size'));
    await waitForEuiPopoverOpen();
    await userEvent.click(screen.getByTestId('cases-observables-table-page-size-10'));

    expect(props.setPageSize).toHaveBeenCalledWith(10);
    expect(screen.getByTestId('cases-observables-table-page-size')).toHaveTextContent(
      'Rows per page: 25'
    );
  });
});
