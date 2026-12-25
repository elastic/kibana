/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAiSummaryVariantFilter } from './ai_summary_query';

describe('buildAiSummaryVariantFilter', () => {
  it('selects only untagged docs for single mode', () => {
    expect(buildAiSummaryVariantFilter('single')).toEqual([
      { bool: { must_not: { exists: { field: 'Ai_summary.variant_id' } } } },
    ]);
  });

  it('selects the resolved variant for resolved mode', () => {
    expect(buildAiSummaryVariantFilter('resolved')).toEqual([
      { term: { 'Ai_summary.variant_id': 'resolved' } },
    ]);
  });
});
