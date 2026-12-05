/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASE_SCORE_ROW_COLUMNS } from '../../calculate_esql_risk_scores';
import { readStoreJoin } from './store_join';
import type { RiskScoreModifierEntity } from './pipeline_types';

/** Returns the entities of a joined base score page that exist in the store, keyed by entity ID. */
export const readBaseStoreJoin = (rows: unknown[][]): Map<string, RiskScoreModifierEntity> =>
  readStoreJoin(rows, BASE_SCORE_ROW_COLUMNS);
