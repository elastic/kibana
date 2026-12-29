/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDisplayedAiSummary } from './get_displayed_ai_summary';

const AI_SUMMARY = { text: 'Summary' };
const documentsData = [{ id: 'e1', type: 'entity' as const, entity: { aiSummary: AI_SUMMARY } }];

describe('getDisplayedAiSummary', () => {
  it('returns the summary of an interactive single entity node', () => {
    expect(getDisplayedAiSummary({ interactive: true, count: 1, documentsData })).toEqual(
      AI_SUMMARY
    );
  });

  it('returns the summary when the count is absent', () => {
    expect(getDisplayedAiSummary({ interactive: true, documentsData })).toEqual(AI_SUMMARY);
  });

  it('returns undefined when the node is not interactive', () => {
    expect(getDisplayedAiSummary({ interactive: false, documentsData })).toBeUndefined();
    expect(getDisplayedAiSummary({ documentsData })).toBeUndefined();
  });

  it('returns undefined for a grouped node', () => {
    expect(getDisplayedAiSummary({ interactive: true, count: 2, documentsData })).toBeUndefined();
  });

  it('returns undefined when the first document has no summary', () => {
    expect(
      getDisplayedAiSummary({
        interactive: true,
        documentsData: [{ id: 'e1', type: 'entity', entity: { name: 'x' } }],
      })
    ).toBeUndefined();
    expect(getDisplayedAiSummary({ interactive: true })).toBeUndefined();
  });
});
