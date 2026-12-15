/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TRIAGER_ANSWER_LIMITS,
  getTriagerOutputSchema,
  triagerAnswerSchema,
} from './detection_triager_answer';

const validAnswer = {
  verdicts: [
    { evidence_id: 'E1', verdict: 'confirms', note: 'errors in the rows', row_refs: ['E1#1'] },
  ],
  severity: 'medium',
  severity_reason: 'at the floor',
  title: 'Checkout failing',
  summary: 'Checkout fails with 500.',
};

describe('triagerAnswerSchema', () => {
  it('parses a valid answer', () => {
    expect(triagerAnswerSchema.safeParse(validAnswer).success).toBe(true);
  });

  it.each([
    [
      'a title over 80 characters',
      { title: 'x'.repeat(TRIAGER_ANSWER_LIMITS.title_max_length + 1) },
    ],
    [
      'more row refs than the cap',
      {
        verdicts: [
          {
            ...validAnswer.verdicts[0],
            row_refs: Array.from(
              { length: TRIAGER_ANSWER_LIMITS.max_row_refs + 1 },
              (_, i) => `E1#${i + 1}`
            ),
          },
        ],
      },
    ],
    ['a malformed row ref', { severity_row_refs: ['E0#1'] }],
    [
      'an evidence id over its bound',
      {
        verdicts: [{ ...validAnswer.verdicts[0], evidence_id: 'E'.repeat(65) }],
      },
    ],
    [
      'a negative reach count',
      {
        impact: {
          affected: [],
          gaps: [],
          reach: { numerator: -1, denominator: 3, unit: 'requests', evidence_ids: [] },
        },
      },
    ],
  ])('rejects %s', (_name, override) => {
    expect(triagerAnswerSchema.safeParse({ ...validAnswer, ...override }).success).toBe(false);
  });

  it('converts to a JSON schema Agent Builder can take as outputSchema', () => {
    const jsonSchema = getTriagerOutputSchema();

    expect(jsonSchema).toMatchObject({ type: 'object' });
    expect(Object.keys(jsonSchema.properties as object)).toEqual(
      expect.arrayContaining(['verdicts', 'severity', 'severity_row_refs', 'title', 'impact'])
    );
  });
});
