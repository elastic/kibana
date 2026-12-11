/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { kqlQuery, rangeQuery } from '@kbn/observability-plugin/server';
import { environmentQuery } from '../../../common/utils/environment_query';
import {
  getBackwardCompatibleDocumentTypeFilter,
  isRootTransaction,
} from '../../lib/helpers/transactions';

/**
 * The traces of the Traces page, as their root transactions: what the trace groups table
 * lists and what the latency map counts, so that the two always read the same documents.
 */
export const getRootTransactionFilters = ({
  environment,
  kuery,
  start,
  end,
  searchAggregatedTransactions,
}: {
  environment: string;
  kuery: string;
  start: number;
  end: number;
  searchAggregatedTransactions: boolean;
}): QueryDslQueryContainer[] => [
  ...getBackwardCompatibleDocumentTypeFilter(searchAggregatedTransactions),
  ...rangeQuery(start, end),
  ...environmentQuery(environment),
  ...kqlQuery(kuery),
  isRootTransaction(searchAggregatedTransactions),
];
