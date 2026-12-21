/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import { findingMatchValidation } from './match_validation';

const unlinked = {
  executed: true,
  row_count: 3,
  hit: false,
  inconclusive_reason: 'unlinked_to_report',
};
const suspected: HuntUnlinkedMatchValidation = {
  outcome: 'suspected',
  severity: 'high',
  reason_code: 'attack',
};
const routine: HuntUnlinkedMatchValidation = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'read_as_routine',
};

const huntResultWith = (
  ...behaviors: Array<{
    execution?: { inconclusive_reason?: string };
    unlinked_match?: { validation?: HuntUnlinkedMatchValidation };
  }>
) => ({ tier2: { behaviors } });

describe('findingMatchValidation', () => {
  it('reads the validation on the match', () => {
    expect(
      findingMatchValidation(
        huntResultWith({ execution: unlinked, unlinked_match: { validation: routine } })
      )
    ).toEqual(routine);
  });

  it('prefers a Suspected hit over a match that needs review', () => {
    expect(
      findingMatchValidation(
        huntResultWith(
          { execution: unlinked, unlinked_match: { validation: routine } },
          { execution: unlinked, unlinked_match: { validation: suspected } }
        )
      )
    ).toEqual(suspected);
  });

  it.each([
    ['a match no model has checked', huntResultWith({ execution: unlinked, unlinked_match: {} })],
    [
      'a behavior that is not a match',
      huntResultWith({
        execution: { inconclusive_reason: 'rows_unclassifiable' },
        unlinked_match: { validation: suspected },
      }),
    ],
    ['a hunt result with no Behavior Hunt', {}],
  ])('reads none on %s', (_name, huntResult) => {
    expect(findingMatchValidation(huntResult)).toBeUndefined();
  });
});
