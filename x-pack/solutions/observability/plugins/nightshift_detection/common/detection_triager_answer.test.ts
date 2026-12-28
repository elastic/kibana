/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getTriagerBatchOutputSchema,
  triagerAnswerSchema,
  triagerBatchOutputSchema,
} from './detection_triager_answer';

const validAnswer = {
  verdicts: [
    {
      evidence_id: 'E1',
      verdict: 'confirms',
      note: 'errors in the rows',
      row_refs: ['E1-pattern#1'],
    },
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
    ['an evidence row ref', ['E12-example#3']],
    ['a read ref', ['logs-1a2b3c#2']],
  ])('takes %s', (_name, severityRowRefs) => {
    expect(
      triagerAnswerSchema.safeParse({ ...validAnswer, severity_row_refs: severityRowRefs }).success
    ).toBe(true);
  });

  it.each([
    ['a row ref with a zero evidence number', ['E0-pattern#1']],
    ['a row ref with a zero row index', ['E1-pattern#0']],
    ['a row ref with trailing text', ['E1-pattern#1 and more']],
    ['a row ref with no pattern or example', ['E1#1']],
    ['a read ref with upper-case hex', ['logs-1A2B3C#1']],
    ['a read ref with a short hash', ['logs-1a2b3#1']],
    ['a read ref without the separator', ['logs1a2b3c#1']],
  ])('rejects %s', (_name, severityRowRefs) => {
    expect(
      triagerAnswerSchema.safeParse({ ...validAnswer, severity_row_refs: severityRowRefs }).success
    ).toBe(false);
  });

  it('rejects a refutes verdict that cites no row, and takes one that cites a row', () => {
    const withVerdict = (verdict: object) => ({ ...validAnswer, verdicts: [verdict] });
    const refutes = { evidence_id: 'E1', verdict: 'refutes', note: 'healthy' };

    expect(triagerAnswerSchema.safeParse(withVerdict(refutes)).success).toBe(false);
    expect(triagerAnswerSchema.safeParse(withVerdict({ ...refutes, row_refs: [] })).success).toBe(
      false
    );
    expect(
      triagerAnswerSchema.safeParse(withVerdict({ ...refutes, row_refs: ['E1-pattern#1'] })).success
    ).toBe(true);
  });

  it.each([
    ['a numerator over its denominator', { numerator: 4000, denominator: 120 }, false],
    ['a numerator equal to its denominator', { numerator: 3, denominator: 3 }, true],
  ])('checks reach for %s', (_name, counts, valid) => {
    const impact = {
      affected: [],
      gaps: [],
      reach: { ...counts, unit: 'users', evidence_ids: ['E1'] },
    };

    expect(triagerAnswerSchema.safeParse({ ...validAnswer, impact }).success).toBe(valid);
  });

  it('takes a batch answer that names its case, and requires the name', () => {
    const element = { ...validAnswer, detection_id: 'detection-1' };

    expect(triagerBatchOutputSchema.safeParse({ answers: [element] }).success).toBe(true);
    expect(triagerBatchOutputSchema.safeParse({ answers: [validAnswer] }).success).toBe(false);
  });

  it('converts to a JSON schema Agent Builder can take as outputSchema', () => {
    const jsonSchema = getTriagerBatchOutputSchema();
    const { answers } = jsonSchema.properties as Record<string, { items: { properties: object } }>;

    expect(jsonSchema).toMatchObject({ type: 'object' });
    expect(Object.keys(answers.items.properties)).toEqual(
      expect.arrayContaining(['detection_id', 'verdicts', 'severity', 'title', 'impact'])
    );
  });
});
