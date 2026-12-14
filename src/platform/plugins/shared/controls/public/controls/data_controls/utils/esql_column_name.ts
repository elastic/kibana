/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Observable } from 'rxjs';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { dataService } from '../../../services/kibana_services';
import { getESQLSingleColumnValues } from '../../../../common/options_list';
import { getControlsTimezone } from '../../utils';

interface EsqlColumnName {
  fieldName?: string;
  error?: Error;
}

const getEsqlColumnName = async (
  query: string | undefined,
  esqlVariables: ESQLControlVariable[],
  signal: AbortSignal
): Promise<EsqlColumnName> => {
  if (!query) return {};
  try {
    const result = await getESQLSingleColumnValues({
      // Only the column is needed, and with `LIMIT 0` the query returns it without reading any data.
      // It goes on a line of its own, as the query may end with a line comment.
      query: `${query}\n| LIMIT 0`,
      search: dataService.search,
      signal,
      esqlVariables,
      timeRange: dataService.query.timefilter.timefilter.getTime(),
      timezone: getControlsTimezone(),
    });
    if (!getESQLSingleColumnValues.isSuccess(result)) {
      return { error: result.errors[0] };
    }
    return { fieldName: result.column.name };
  } catch (error) {
    return { error };
  }
};

/**
 * Emits the name of the single column that an ES|QL values query returns, or the error of the query.
 * Unsubscribing before it emits cancels the query.
 */
export const getEsqlColumnName$ = (
  query: string | undefined,
  esqlVariables: ESQLControlVariable[]
): Observable<EsqlColumnName> =>
  new Observable((subscriber) => {
    const abortController = new AbortController();
    let isPending = true;
    getEsqlColumnName(query, esqlVariables, abortController.signal).then((result) => {
      isPending = false;
      subscriber.next(result);
      subscriber.complete();
    });
    return () => {
      if (isPending) abortController.abort();
    };
  });

export const haveSameVariableKeys = (
  prev: ESQLControlVariable[],
  next: ESQLControlVariable[]
): boolean => {
  if (prev.length !== next.length) return false;
  const prevKeys = new Set(prev.map((v) => v.key));
  return next.every((v) => prevKeys.has(v.key));
};
