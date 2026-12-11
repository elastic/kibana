/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';

/** Session summaries that overlap the [start, end] range. */
export const sessionOverlapFilters = ({
  start,
  end,
}: {
  start: string;
  end: string;
}): QueryDslQueryContainer[] => [
  { range: { start_time: { lte: end } } },
  { range: { end_time: { gte: start } } },
];
