/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { lastValueFrom } from 'rxjs';
import type {
  AggregationsFilterAggregate,
} from '@elastic/elasticsearch/lib/api/types';
import { getEntityAnalyticsEntityTypes } from '../../../../../common/entity_analytics/utils';
import { useKibana } from '../../../../common/lib/kibana';
import { useOnResolutionGroupUpdatedToolEvent } from '../../../hooks/use_on_resolution_group_updated_tool_event';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { ENTITY_LATEST, getEntitiesAlias } from '../../home/constants';
import {
  ENTITY_TYPE_FIELD,
  RESOLVED_TO_FIELD,
  RESOLUTION_RISK_SCORE_FIELD,
  RISK_SCORE_NORM_FIELD,
} from '../../home/entities_grid/common';

export const useOverviewFooterEntityCounts = () => {
  const { data: dataServices } = useKibana().services;
  const spaceId = useSpaceId();

  const query = useQuery({
    queryKey: ['overview-footer-entity-counts', spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }) => {
      const { rawResponse } = await lastValueFrom(
        dataServices.search.search(
          { params:
            {
              index: [getEntitiesAlias(ENTITY_LATEST, spaceId as string)],
              size: 0,
              track_total_hits: true,
              query: { terms: { [ENTITY_TYPE_FIELD]: getEntityAnalyticsEntityTypes() } },
              aggs: {
                entities: {
                  filter: { bool: { must_not: { exists: { field: RESOLVED_TO_FIELD } } } },
                  aggs: {
                    scored: {
                      filter: {
                        bool: {
                          should: [
                            { exists: { field: RISK_SCORE_NORM_FIELD } },
                            { exists: { field: RESOLUTION_RISK_SCORE_FIELD } },
                          ],
                          minimum_should_match: 1,
                        },
                      },
                    },
                  },
                },
              },
            }
          },
          { abortSignal: signal }
        )
      );
      
      const { hits, aggregations } = rawResponse;
      const entities = aggregations?.entities as AggregationsFilterAggregate | undefined;
      const scored = entities?.scored as AggregationsFilterAggregate | undefined;

      return {
        individualRecords: typeof hits.total === 'number' ? hits.total : hits.total?.value ?? 0,
        resolvedEntities: entities?.doc_count ?? 0,
        scoredEntities: scored?.doc_count ?? 0,
      };
    },
  });

  // Resolving entities in the chat changes both counts without leaving the page.
  const { refetch } = query;
  useOnResolutionGroupUpdatedToolEvent(() => {
    refetch();
  });

  return query;
};
