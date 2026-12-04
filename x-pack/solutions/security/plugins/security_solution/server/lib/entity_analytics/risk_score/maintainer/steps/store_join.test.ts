/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RESOLUTION_SCORE_ROW_COLUMNS } from '../../calculate_esql_risk_scores';
import { targetRow } from './base_score_rows.mock';
import { readStoreJoin } from './store_join';

describe('readStoreJoin', () => {
  it('reads resolved_to from the resolution columns', () => {
    const entities = readStoreJoin(
      [targetRow('host:t', { resolvedTo: 'host:root' })],
      RESOLUTION_SCORE_ROW_COLUMNS
    );

    expect(entities.get('host:t')?.entity?.relationships?.resolution?.resolved_to).toBe(
      'host:root'
    );
  });
});
