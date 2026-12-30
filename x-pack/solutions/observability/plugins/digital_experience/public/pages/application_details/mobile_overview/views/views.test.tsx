/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { MobileFilters } from '../../../../../common/mobile/mobile_filters';
import type { MobileViewsResponse } from '../../../../../common/types/mobile';
import { useMobileFilters } from '../../../../hooks/use_mobile_filters';
import { Views } from './views';
import type { MobileViewsState } from './use_mobile_views';

jest.mock('../../../../hooks/use_mobile_filters');
jest.mock('../../../../hooks/use_formatters', () => ({
  useFormatters: () => ({
    formatNumber: (value: number) => value.toLocaleString('en-US'),
    formatPrecisePercent: (share: number) => `${(share * 100).toFixed(2)}%`,
  }),
}));

const setFilter = jest.fn();

const VIEWS: MobileViewsResponse = {
  byUsage: [
    { screen: 'Checkout', loads: 1200, users: 340 },
    { screen: 'Cart', loads: 900, users: 410 },
  ],
  byErrors: [
    { screen: 'Checkout', errors: 30, loads: 1200, errorRate: 0.025 },
    { screen: 'Orphan', errors: 2, loads: 0, errorRate: null },
  ],
  slowest: [{ screen: 'Cart', loads: 80, averageLoadTimeMs: 1800 }],
  crashes: [{ screen: 'Checkout', crashes: 4 }],
  isPartial: false,
  failedTables: [],
};

const mockFilters = (filters: MobileFilters) =>
  jest.mocked(useMobileFilters).mockReturnValue({ filters, setFilter } as never);

const renderViews = (state: Partial<MobileViewsState>, isQueryIgnored = false) =>
  render(
    <Views
      isQueryIgnored={isQueryIgnored}
      viewsState={{
        views: undefined,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...state,
      }}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );

const screensOf = (table: HTMLElement): string[] =>
  within(table)
    .getAllByTestId('digitalExperienceMobileViewRow')
    .map((link) => link.textContent ?? '');

beforeEach(() => {
  jest.clearAllMocks();
  mockFilters({});
});

describe('Views', () => {
  it('lists the four tables, and shows no error rate for a screen without loads', () => {
    renderViews({ views: VIEWS });

    expect(screen.getByRole('heading', { name: 'Views' })).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileViewsPartialAccess')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileViewsQueryIgnored')).toBeNull();
    const usage = screen.getByTestId('digitalExperienceMobileViewsByUsage');
    expect(within(usage).getByText('1,200')).toBeInTheDocument();
    const errors = screen.getByTestId('digitalExperienceMobileViewsByErrors');
    expect(within(errors).getByText('2.50%')).toBeInTheDocument();
    expect(within(errors).getByText('Orphan')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('digitalExperienceMobileViewsSlowest')).getByText(/1\.8/)
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('digitalExperienceMobileViewsCrashes')).getByText('4')
    ).toBeInTheDocument();
  });

  it('ranks each table by its metric, and flips the order on a header click', () => {
    renderViews({ views: VIEWS });
    const usage = screen.getByTestId('digitalExperienceMobileViewsByUsage');

    expect(screensOf(usage)).toEqual(['Checkout', 'Cart']);
    fireEvent.click(within(usage).getByRole('button', { name: /Loads/ }));
    expect(screensOf(usage)).toEqual(['Cart', 'Checkout']);
  });

  it('adds the screen of a clicked row to the screen filter', () => {
    mockFilters({ screen: [{ value: 'Checkout', exclude: false }] });
    renderViews({ views: VIEWS });

    fireEvent.click(
      within(screen.getByTestId('digitalExperienceMobileViewsSlowest')).getByText('Cart')
    );

    expect(setFilter).toHaveBeenCalledWith('screen', [
      { value: 'Checkout', exclude: false },
      { value: 'Cart', exclude: false },
    ]);
  });

  it('removes a screen already in the filter when its row is clicked', () => {
    mockFilters({ screen: [{ value: 'Cart', exclude: false }] });
    renderViews({ views: VIEWS });

    const link = within(screen.getByTestId('digitalExperienceMobileViewsSlowest')).getByText(
      'Cart'
    );
    expect(link).toHaveAccessibleName('Stop filtering by Cart');
    fireEvent.click(link);

    expect(setFilter).toHaveBeenCalledWith('screen', []);
  });

  it('warns that the tables may miss data when only some of the indices are readable', () => {
    renderViews({ views: { ...VIEWS, isPartial: true } });

    expect(screen.getByTestId('digitalExperienceMobileViewsPartialAccess')).toBeInTheDocument();
  });

  it("says the Overview's search query doesn't apply to the tables while there is one", () => {
    renderViews({ views: VIEWS }, true);

    expect(screen.getByTestId('digitalExperienceMobileViewsQueryIgnored')).toBeInTheDocument();
  });

  it('warns about partial access above the empty state, which may come from it', () => {
    renderViews({
      views: {
        byUsage: [],
        byErrors: [],
        slowest: [],
        crashes: [],
        isPartial: true,
        failedTables: [],
      },
    });

    expect(screen.getByTestId('digitalExperienceMobileViewsPartialAccess')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileViewsEmpty')).toBeInTheDocument();
  });

  it('explains how screens are reported when the app sends none', () => {
    renderViews({
      views: {
        byUsage: [],
        byErrors: [],
        slowest: [],
        crashes: [],
        isPartial: false,
        failedTables: [],
      },
    });

    expect(screen.getByTestId('digitalExperienceMobileViewsEmpty')).toHaveTextContent(
      'app.screen.name'
    );
  });

  it('ends a long screen name in an ellipsis, with the full name on hover', () => {
    const name = 'com.example.app.feature.checkout.payment.PaymentMethodSelectionActivity';
    renderViews({ views: { ...VIEWS, byUsage: [{ screen: name, loads: 30, users: 4 }] } });

    const [link] = screen.getAllByTitle(name);
    expect(link).toHaveClass('eui-textTruncate');
  });

  it('shows the tables that loaded, with an error in the one that failed', () => {
    renderViews({ views: { ...VIEWS, byErrors: [], failedTables: ['byErrors'] } });

    expect(screen.getByTestId('digitalExperienceMobileViewsByErrors')).toHaveTextContent(
      'This table could not be loaded'
    );
    expect(screen.getByTestId('digitalExperienceMobileViewsByUsage')).toHaveTextContent('Checkout');
    expect(screen.queryByTestId('digitalExperienceMobileViewsEmpty')).toBeNull();
  });

  it('shows its loading state, and its error with a retry', () => {
    const { unmount } = renderViews({ isLoading: true });
    expect(screen.getByTestId('digitalExperienceMobileViewsLoading')).toBeInTheDocument();
    unmount();

    const refresh = jest.fn();
    renderViews({ error: new Error('boom'), refresh });
    fireEvent.click(screen.getByTestId('digitalExperienceMobileViewsRetry'));
    expect(refresh).toHaveBeenCalled();
  });
});
