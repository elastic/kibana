/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConvertibleLayer, EsqlQueryChoice } from './esql_conversion_types';

/** The query selected when the modal opens. */
export const DEFAULT_QUERY_CHOICE: EsqlQueryChoice = 'optimized';

/** A layer whose optimized query is set, so the user can choose between it and the exact one. */
export type LayerWithQueryChoice = ConvertibleLayer & { optimizedQuery: string };

export const hasQueryChoice = (layer: ConvertibleLayer): layer is LayerWithQueryChoice =>
  layer.optimizedQuery !== undefined;
