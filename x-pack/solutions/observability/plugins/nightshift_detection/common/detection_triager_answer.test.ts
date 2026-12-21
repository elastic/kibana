/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getTriagerOutputSchema, triagerAnswerSchema } from './detection_triager_answer';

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
    ['a row ref with a zero evidence number', ['E0#1']],
    ['a row ref with a zero row index', ['E1#0']],
    ['a row ref with trailing text', ['E1#1 and more']],
  ])('rejects %s', (_name, severityRowRefs) => {
    expect(
      triagerAnswerSchema.safeParse({ ...validAnswer, severity_row_refs: severityRowRefs }).success
    ).toBe(false);
  });

  it('converts to a JSON schema Agent Builder can take as outputSchema', () => {
    const jsonSchema = getTriagerOutputSchema();

    expect(jsonSchema).toMatchObject({ type: 'object' });
    expect(Object.keys(jsonSchema.properties as object)).toEqual(
      expect.arrayContaining(['verdicts', 'severity', 'severity_row_refs', 'title', 'impact'])
    );
  });
});
