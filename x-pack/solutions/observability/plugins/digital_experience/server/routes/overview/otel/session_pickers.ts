/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { withSpan } from '@kbn/apm-utils';
import { isResponseError } from '@kbn/es-errors';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_SIZE,
  type OverviewFilterOptions,
} from '../../../../common/overview_filters';
import { MAX_ENVIRONMENTS } from '../../../lib/constants';
import {
  bucketKeys,
  sumOf,
  type TermsAggregation,
  type ValueCountAggregation,
} from '../../../lib/helpers/aggregations';
import { environmentFilter, sortEnvironments } from '../../../lib/helpers/environment';
import { toFilterOptions } from '../../../lib/otel/overview_filters';
import { otelSearchDefaults } from '../../../lib/otel/queries';
import { withinEdgeShare } from '../../../services/sessions/summaries_cover';
import {
  crossingSessionsFilter,
  ENVIRONMENT_FIELD,
  SUMMARY_FILTER_FIELDS,
  summariesScopeQuery,
  summaryFilterClauses,
  type SummariesScope,
} from './summary_filters';

type PickerName = (typeof SUMMARY_FILTER_FIELDS)[number][0];
interface PickerBucket {
  key: string;
  loads: ValueCountAggregation;
  crossing: { loads: ValueCountAggregation };
}
type PickerAggregations = { environments: TermsAggregation } & Partial<
  Record<PickerName, { values: { buckets: PickerBucket[] } }>
>;

interface PickerScope extends SummariesScope {
  indices: DigitalExperienceIndices;
  /** Scorecards also list environments that stopped reporting before the current period. */
  environmentStart?: number;
}

const pickerAggs = ({ environment, filters, start, end, environmentStart }: PickerScope) =>
  Object.fromEntries(
    SUMMARY_FILTER_FIELDS.map(([name, field]) => [
      name,
      {
        filter: {
          bool: {
            filter: [
              environmentFilter([ENVIRONMENT_FIELD], environment),
              { range: { page_load_count: { gt: 0 } } },
              ...(environmentStart !== undefined && environmentStart < start
                ? [{ range: { end_time: { gte: new Date(start).toISOString() } } }]
                : []),
              ...summaryFilterClauses({ ...filters, [name]: [] }),
            ],
          },
        },
        aggs: {
          values: {
            terms: { field, size: OVERVIEW_FILTER_SIZE, order: { loads: 'desc' } },
            aggs: {
              loads: sumOf('page_load_count'),
              crossing: {
                filter: crossingSessionsFilter(start, end),
                aggs: { loads: sumOf('page_load_count') },
              },
            },
          },
        },
      },
    ])
  );

interface SessionPickers {
  environments: string[];
  filters: OverviewFilterOptions;
}

/** Count recorded page loads like the event pickers, not sessions or sampling estimates. */
export const getSessionPickers = (
  { client }: Pick<TracedElasticsearchClient, 'client'>,
  params: PickerScope,
  includeFilters: boolean,
  signal?: AbortSignal
): Promise<SessionPickers | undefined> =>
  withSpan('get_browser_session_pickers', async () => {
    const { serviceName, start, end, indices } = params;
    try {
      const { aggregations } = await client.search<never, PickerAggregations>(
        {
          ...otelSearchDefaults(indices.browserSessions),
          query: summariesScopeQuery({ serviceName, start: params.environmentStart ?? start, end }),
          aggs: {
            environments: {
              terms: {
                field: ENVIRONMENT_FIELD,
                size: MAX_ENVIRONMENTS,
                missing: ENVIRONMENT_NOT_DEFINED_VALUE,
              },
            },
            ...(includeFilters ? pickerAggs(params) : {}),
          },
        },
        { signal }
      );
      if (!aggregations?.environments.buckets.length) {
        return undefined;
      }
      const filters = toFilterOptions();
      for (const [name] of SUMMARY_FILTER_FIELDS) {
        const buckets = aggregations[name]?.values.buckets ?? [];
        if (
          !withinEdgeShare(
            buckets.map(({ loads, crossing }) => ({
              total: loads.value,
              crossing: crossing.loads.value,
            }))
          )
        ) {
          return undefined;
        }
        filters[name] = buckets
          .filter(({ key }) => key.length <= OVERVIEW_FILTER_MAX_LENGTHS[name])
          .map(({ key, loads }) => ({ key, count: loads.value }));
      }
      return { environments: sortEnvironments(bucketKeys(aggregations.environments)), filters };
    } catch (error) {
      if (isResponseError(error) && error.statusCode === 403) {
        return undefined;
      }
      throw error;
    }
  });
