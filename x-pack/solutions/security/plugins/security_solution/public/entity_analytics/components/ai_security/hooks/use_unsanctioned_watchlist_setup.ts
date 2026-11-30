/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useEntityAnalyticsRoutes } from '../../../api/api';
import { useGetWatchlists } from '../../../api/hooks/use_get_watchlists';
import { UNSANCTIONED_SOURCES_DESCRIPTION } from '../translations';

const UNSANCTIONED_SOURCES_QUERY_KEY = 'ai-security-unsanctioned-watchlist-sources';

/** The Unsanctioned AI agents watchlist, if installed in the space, and its entity sources. */
const useUnsanctionedWatchlistSources = (watchlistId: string) => {
  const { listWatchlistEntitySources } = useEntityAnalyticsRoutes();
  const { data: watchlists } = useGetWatchlists();
  const watchlist = watchlists?.find(({ id }) => id === watchlistId);
  const { data, isSuccess } = useQuery({
    queryKey: [UNSANCTIONED_SOURCES_QUERY_KEY, watchlistId],
    enabled: watchlist != null,
    queryFn: ({ signal }) => listWatchlistEntitySources({ watchlistId, signal }),
  });
  return { watchlist, sources: data?.sources, isSuccess };
};

/**
 * Whether the Unsanctioned AI agents watchlist exists in the space but says nothing yet: no entity
 * source and no members. A watchlist that isn't installed, or a read that fails, needs no setup.
 */
export const useUnsanctionedWatchlistNeedsSetup = ({
  watchlistId,
  hasMemberRows,
}: {
  watchlistId: string;
  /** An inventory row already carries the watchlist. */
  hasMemberRows: boolean;
}): boolean => {
  const { watchlist, sources, isSuccess } = useUnsanctionedWatchlistSources(watchlistId);
  return (
    watchlist != null &&
    isSuccess &&
    (sources ?? []).length === 0 &&
    !watchlist.entityCount &&
    !watchlist.hasManualEntities &&
    !hasMemberRows
  );
};

/** Names the enabled sources, so the reader sees what the organization counts as unsanctioned. */
export const describeUnsanctionedSources = (
  sources: ReadonlyArray<{ name?: string; enabled?: boolean }> | undefined
): string | undefined => {
  const names = (sources ?? [])
    .filter(({ enabled }) => enabled !== false)
    .map(({ name }) => name?.trim())
    .filter((name): name is string => Boolean(name));
  return names.length > 0 ? UNSANCTIONED_SOURCES_DESCRIPTION(names) : undefined;
};

/** The Unsanctioned tile's description from the watchlist's own sources, once they're read. */
export const useUnsanctionedSourcesDescription = (watchlistId: string): string | undefined => {
  const { sources } = useUnsanctionedWatchlistSources(watchlistId);
  return describeUnsanctionedSources(sources);
};
