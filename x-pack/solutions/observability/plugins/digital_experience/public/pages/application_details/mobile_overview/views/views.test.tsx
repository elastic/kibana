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
import type { MobileViewsResponse } from '../../../../../common/mobile/views';
import { useQueryParam } from '../../../../hooks/use_query_param';
import { Views } from './views';
import type { MobileViewsState } from './use_mobile_views';

jest.mock('../../../../hooks/use_query_param');
jest.mock('../../../../hooks/use_formatters', () => ({
  useFormatters: () => ({
    formatNumber: (value: number) => value.toLocaleString('en-US'),
    formatPercent: (share: number) => `${(share * 100).toFixed(1)}%`,
  }),
}));

const setScreen = jest.fn();

const VIEWS: MobileViewsResponse = {
  byUsage: [{ screen: 'Checkout', loads: 1200, users: 340 }],
  byErrors: [
    { screen: 'Checkout', errors: 30, errorRate: 0.025 },
    { screen: 'Orphan', errors: 2 },
  ],
  slowest: [{ screen: 'Cart', loads: 80, averageLoadTimeMs: 1800 }],
  crashes: [{ screen: 'Checkout', crashes: 4 }],
};

const renderViews = (state: Partial<MobileViewsState>) =>
  render(
    <Views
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

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useQueryParam).mockReturnValue({ value: undefined, setValue: setScreen } as never);
});

describe('Views', () => {
  it('lists the four tables, and shows no error rate for a screen without loads', () => {
    renderViews({ views: VIEWS });

    expect(screen.getByRole('heading', { name: 'Views' })).toBeInTheDocument();
    const usage = screen.getByTestId('digitalExperienceMobileViewsByUsage');
    expect(within(usage).getByText('Checkout')).toBeInTheDocument();
    expect(within(usage).getByText('1,200')).toBeInTheDocument();
    const errors = screen.getByTestId('digitalExperienceMobileViewsByErrors');
    expect(within(errors).getByText('2.5%')).toBeInTheDocument();
    expect(within(errors).getByText('Orphan')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('digitalExperienceMobileViewsSlowest')).getByText(/1\.8/)
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('digitalExperienceMobileViewsCrashes')).getByText('4')
    ).toBeInTheDocument();
  });

  it('filters the Overview to the screen of a clicked row', () => {
    renderViews({ views: VIEWS });

    fireEvent.click(
      within(screen.getByTestId('digitalExperienceMobileViewsSlowest')).getByText('Cart')
    );

    expect(setScreen).toHaveBeenCalledWith('Cart');
  });

  it('explains how screens are reported when the app sends none', () => {
    renderViews({ views: { byUsage: [], byErrors: [], slowest: [], crashes: [] } });

    expect(screen.getByTestId('digitalExperienceMobileViewsEmpty')).toHaveTextContent(
      'app.screen.name'
    );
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
