/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QUESTION_SET_SIZES, QUESTION_SETS } from './question_sets';

/** Questions the data science audits flagged as wrong or ill-posed. */
const AUDIT_FLAGGED_IDS = ['370a8ff4', '71017277', '7024f17c', 'ec81a493', '6e984301'];

describe('QUESTION_SETS', () => {
  it.each(QUESTION_SET_SIZES)('the %i-question set has that many unique ids', (size) => {
    expect(QUESTION_SETS[size]).toHaveLength(size);
    expect(new Set(QUESTION_SETS[size]).size).toBe(size);
  });

  it('keeps the smaller set inside the larger one', () => {
    const full = new Set(QUESTION_SETS[100]);

    expect(QUESTION_SETS[30].filter((id) => !full.has(id))).toEqual([]);
  });

  it.each(QUESTION_SET_SIZES)(
    'leaves audit-flagged questions out of the %i-question set',
    (size) => {
      expect(QUESTION_SETS[size].filter((id) => AUDIT_FLAGGED_IDS.includes(id))).toEqual([]);
    }
  );
});
