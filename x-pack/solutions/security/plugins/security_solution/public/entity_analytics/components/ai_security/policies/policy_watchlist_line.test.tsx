/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { SecurityPageName } from '../../../../app/types';
import { useEntityStoreStatus } from '../../entity_store/hooks/use_entity_store';
import { usePolicyWatchlist } from '../hooks/use_policy_watchlist';
import { PolicyWatchlistLine } from './policy_watchlist_line';

jest.mock('../../entity_store/hooks/use_entity_store', () => ({ useEntityStoreStatus: jest.fn() }));
jest.mock('../hooks/use_policy_watchlist');
jest.mock('../../../../common/components/links', () => ({
  useGetSecuritySolutionLinkProps:
    () =>
    ({ deepLinkId, path }: { deepLinkId: string; path: string }) => ({
      href: `/app/${deepLinkId}${path}`,
      onClick: jest.fn(),
    }),
}));

const setWatchlist = (data: { id: string } | undefined) =>
  jest
    .mocked(usePolicyWatchlist)
    .mockReturnValue({ data } as unknown as ReturnType<typeof usePolicyWatchlist>);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useEntityStoreStatus).mockReturnValue({
    data: { status: 'running' },
  } as unknown as ReturnType<typeof useEntityStoreStatus>);
  setWatchlist(undefined);
});

describe('PolicyWatchlistLine', () => {
  it('shows nothing, and reads no watchlist, while Entity Store is off', () => {
    jest.mocked(useEntityStoreStatus).mockReturnValue({
      data: { status: 'not_installed' },
    } as unknown as ReturnType<typeof useEntityStoreStatus>);
    const { container } = render(<PolicyWatchlistLine />);
    expect(container).toBeEmptyDOMElement();
    expect(usePolicyWatchlist).toHaveBeenCalledWith({ enabled: false });
  });

  it('shows nothing while the space has no built-in watchlist, and has no button to make one', () => {
    const { container } = render(<PolicyWatchlistLine />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('links the built-in watchlist to Entity analytics filtered to it, with no count', () => {
    setWatchlist({ id: 'wl-1' });
    render(<PolicyWatchlistLine />);
    expect(screen.getByTestId('aiSecurityPolicyWatchlist')).toHaveTextContent(
      'Users with a finding that matches now are on the AI policy findings watchlist. View in Entity analytics'
    );
    expect(screen.getByTestId('aiSecurityPolicyWatchlistView')).toHaveAttribute(
      'href',
      `/app/${SecurityPageName.entityAnalyticsHomePage}?eaWatchlists=wl-1`
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
