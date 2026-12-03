/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';

type EsqlQueryParams = Parameters<ElasticsearchClient['esql']['query']>[0];

/** Rewrites `NOW()` to the pinned time; the filter added by the client is the guard, this keeps windows aligned. */
export const pinQueryText = (query: string, asOf: string): string =>
  query.replace(/\bNOW\s*\(\s*\)/gi, `TO_DATETIME("${new Date(asOf).toISOString()}")`);

const pinParams = (params: EsqlQueryParams, asOf: string): EsqlQueryParams => {
  const guard = { range: { '@timestamp': { lt: new Date(asOf).toISOString() } } };
  const existing = (params as { filter?: unknown }).filter;
  return {
    ...params,
    query: pinQueryText(params.query, asOf),
    // A hard guard: whatever the query text says, no document at or after as_of is read.
    filter: existing ? { bool: { filter: [existing, guard] } } : guard,
  } as EsqlQueryParams;
};

/** Rewrites Elasticsearch date math anchored on `now` (for example `now-1h`) to anchor on `asOf`. */
export const pinDateMath = (value: unknown, asOf: string): unknown => {
  if (typeof value === 'string') {
    const match = /^now(.*)$/i.exec(value.trim());
    return match ? `${new Date(asOf).toISOString()}||${match[1]}` : value;
  }
  if (Array.isArray(value)) return value.map((item) => pinDateMath(item, asOf));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, pinDateMath(item, asOf)])
    );
  }
  return value;
};

/**
 * Returns a client whose ES|QL queries read the past as of `asOf`: `NOW()` becomes the pinned time and
 * every query carries a `@timestamp < asOf` filter. Field caps index filters anchor their date math on
 * `asOf` too, so the field inventory sees the indices that held data then. Other APIs pass through.
 */
export const pinEsqlToTime = (esClient: ElasticsearchClient, asOf: string): ElasticsearchClient => {
  if (Number.isNaN(Date.parse(asOf))) throw new Error(`Invalid as_of ${asOf}`);
  const esql = new Proxy(esClient.esql, {
    get(target, property, receiver) {
      if (property === 'query') {
        return (
          params: EsqlQueryParams,
          options?: Parameters<ElasticsearchClient['esql']['query']>[1]
        ) => target.query(pinParams(params, asOf), options);
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return new Proxy(esClient, {
    get(target, property, receiver) {
      if (property === 'esql') return esql;
      if (property === 'fieldCaps') {
        return (
          params: Parameters<ElasticsearchClient['fieldCaps']>[0],
          options?: Parameters<ElasticsearchClient['fieldCaps']>[1]
        ) =>
          target.fieldCaps(
            params && 'index_filter' in params
              ? ({
                  ...params,
                  index_filter: pinDateMath(params.index_filter, asOf),
                } as typeof params)
              : params,
            options
          );
      }
      return Reflect.get(target, property, receiver);
    },
  });
};
