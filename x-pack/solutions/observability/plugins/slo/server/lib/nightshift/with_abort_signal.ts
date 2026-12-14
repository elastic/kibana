/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransportRequestOptions } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';

const ABORTABLE_METHODS: ReadonlySet<string | symbol> = new Set(['search', 'msearch']);

/**
 * Wraps an Elasticsearch client so its `search` and `msearch` requests are cancelled when the
 * signal aborts. The SLO clients take an Elasticsearch client and expose no per-request options.
 */
export const withAbortSignal = (
  esClient: ElasticsearchClient,
  signal: AbortSignal
): ElasticsearchClient =>
  new Proxy(esClient, {
    get: (target, property) => {
      const value: unknown = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      if (!ABORTABLE_METHODS.has(property)) return value.bind(target);
      return (params: unknown, options?: TransportRequestOptions) =>
        value.call(target, params, { ...options, signal });
    },
  });
