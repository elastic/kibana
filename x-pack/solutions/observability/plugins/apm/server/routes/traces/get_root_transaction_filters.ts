/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { kqlQuery, rangeQuery, termQuery } from '@kbn/observability-plugin/server';
import { SERVICE_NAME, TRANSACTION_TYPE } from '../../../common/es_fields/apm';
import { environmentQuery } from '../../../common/utils/environment_query';
import {
  getBackwardCompatibleDocumentTypeFilter,
  isRootTransaction,
} from '../../lib/helpers/transactions';

interface TransactionFilterParams {
  environment: string;
  kuery: string;
  start: number;
  end: number;
  searchAggregatedTransactions: boolean;
}

const getTransactionFilters = ({
  environment,
  kuery,
  start,
  end,
  searchAggregatedTransactions,
}: TransactionFilterParams): QueryDslQueryContainer[] => [
  ...getBackwardCompatibleDocumentTypeFilter(searchAggregatedTransactions),
  ...rangeQuery(start, end),
  ...environmentQuery(environment),
  ...kqlQuery(kuery),
];

/**
 * The traces of the Traces page, as their root transactions: what the trace groups table
 * lists and what the latency map counts, so that the two always read the same documents.
 */
export const getRootTransactionFilters = (
  params: TransactionFilterParams
): QueryDslQueryContainer[] => [
  ...getTransactionFilters(params),
  isRootTransaction(params.searchAggregatedTransactions),
];

/**
 * The transactions of one service, root or not, of a transaction type when given: what the
 * service's key metrics count.
 */
export const getServiceTransactionFilters = ({
  serviceName,
  transactionType,
  ...params
}: TransactionFilterParams & {
  serviceName: string;
  transactionType?: string;
}): QueryDslQueryContainer[] => [
  ...getTransactionFilters(params),
  ...termQuery(SERVICE_NAME, serviceName),
  ...termQuery(TRANSACTION_TYPE, transactionType),
];
