/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Target bucket count for Lens form-based → ES|QL conversion when the date histogram uses
 * `auto` interval, and for ES|QL metric trendlines: the generated query uses
 * `BUCKET(field, N, ?_tstart, ?_tend)`, and `generate_esql_query.ts` picks the interval for the
 * same N so it matches the bucket width implied by that `BUCKET` call.
 *
 * `N` is a fixed 75 and does not follow `histogram:barTarget`. ES|QL has its own result limits,
 * and a larger N multiplies the rows of a query that also groups by a breakdown.
 */
export const AUTO_TARGET_NUMBER_OF_BUCKETS = 75;

/** Default value used for static value columns when none is configured. */
export const DEFAULT_STATIC_VALUE = 100;
