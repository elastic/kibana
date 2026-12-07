/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { createSafeLiquidEngine, PARTIAL_TAGS } from './src/create_safe_liquid_engine';
export type { SafeLiquidEngineOptions } from './src/create_safe_liquid_engine';
// The base class for custom tags, so consumers that register one do not import liquidjs values.
export { Tag } from 'liquidjs';
