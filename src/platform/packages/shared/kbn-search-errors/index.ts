/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { createEsError } from './src/create_es_error';
export { isEsError, EsError } from './src/es_error';
export { CircuitBreakerError } from './src/circuit_breaker_error';
export { UnknownColumnError } from './src/unknown_column_error';
export { UnknownIndexError } from './src/unknown_index_error';
export { UnauthorizedIndexError } from './src/unauthorized_index_error';
export { renderSearchError } from './src/render_search_error';
export type { IEsError } from './src/types';
