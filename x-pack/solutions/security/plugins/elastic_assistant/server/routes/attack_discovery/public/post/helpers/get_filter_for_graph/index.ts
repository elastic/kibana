/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The shared alert retriever treats a top-level `ids` key in the filter as an exact-id fetch, which
 * drops the status and time clauses. The `_generate` API and legacy schedules accept any query DSL
 * as the filter, and have always combined it with those clauses, so a top-level `ids` is nested in
 * a `bool` here to keep that behavior. Any other filter is returned as it is.
 */
export const getFilterForGraph = (
  filter: Record<string, unknown> | undefined
): Record<string, unknown> | undefined =>
  filter != null && 'ids' in filter ? { bool: { filter: [filter] } } : filter;
