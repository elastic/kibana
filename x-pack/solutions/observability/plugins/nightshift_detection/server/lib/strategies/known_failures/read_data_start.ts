/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getErrorMessage } from '../../errors/get_error_message';
import { toSingleLine } from '../../errors/to_single_line';
import type { GeneratorContext } from '../types';
import { compileDataStartQuery } from './compile_known_failure_query';
import { MINUTE_MS } from '../../../../common/time';

/**
 * Returns a function that reads the start of the first minute with any data in a knowledge
 * indicator's index, looking from `from` on. It throws when there is none. Each answer is kept for
 * the tick, so indicators reading the same index from the same minute share one read. A failed read
 * is logged once here, since its error stays out of the notes that readers without Elasticsearch
 * privileges see.
 */
export function memoizeDataStart({ esClient, cpsEnabled, abortSignal, logger }: GeneratorContext) {
  const dataFromByQuery = new Map<string, Promise<number>>();
  return ({ esql, from }: { esql: string; from: number }): Promise<number> => {
    const query = compileDataStartQuery({ esql, from, cpsEnabled });
    const cached = dataFromByQuery.get(query);
    if (cached) {
      return cached;
    }
    // Whole or not at all: a shard with the older documents failing would move the start later
    // and hide a real breach, where a failed lookup fails open.
    const dataFrom = esClient.esql
      .query({ query, allow_partial_results: false }, { signal: abortSignal })
      .then(({ values }) => {
        const [[first] = []] = values;
        const firstMs = typeof first === 'string' ? Date.parse(first) : Number.NaN;
        if (!Number.isFinite(firstMs)) {
          // The rule counted matches in this range, so an empty answer contradicts it: the service
          // account may not see the index the rule reads. The caller notes it and fails open.
          throw new Error('found no data where the rule counted matches');
        }
        return Math.floor(firstMs / MINUTE_MS) * MINUTE_MS;
      });
    dataFrom.catch((error) => {
      // A cancelled tick aborts the read; that is not a failed lookup worth a warning.
      if (abortSignal.aborted) {
        return;
      }
      // One line, as the query is: an ES|QL error lists its root causes on separate lines.
      const reason = toSingleLine(getErrorMessage(error));
      logger.warn(
        `Could not read when the data of a knowledge indicator begins: ${reason}. Query: ${JSON.stringify(
          query
        )}`
      );
    });
    dataFromByQuery.set(query, dataFrom);
    return dataFrom;
  };
}
