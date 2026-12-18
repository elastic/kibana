/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OverviewFilterName } from './overview_filters';

/**
 * A URL as a page, as the page filter reads the URLs of the events (`PAGE_PATH_FIELDS`): without
 * its query string (each `?` up to the next `#` or the end) and without its fragment, unless the
 * fragment is a route (`#/orders/7`). The runtime field of the searches and the ES|QL queries do
 * the same on the documents.
 */
export const pageOfUrl = (url: string): string =>
  url.replace(/\?[^#]*/g, '').replace(/^([^#]*)#(?!\/).*$/, '$1');

// A selection has no source field: `?` in `/products/:id?` belongs to the route, not a query.
const OPTIONAL_ROUTE_PARAMETER = /^\/(?:[^/?#]+\/)*:[\w-]+\?(?:\/|$)/;

export const pageFilterValue = (value: string): string =>
  OPTIONAL_ROUTE_PARAMETER.test(value) ? value : pageOfUrl(value);

/**
 * The values of a filter as it matches them. A page is its route, or its URL as `pageOfUrl` reads
 * it, so a value from a link or a view saved when the page was its whole URL, query string
 * included, still matches the page it names. The other filters match their values as they are.
 */
export const matchedFilterValues = (name: OverviewFilterName, values: string[]): string[] =>
  name === 'pageUrl' ? values.map(pageFilterValue) : values;
