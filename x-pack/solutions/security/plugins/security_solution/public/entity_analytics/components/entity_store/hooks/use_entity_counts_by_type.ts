/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { lastValueFrom } from 'rxjs';
import type { AggregationsStringTermsAggregate } from '@elastic/elasticsearch/lib/api/types';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { ENTITY_LATEST, getEntitiesAlias } from '../../home/constants';
import { toBucketMap } from '../../home/use_entity_filter_bar_counts';

// More than the engine types there are, so none is cut off.
const MAX_ENTITY_TYPES = 20;

/**
 * How many entities of each type the store holds. Counts every engine type: the entities page
 * counts only the types it lists, which leaves out `generic`.
 */
export const useEntityCountsByType = () => {
  const spaceId = useSpaceId();
  const { data: dataServices } = useKibana().services;

  const { data, isLoading } = useQuery({
    queryKey: ['entity-store-counts-by-type', spaceId],
    enabled: !!spaceId,
    queryFn: async (): Promise<Record<string, number>> => {
      const { rawResponse } = await lastValueFrom(
        dataServices.search.search({
          params: {
            index: [getEntitiesAlias(ENTITY_LATEST, spaceId as string)],
            ignore_unavailable: true,
            size: 0,
            aggs: {
              entity_types: {
                terms: { field: 'entity.EngineMetadata.Type', size: MAX_ENTITY_TYPES },
              },
            },
          },
        })
      );
      const aggregations = rawResponse.aggregations as
        | { entity_types?: Partial<AggregationsStringTermsAggregate> }
        | undefined;
      return toBucketMap(aggregations?.entity_types);
    },
  });

  return { counts: data ?? {}, isLoading };
};
