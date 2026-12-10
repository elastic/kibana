/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Default value used for static value columns when none is configured. */
export const DEFAULT_STATIC_VALUE = 100;

/** Most rows an ES|QL query can return: the default of `esql.query.result_truncation_max_size`. */
export const ESQL_MAX_RESULT_ROWS = 10_000;
