/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SecurityPageName } from '../../../../app/types';
import { TestProviders } from '../../../../common/mock';
import { useGetWatchlists } from '../../../api/hooks/use_get_watchlists';
import { useWatchlistRiskCounts } from './use_watchlist_risk_counts';
import { WatchlistsSection } from './watchlists_section';

jest.mock('@kbn/security-solution-navigation/links', () => ({
  ...jest.requireActual('@kbn/security-solution-navigation/links'),
  useGetLinkProps:
    () =>
    ({ id, path = '' }: { id: string; path?: string }) => ({ href: `/${id}${path}` }),
}));
const mockNavigateTo = jest.fn();
jest.mock('@kbn/security-solution-navigation', () => ({
  ...jest.requireActual('@kbn/security-solution-navigation'),
  useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'default' }));
jest.mock('../../../api/hooks/use_get_watchlists');
jest.mock('./use_watchlist_risk_counts');

const watchlist = (id: string, name: string) => ({ id, name, managed: false, riskModifier: 1 });

const setup = ({
  watchlists = [watchlist('a', 'Alpha'), watchlist('b', 'Beta')],
  counts = { a: { High: 1, Low: 3 }, b: { Critical: 2, High: 1 } } as
    | Record<string, Record<string, number>>
    | undefined,
  distinctByLevel = undefined as Record<string, number> | undefined,
  listError = false,
  countsError = false,
} = {}) => {
  (useGetWatchlists as jest.Mock).mockReturnValue({
    data: listError ? undefined : watchlists,
    isLoading: false,
    isError: listError,
  });
  // if distinctByLevel is provided, use it, otherwise sum the counts by level assuming each entity is on one watchlist
  const summedByLevel: Record<string, number> = {};
  Object.values(counts ?? {}).forEach((byLevel) =>
    Object.entries(byLevel).forEach(([level, count]) => {
      summedByLevel[level] = (summedByLevel[level] ?? 0) + count;
    })
  );
  (useWatchlistRiskCounts as jest.Mock).mockReturnValue({
    counts: countsError ? undefined : counts,
    distinctByLevel: countsError ? undefined : (distinctByLevel ?? summedByLevel),
    isLoading: false,
    isError: countsError,
  });
  return render(<WatchlistsSection timeRange="7d" />, { wrapper: TestProviders });
};

describe('WatchlistsSection', () => {
  beforeEach(() => jest.clearAllMocks());

  it('lists watchlists with most critical, then high-risk members first, and counts entities once in the header', () => {
    setup({
      watchlists: [
        watchlist('empty', 'Empty'),
        watchlist('big', 'Big'),
        watchlist('critical', 'Critical ones'),
        watchlist('mixed', 'Mixed'),
      ],
      counts: {
        big: { Low: 50, High: 1 },
        critical: { Critical: 1, High: 1 },
        mixed: { Critical: 3, High: 1, Moderate: 2 },
      },
      // One critical and one high-risk entity are on two of these watchlists: the rows count them in each.
      distinctByLevel: { Critical: 3, High: 2, Moderate: 2, Low: 50 },
    });

    const region = screen.getByRole('region', { name: 'Watchlists' });
    const rows = within(region).getAllByRole('listitem');
    // Most severe members first; a watchlist without members is kept, last.
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Mixed (6)'),
      expect.stringContaining('Critical ones (2)'),
      expect.stringContaining('Big (51)'),
      expect.stringContaining('Empty (0)'),
    ]);
    expect(region).toHaveTextContent('5 of 57 members are critical or high risk');
  });

  it('links a watchlist, and a part of its bar, to All entities with the matching filters', () => {
    setup();

    expect(screen.getByRole('link', { name: 'Beta' })).toHaveAttribute(
      'href',
      `/${SecurityPageName.entityAnalyticsHomePage}?eaTimeRange=7d&eaWatchlists=b`
    );
    // Highest risk first: Beta's first part is its critical members.
    const betaRow = screen.getByRole('link', { name: 'Beta' }).closest('li') as HTMLElement;
    fireEvent.click(within(betaRow).getByRole('button', { name: /Critical/ }));
    expect(mockNavigateTo).toHaveBeenCalledWith({
      deepLinkId: SecurityPageName.entityAnalyticsHomePage,
      path: '?eaTimeRange=7d&eaWatchlists=b&eaRiskLevels=Critical',
    });
  });

  it('shows only the first five watchlists and links View all to the settings tab', () => {
    setup({
      watchlists: ['1', '2', '3', '4', '5', '6'].map((id) => watchlist(id, `List ${id}`)),
      counts: {},
    });

    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      expect.stringContaining(SecurityPageName.entityAnalyticsManagement)
    );
  });

  it('shows the member count next to the name and no bar for a watchlist without members', () => {
    setup({ counts: { a: { Low: 1 } } });

    expect(screen.getByRole('link', { name: 'Alpha' }).closest('li')).toHaveTextContent(
      'Alpha (1)'
    );
    const empty = screen.getByRole('link', { name: 'Beta' }).closest('li');
    expect(empty).toHaveTextContent('Beta (0)');
    expect(within(empty as HTMLElement).queryByRole('button')).toBeNull();
  });

  it('shows placeholder rows while the watchlists load, not an empty section', () => {
    setup();
    (useGetWatchlists as jest.Mock).mockReturnValue({ data: undefined, isLoading: true });

    const { container } = render(<WatchlistsSection timeRange="7d" />, { wrapper: TestProviders });

    expect(within(container).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(within(container).queryByRole('link', { name: 'Alpha' })).not.toBeInTheDocument();
  });

  it('says the watchlists have no members instead of 0 of 0', () => {
    setup({ counts: {} });

    const region = screen.getByRole('region', { name: 'Watchlists' });
    expect(region).toHaveTextContent('No members on any watchlist yet');
    expect(region).not.toHaveTextContent('0 of 0');
  });

  it('does not show counts when they could not be loaded', () => {
    setup({ countsError: true });

    const rows = within(screen.getByRole('region', { name: 'Watchlists' })).getAllByRole(
      'listitem'
    );
    expect(rows).toHaveLength(2);
    rows.forEach((row) => {
      expect(row).toHaveTextContent('Members could not be counted');
      // No count and no bar: a count that is not known is not shown as 0.
      expect(row).not.toHaveTextContent(/\(\d+\)/);
      expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    });
  });

  it('says so when the watchlists could not be loaded', () => {
    setup({ listError: true });

    expect(screen.getByText('Watchlists could not be loaded')).toBeInTheDocument();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });
});
