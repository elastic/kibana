/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { EntryPage } from '../../../../../common/types/overview';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { EntryPagesPanel } from './entry_pages_panel';

jest.mock('../../../../hooks/use_kibana_services');

const ENTRY_PAGES: EntryPage[] = [
  { page: '/', sessions: 1200, bounceRate: 0.4 },
  { page: '/products/{slug}', sessions: 30, bounceRate: 0 },
];

const Providers = ({ children }: { children: React.ReactNode }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const sessionsHref = jest.fn((query: { entryPage?: string }) => `/sessions?e=${query.entryPage}`);

const renderPanel = (
  entryPages = ENTRY_PAGES,
  isLoading = false,
  hasUnappliedFilters = false,
  isDrilldownBroader = false
) =>
  render(
    <EntryPagesPanel
      entryPages={entryPages}
      isLoading={isLoading}
      sessionsHref={sessionsHref}
      hasUnappliedFilters={hasUnappliedFilters}
      isDrilldownBroader={isDrilldownBroader}
    />,
    { wrapper: Providers }
  );

beforeEach(() => {
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('EntryPagesPanel', () => {
  it('shows a row per page with its sessions and bounce rate', () => {
    renderPanel();

    expect(screen.getByRole('heading', { level: 2, name: 'Entry pages' })).toBeInTheDocument();
    expect(screen.getByTitle('/')).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByTitle('/products/{slug}')).toBeInTheDocument();
    expect(screen.getByText('0%')).toBeInTheDocument();
  });

  it('opens the Sessions tab on the sessions that started on the page', () => {
    renderPanel();

    const [first] = screen.getAllByTestId('digitalExperienceOverviewEntryPageSessionsLink');
    expect(first).toHaveAttribute('href', '/sessions?e=/');
    expect(sessionsHref).toHaveBeenCalledWith({ entryPage: '/' });
  });

  it('says what it ignores only while a page filter or the query is set', () => {
    const { unmount } = renderPanel();
    expect(screen.queryByText(/leave this table whole/)).not.toBeInTheDocument();
    unmount();

    renderPanel(ENTRY_PAGES, false, true);
    expect(screen.getByText(/leave this table whole/)).toBeInTheDocument();
  });

  it('says that a page opens more sessions than it lists, only when a filter was left out of the link', () => {
    const { unmount } = renderPanel();
    expect(
      screen.queryByText(/has no filter for the device or the app version/)
    ).not.toBeInTheDocument();
    unmount();

    renderPanel(ENTRY_PAGES, false, false, true);
    expect(screen.getByText(/has no filter for the device or the app version/)).toBeInTheDocument();
  });

  it('links an empty table to the Sessions tab, where sessions are set up', () => {
    renderPanel([]);

    expect(screen.getByTestId('digitalExperienceOverviewEntryPagesSetUpLink')).toHaveAttribute(
      'href',
      '/sessions?e=undefined'
    );
  });

  it('shows an empty message without sessions, and a spinner while loading', () => {
    const { rerender } = renderPanel([]);
    expect(screen.getByTestId('digitalExperienceOverviewEntryPagesEmpty')).toBeInTheDocument();

    rerender(
      <EntryPagesPanel
        entryPages={[]}
        isLoading
        sessionsHref={sessionsHref}
        hasUnappliedFilters={false}
        isDrilldownBroader={false}
      />
    );
    expect(screen.getByTestId('digitalExperienceOverviewEntryPagesLoading')).toBeInTheDocument();
  });

  it('pages through many entry pages ten at a time', () => {
    renderPanel(
      Array.from({ length: 12 }, (_, index) => ({
        page: `/products/${index}`,
        sessions: 100 - index,
        bounceRate: 0.5,
      }))
    );

    expect(screen.getByText('/products/9')).toBeInTheDocument();
    expect(screen.queryByText('/products/10')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pagination-button-next'));

    expect(screen.getByText('/products/10')).toBeInTheDocument();
    expect(screen.queryByText('/products/0')).not.toBeInTheDocument();
  });

  it('has no pagination while the entry pages fit on one page', () => {
    renderPanel();

    expect(screen.queryByTestId('pagination-button-next')).not.toBeInTheDocument();
  });
});
