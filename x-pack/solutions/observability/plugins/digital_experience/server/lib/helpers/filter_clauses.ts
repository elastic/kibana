/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { partitionFilterValues, type FilterValue } from '../../../common/filter_values';

/**
 * The clauses of one filter: the documents that match any included value, and none of the excluded
 * ones. A document without the field matches no excluded value, so an exclusion keeps it.
 */
export const includeExcludeClauses = (
  values: readonly FilterValue[],
  matchAny: (values: string[]) => QueryDslQueryContainer
): QueryDslQueryContainer[] => {
  const { include, exclude } = partitionFilterValues(values);
  return [
    ...(include.length > 0 ? [matchAny(include)] : []),
    ...(exclude.length > 0 ? [{ bool: { must_not: [matchAny(exclude)] } }] : []),
  ];
};

/** The clauses of one filter on a keyword `field`, as `includeExcludeClauses`. */
export const termsFilterClauses = (
  field: string,
  values: readonly FilterValue[]
): QueryDslQueryContainer[] =>
  includeExcludeClauses(values, (matched) => ({ terms: { [field]: matched } }));
