/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { validateAnswer } from '../../agents/detection_triager/validate_answer';
import { triagerCase } from '../../test_utils/triager_case';
import { replayStubRunner } from './replay_stub_runner';

describe('replayStubRunner', () => {
  it('answers at the severity floor with an answer that passes validation unchanged', async () => {
    const judgeCase = {
      ...triagerCase,
      signal: { title: 'Checkout errors', description: 'Errors rose.' },
    } as unknown as typeof triagerCase;

    const outcome = await replayStubRunner({ judgeCase, sourceId: 'source-1' });

    if (outcome.status !== 'answered') throw new Error(`expected answered, got ${outcome.status}`);
    expect(outcome.answer).toMatchObject({ severity: 'medium', title: 'Checkout errors' });
    expect(outcome.answer.join_event_id).toBeUndefined();
    expect(outcome.answer.verdicts.map(({ evidence_id: id }) => id)).toStrictEqual([
      'E1',
      'E2',
      'E3',
      'E4',
    ]);
    expect(
      validateAnswer({
        answer: outcome.answer,
        judgeCase,
        returnedRows: {},
        dependencyLookups: {},
      })
    ).toMatchObject({ status: 'valid', corrections: [] });
  });
});
