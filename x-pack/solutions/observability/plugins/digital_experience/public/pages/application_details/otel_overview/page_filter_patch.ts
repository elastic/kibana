/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { includeFilterValue } from '../../../../common/filter_values';
import type { OverviewFilters } from '../../../../common/overview_filters';
import type { PageSegmentSelection } from './components/page_segments';

/**
 * The filters that show what the details of a page show: the page alone, as they read its numbers,
 * with no URL text, and the segment, when given, added to its filter.
 */
export const pageFilterPatch = (
  filters: OverviewFilters,
  page: string,
  segment?: PageSegmentSelection
): OverviewFilters => ({
  pageUrl: [{ value: page, exclude: false }],
  pageContains: [],
  ...(segment && {
    [segment.dimension]: includeFilterValue(filters[segment.dimension] ?? [], segment.value),
  }),
});
