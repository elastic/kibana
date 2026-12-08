/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useKibana } from '../../hooks/use_kibana';
import { useStreamsAppFetch } from '../../hooks/use_streams_app_fetch';
import { useUnitId } from '../../hooks/use_unit_id';
import { createUnitStatsClient } from '../../services/unit_stats_client/unit_stats_client';

/**
 * The stats of one source, with its series, over the time picker range. The Map's stats manager
 * holds one window, so it cannot serve this. A failed request is the state's `error`, with no toast.
 */
export const useSourceRequests = (sourceId: string) => {
  const {
    dependencies: {
      start: {
        streams: { streamsRepositoryClient },
      },
    },
  } = useKibana();
  const unitId = useUnitId();
  const client = useMemo(
    () => createUnitStatsClient({ streamsRepositoryClient, unitId }),
    [streamsRepositoryClient, unitId]
  );

  return useStreamsAppFetch(
    async ({ signal, timeState }) => {
      const { sources } = await client.fetchStats(
        {
          components: [{ kind: 'source', id: sourceId, include: { requests_series: true } }],
          window: {
            kind: 'range',
            start: new Date(timeState.start).toISOString(),
            end: new Date(timeState.end).toISOString(),
          },
        },
        { signal }
      );
      // An id is user-defined, so `constructor` must not be read from `Object.prototype`.
      return Object.hasOwn(sources, sourceId) ? sources[sourceId] : undefined;
    },
    [client, sourceId],
    { withTimeRange: true, withRefresh: true, disableToastOnError: true }
  );
};
