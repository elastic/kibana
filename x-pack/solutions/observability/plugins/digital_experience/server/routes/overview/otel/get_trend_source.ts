/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isResponseError } from '@kbn/es-errors';
import type { ApplicationTrendSourceResponse } from '../../../../common/types/overview';
import { otelSearchDefaults } from '../../../lib/otel/queries';
import {
  retainedSummaries,
  summariesCoverPeriod,
} from '../../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import type { ApplicationSearch } from '../../application_tab_route';
import { summariesFiltersQuery } from './summary_filters';

/** The checkpoint is cluster-wide; Lens also needs a readable session starting in this scope. */
export const getTrendSource = async (
  { esClient, indices, start, end, ...scope }: ApplicationSearch,
  summaries: SummariesReach | null
): Promise<ApplicationTrendSourceResponse> => {
  if (!summariesCoverPeriod(start, end, retainedSummaries(summaries))) {
    return { summariesQuery: null };
  }
  const summariesQuery = summariesFiltersQuery(scope);
  try {
    const response = await esClient.search('get_digital_experience_trend_source', {
      ...otelSearchDefaults(indices.browserSessions),
      size: 1,
      terminate_after: 1,
      _source: false,
      query: {
        bool: {
          filter: [summariesQuery, { range: { start_time: { gte: start, lte: end } } }],
        },
      },
    });
    if (response.timed_out || response._shards?.failed) {
      throw new Error('Incomplete session summary lookup for the Overview trends');
    }
    return { summariesQuery: response.hits.hits.length > 0 ? summariesQuery : null };
  } catch (error) {
    if (isResponseError(error) && error.statusCode === 403) {
      return { summariesQuery: null };
    }
    throw error;
  }
};
