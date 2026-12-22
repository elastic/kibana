/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { lastValueFrom } from 'rxjs';
import type { AggregationsStringTermsAggregate } from '@elastic/elasticsearch/lib/api/types';
import { getEntityAnalyticsEntityTypes } from '../../../../../common/entity_analytics/utils';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { ENTITY_LATEST, getEntitiesAlias } from '../../home/constants';
import { ENTITY_TYPE_FIELD } from '../../home/entities_grid/common';

const MAX_SOURCES = 200;

export const useOverviewFooterDataSources = () => {
  const { data: dataServices } = useKibana().services;
  const spaceId = useSpaceId();

  return useQuery({
    queryKey: ['overview-footer-data-sources', spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<string[]> => {
      const { rawResponse } = await lastValueFrom(
        dataServices.search.search(
          { params: 
            {
              index: [getEntitiesAlias(ENTITY_LATEST, spaceId as string)],
              size: 0,
              query: { terms: { [ENTITY_TYPE_FIELD]: getEntityAnalyticsEntityTypes() } },
              aggs: { sources: { terms: { field: 'entity.source', size: MAX_SOURCES } } },
            }
          },
          { abortSignal: signal }
        )
      );
      const { buckets } = (rawResponse.aggregations?.sources ??
        {}) as Partial<AggregationsStringTermsAggregate>;
      return Array.isArray(buckets) ? buckets.map(({ key }) => String(key)) : [];
    },
  });
};
