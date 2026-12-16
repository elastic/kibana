/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import type { MobileFilterOptions } from '../../../common/types/mobile';
import { getMobileFilterOptions } from '../../lib/mobile/filter_options';
import {
  SESSION_FILTER_FIELDS,
  mobileSessionSummaries,
  mobileSummariesScopeQuery,
  type MobileSummaryIndices,
} from '../../lib/mobile/summary_queries';

export interface GetMobileSessionFilterOptionsParams {
  esClient: TracedElasticsearchClient;
  /** The mobile summaries the options read, remote clusters' included. */
  indices: MobileSummaryIndices;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
}

/** The options of the mobile filters from the sessions running in the range, with their sessions. */
export const getMobileSessionFilterOptions = ({
  esClient,
  indices,
  filters: { serviceName, filters, kuery, screen },
  start,
  end,
  environment,
}: GetMobileSessionFilterOptionsParams): Promise<MobileFilterOptions> =>
  getMobileFilterOptions({
    esClient,
    operationName: 'get_mobile_filter_options',
    sourceOf: () => mobileSessionSummaries(indices),
    fields: SESSION_FILTER_FIELDS,
    count: 'COUNT(*)',
    filters,
    scopeOf: (otherFilters) =>
      mobileSummariesScopeQuery({
        serviceName,
        filters: otherFilters,
        kuery,
        screen,
        environment,
        start,
        end,
        overlap: true,
      }),
  });
