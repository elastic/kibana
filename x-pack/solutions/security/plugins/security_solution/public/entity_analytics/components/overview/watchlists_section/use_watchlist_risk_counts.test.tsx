/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { useQueryClient } from '@kbn/react-query';
import { TestProviders } from '../../../../common/mock';
import { useResolvedLatestEntitiesIndexName } from '../../../../common/hooks/use_resolved_latest_entities_index_name';
import {
  WATCHLIST_RISK_COUNTS_QUERY_KEY,
  useWatchlistRiskCounts,
} from './use_watchlist_risk_counts';
import { fetchWatchlistRiskCounts } from './watchlist_risk_counts_query';

jest.mock('../../../../common/hooks/use_resolved_latest_entities_index_name');
jest.mock('../../home/entities_grid/queries/esql', () => ({
  ...jest.requireActual('../../home/entities_grid/queries/esql'),
  createEsqlRunner: jest.fn(),
}));
jest.mock('./watchlist_risk_counts_query');

const mockIndex = (state: Record<string, unknown>) =>
  (useResolvedLatestEntitiesIndexName as jest.Mock).mockReturnValue({
    data: undefined,
    isError: false,
    isInitialLoading: false,
    ...state,
  });

const render = ({ spaceId }: { spaceId: string | undefined } = { spaceId: 'default' }) =>
  renderHook(() => useWatchlistRiskCounts(spaceId), { wrapper: TestProviders });

describe('useWatchlistRiskCounts', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is loading while the entity index is being resolved', () => {
    mockIndex({ isInitialLoading: true });
    const { result } = render();

    expect(result.current.isLoading).toBe(true);
    expect(result.current.isError).toBe(false);
  });

  it('is loading, not failed, while the space is not known yet', () => {
    mockIndex({});
    const { result } = render({ spaceId: undefined });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.isError).toBe(false);
  });

  it('settles as an error, not loading, when no entity index can be read', () => {
    mockIndex({ data: { indexName: null } });
    const { result } = render();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(true);
    expect(fetchWatchlistRiskCounts).not.toHaveBeenCalled();
  });

  it('settles as an error, not loading, when the entity index lookup fails', () => {
    mockIndex({ isError: true });
    const { result } = render();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(true);
  });

  it('returns the counts once the index is resolved', async () => {
    mockIndex({ data: { indexName: '.entities.v2.latest.default-00001' } });
    (fetchWatchlistRiskCounts as jest.Mock).mockResolvedValue({
      byWatchlist: { a: { High: 2 } },
      distinctByLevel: { High: 2 },
    });
    const { result } = render();

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(false);
    expect(result.current.counts).toEqual({ a: { High: 2 } });
    expect(result.current.distinctByLevel).toEqual({ High: 2 });
  });

  it('counts again when its query is invalidated, as after a risk recalculation', async () => {
    mockIndex({ data: { indexName: '.entities.v2.latest.default-00001' } });
    (fetchWatchlistRiskCounts as jest.Mock).mockResolvedValue({
      byWatchlist: {},
      distinctByLevel: {},
    });
    const { result } = renderHook(
      () => ({ counts: useWatchlistRiskCounts('default'), queryClient: useQueryClient() }),
      { wrapper: TestProviders }
    );
    await waitFor(() => expect(result.current.counts.isLoading).toBe(false));
    expect(fetchWatchlistRiskCounts).toHaveBeenCalledTimes(1);

    await result.current.queryClient.invalidateQueries({
      queryKey: [WATCHLIST_RISK_COUNTS_QUERY_KEY],
    });

    await waitFor(() => expect(fetchWatchlistRiskCounts).toHaveBeenCalledTimes(2));
  });
});
