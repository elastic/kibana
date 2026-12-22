/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OverviewFilters } from './overview_filters';

/**
 * What the page filters of the Overview are set to, which decides what the panels that a filter
 * can't narrow say about it: the HTTP request spans carry the URL they request and not the page
 * that sent them, and the web vitals, JS errors and other clicks carry no URL, which the text the
 * URL contains reads.
 */
export interface PageFilterScope {
  /** A page route or URL text is set. */
  hasPageFilter: boolean;
  /** URL text is set. */
  hasUrlText: boolean;
}

export const NO_PAGE_FILTER_SCOPE: PageFilterScope = { hasPageFilter: false, hasUrlText: false };

export const pageFilterScopeOf = (filters: OverviewFilters): PageFilterScope => {
  const hasUrlText = (filters.pageContains ?? []).length > 0;
  return { hasPageFilter: hasUrlText || (filters.pageUrl ?? []).length > 0, hasUrlText };
};
