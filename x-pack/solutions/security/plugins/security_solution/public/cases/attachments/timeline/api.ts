/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KibanaServices } from '../../../common/lib/kibana';
import type { GetTimelinesResponse, SortTimeline } from '../../../../common/api/timeline';
import { INTERNAL_TIMELINES_BY_IDS_URL } from '../../../../common/constants';

export interface FetchTimelinesByIdsBody {
  ids: string[];
  pageSize?: number;
  pageIndex?: number;
  search?: string;
  sortField?: SortTimeline['sortField'];
  sortOrder?: SortTimeline['sortOrder'];
}

/**
 * Fetches timelines by saved object id. Ids that no longer exist are left out of the response.
 */
export const fetchTimelinesByIds = (
  body: FetchTimelinesByIdsBody,
  signal?: AbortSignal
): Promise<GetTimelinesResponse> =>
  KibanaServices.get().http.post<GetTimelinesResponse>(INTERNAL_TIMELINES_BY_IDS_URL, {
    body: JSON.stringify(body),
    version: '1',
    signal,
  });
