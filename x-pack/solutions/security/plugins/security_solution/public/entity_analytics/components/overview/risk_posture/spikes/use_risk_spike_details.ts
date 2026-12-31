/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../../common/lib/kibana';
import { useResolvedLatestEntitiesIndexName } from '../../../../../common/hooks/use_resolved_latest_entities_index_name';
import { useSpaceId } from '../../../../../common/hooks/use_space_id';
import { QUERY_CACHE_OPTIONS } from '../../../home/queries/query_cache';
import { runWithQueryTimeout } from '../../../home/queries/query_timeout';
import { runEsqlQuery } from '../../../home/queries/run_esql_query';
import { buildRiskSpikeDetailsQuery, readRiskSpikeDetails } from '../queries/risk_spike_movers_query';
import type { RiskSpikeDetails } from '../queries/risk_spike_movers_query';
import type { RiskSpike } from './detect_risk_spikes';

export type RiskSpikeDetailsState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; details: RiskSpikeDetails };

/**
 * The entities behind a spike: how many moved into High or Critical, and the first of them by name. It is
 * read only once `isEnabled`, which the popover sets when it opens, so a chart with spikes costs
 * nothing until one is looked at.
 */
export const useRiskSpikeDetails = (
  { startTime, endTime }: Pick<RiskSpike, 'startTime' | 'endTime'>,
  endsOnNewestPoint: boolean,
  isEnabled: boolean
): RiskSpikeDetailsState => {
  const spaceId = useSpaceId();
  const { data } = useKibana().services;
  const indexQuery = useResolvedLatestEntitiesIndexName(spaceId);
  const indexName = indexQuery.data?.indexName ?? undefined;

  const query = useQuery<RiskSpikeDetails, Error>(
    ['riskSpikeDetails', spaceId, indexName, startTime, endTime, endsOnNewestPoint],
    ({ signal }) =>
      runWithQueryTimeout(signal, async (querySignal) => {
        if (!spaceId || !indexName) throw new Error('The space and the entities index are needed');
        const response = await runEsqlQuery(
          data.search,
          buildRiskSpikeDetailsQuery(spaceId, indexName, startTime, endTime, endsOnNewestPoint),
          'risk_spike_details',
          querySignal
        );
        return readRiskSpikeDetails(response);
      }),
    {
      enabled: isEnabled && Boolean(spaceId) && Boolean(indexName),
      ...QUERY_CACHE_OPTIONS,
      refetchOnWindowFocus: false,
      // The popover is read on hover: a failure shows at once, and opening it again tries again.
      retry: false,
    }
  );

  if (indexQuery.isError || query.isError) {
    return { status: 'failed' };
  }
  return query.data ? { status: 'ready', details: query.data } : { status: 'loading' };
};
