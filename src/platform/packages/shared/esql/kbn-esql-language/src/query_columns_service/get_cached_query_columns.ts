/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Parser } from '@elastic/esql';
import type { ESQLCallbacks } from '@kbn/esql-types';
import { QueryColumns } from '.';

/**
 * The names of the columns a query returns, worked out from what validation or autocomplete already
 * loaded for its sources. It never sends a request, so it is undefined when something it needs, such
 * as the fields of an index or an enrich policy, is not there.
 */
export const getCachedQueryColumns = async (query: string): Promise<string[] | undefined> => {
  let isMissingData = false;
  const reportMissing = <T>(empty: T) => {
    return async (): Promise<T> => {
      isMissingData = true;
      return empty;
    };
  };
  const callbacks: ESQLCallbacks = {
    getColumnsFor: reportMissing([]),
    getPolicies: reportMissing([]),
    getTimeseriesIndices: reportMissing({ indices: [] }),
  };

  const { root } = Parser.parse(query);
  const columns = await new QueryColumns(root, query, callbacks).asMap();
  return isMissingData || columns.size === 0 ? undefined : [...columns.keys()];
};
