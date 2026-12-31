/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AggregationsStringTermsAggregate } from '@elastic/elasticsearch/lib/api/types';
import { getEntityAnalyticsEntityTypes } from '../../../../../../common/entity_analytics/utils';
import { ENTITY_LATEST, getEntitiesAlias } from '../../../home/constants';
import {
  addCounts,
  buildRiskLevelAggs,
  getResolvedRowsFilter,
  toBucketMap,
} from '../../../home/queries/entity_filter_counts';
import { POSTURE_LEVELS } from '../risk_posture_types';
import type { LevelCounts } from '../risk_posture_types';

export interface CurrentRiskLevelCounts {
  levels: LevelCounts;
}

type RiskLevelAggregates = Record<
  string,
  { levels?: Partial<AggregationsStringTermsAggregate> } | undefined
>;

/**
 * Builds the request that counts the entities of the entity store per risk level, with a group
 * counted once, through its main entity, at the group's level (the "resolved" rows of All entities).
 */
export const buildCurrentRiskLevelCountsRequest = (spaceId: string) => ({
  index: [getEntitiesAlias(ENTITY_LATEST, spaceId)],
  size: 0,
  query: {
    bool: {
      filter: [
        { terms: { 'entity.EngineMetadata.Type': getEntityAnalyticsEntityTypes() } },
        ...getResolvedRowsFilter('resolved'),
      ],
    },
  },
  aggs: buildRiskLevelAggs('resolved'),
});

export const parseCurrentRiskLevelCounts = (
  aggs: RiskLevelAggregates | undefined
): CurrentRiskLevelCounts => {
  const byLevel = addCounts(
    toBucketMap(aggs?.risk_levels?.levels),
    toBucketMap(aggs?.group_risk_levels?.levels)
  );
  return {
    levels: Object.fromEntries(
      POSTURE_LEVELS.map((level) => [level, byLevel[level] ?? 0])
    ) as LevelCounts,
  };
};
