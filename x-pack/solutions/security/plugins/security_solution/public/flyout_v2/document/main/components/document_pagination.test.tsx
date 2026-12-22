/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { DocumentPagination } from './document_pagination';
import { FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID } from './test_ids';
import { createPaginationStore } from '../../pagination/store';
import { PaginationStoreProvider } from '../../pagination/context';
import { useFlyoutMenuLeadingControls } from '../../../shared/hooks/use_flyout_menu_leading_controls';

jest.mock('../../../shared/hooks/use_flyout_menu_leading_controls', () => ({
  useFlyoutMenuLeadingControls: jest.fn(),
}));

const renderPager = () => {
  const store = createPaginationStore();
  const openDocumentFlyoutImpl = jest.fn();
  act(() =>
    store.setState({ flyoutDocumentIndex: 2, totalDocumentCount: 32, openDocumentFlyoutImpl })
  );
  const utils = render(
    <EuiProvider>
      <PaginationStoreProvider value={store}>
        <DocumentPagination />
      </PaginationStoreProvider>
    </EuiProvider>
  );
  return { ...utils, openDocumentFlyoutImpl };
};

describe('<DocumentPagination />', () => {
  beforeEach(() => {
    jest
      .mocked(useFlyoutMenuLeadingControls)
      .mockReturnValue({ hasBackButton: false, hasHistoryMenu: false });
  });

  it('renders the position and steps between documents', () => {
    const { getByTestId, openDocumentFlyoutImpl } = renderPager();

    expect(getByTestId(FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID)).toHaveTextContent('3 of 32');

    act(() => getByTestId('pagination-button-next').click());
    expect(openDocumentFlyoutImpl).toHaveBeenCalledWith(3);

    act(() => getByTestId('pagination-button-previous').click());
    expect(openDocumentFlyoutImpl).toHaveBeenCalledWith(1);
  });

  it('renders nothing when there is only one document', () => {
    const store = createPaginationStore();
    act(() => store.setState({ flyoutDocumentIndex: 0, totalDocumentCount: 1 }));

    const { queryByTestId } = render(
      <EuiProvider>
        <PaginationStoreProvider value={store}>
          <DocumentPagination />
        </PaginationStoreProvider>
      </EuiProvider>
    );

    expect(queryByTestId(FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID)).not.toBeInTheDocument();
  });

  it('sits further from the start when the flyout has a Back button', () => {
    const start = (el: HTMLElement) => getComputedStyle(el).insetInlineStart;

    const withoutBack = renderPager();
    const startWithoutBack = start(withoutBack.getByTestId(FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID));
    withoutBack.unmount();

    jest
      .mocked(useFlyoutMenuLeadingControls)
      .mockReturnValue({ hasBackButton: true, hasHistoryMenu: false });
    const withBack = renderPager();
    const startWithBack = start(withBack.getByTestId(FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID));
    withBack.unmount();

    jest
      .mocked(useFlyoutMenuLeadingControls)
      .mockReturnValue({ hasBackButton: true, hasHistoryMenu: true });
    const withHistory = renderPager();
    const startWithHistory = start(withHistory.getByTestId(FLYOUT_V2_DOCUMENT_PAGINATION_TEST_ID));

    expect(startWithBack).not.toEqual(startWithoutBack);
    expect(startWithHistory).not.toEqual(startWithBack);
  });
});
