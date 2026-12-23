/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ROW_REF_PATTERN } from '../../../common/detection_triager_answer';
import { createEvidenceRowReference } from './evidence_row_reference';

describe('createEvidenceRowReference', () => {
  it.each(['pattern', 'example'] as const)(
    'numbers a %s within the evidence item, apart from its stored rows, as the answer accepts',
    (kind) => {
      const ref = createEvidenceRowReference({
        evidence: { id: 'E3', kind },
        query: 'FROM a',
        index: 2,
      });

      expect(ref).toBe(`E3-${kind}#2`);
      expect(ref).toMatch(ROW_REF_PATTERN);
    }
  );

  it('numbers within a set derived from the query, in the form the answer accepts', () => {
    const ref = createEvidenceRowReference({ query: 'FROM a', index: 4 });

    expect(ref).toMatch(ROW_REF_PATTERN);
    expect(ref).toMatch(/#4$/);
  });

  it('gives the same set to the same query and another to another', () => {
    const set = (query: string) => createEvidenceRowReference({ query, index: 1 }).split('#')[0];

    expect(set('FROM a')).toBe(set('FROM a'));
    expect(set('FROM a')).not.toBe(set('FROM b'));
  });
});
