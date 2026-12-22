/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EvaluationSubject } from './common_attributes.gen';
import { Transcript } from './multi_turn/multi_turn_attributes.gen';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';

describe('EvaluationSubject', () => {
  it('defaults a subject without a mode to single-turn', () => {
    expect(EvaluationSubject.parse({ traces: [{ trace_id: TRACE_ID }] })).toEqual({
      mode: 'single-turn',
      traces: [{ trace_id: TRACE_ID }],
    });
  });

  it('keeps single-turn subjects to one trace', () => {
    expect(
      EvaluationSubject.safeParse({
        mode: 'single-turn',
        traces: [{ trace_id: TRACE_ID }, { trace_id: TRACE_ID }],
      }).success
    ).toBe(false);
  });

  it('accepts a multi-turn subject with ordered turns and a scope', () => {
    const subject = {
      mode: 'multi-turn',
      completed: true,
      turns: [
        { turn_id: 't1', conversation_id: 'default', trace_ids: [TRACE_ID] },
        {
          turn_id: 't2',
          conversation_id: 'default',
          trace_ids: [TRACE_ID, TRACE_ID],
          reference_data: { expected: 'Elastic.' },
        },
      ],
      reference_data: { expected: 'Elastic makes Elasticsearch.' },
      scope: { scope: 'turn', combine: 'min' },
    };
    expect(EvaluationSubject.parse(subject)).toEqual(subject);
  });

  it('requires multi-turn subjects to say whether the run completed', () => {
    expect(
      EvaluationSubject.safeParse({
        mode: 'multi-turn',
        turns: [{ turn_id: 't1', conversation_id: 'default', trace_ids: [TRACE_ID] }],
      }).success
    ).toBe(false);
  });

  it('rejects multi-turn subjects that send traces instead of turns', () => {
    expect(
      EvaluationSubject.safeParse({ mode: 'multi-turn', traces: [{ trace_id: TRACE_ID }] }).success
    ).toBe(false);
  });

  it('rejects turns without traces and malformed trace ids', () => {
    expect(
      EvaluationSubject.safeParse({
        mode: 'multi-turn',
        completed: true,
        turns: [{ turn_id: 't1', conversation_id: 'default', trace_ids: [] }],
      }).success
    ).toBe(false);
    expect(
      EvaluationSubject.safeParse({
        mode: 'multi-turn',
        completed: true,
        turns: [{ turn_id: 't1', conversation_id: 'default', trace_ids: ['not-a-trace'] }],
      }).success
    ).toBe(false);
  });

  it('bounds the number of turns', () => {
    const turns = Array.from({ length: 201 }, (_, index) => ({
      turn_id: `t${index}`,
      conversation_id: 'default',
      trace_ids: [TRACE_ID],
    }));
    expect(
      EvaluationSubject.safeParse({ mode: 'multi-turn', completed: true, turns }).success
    ).toBe(false);
  });
});

describe('Transcript', () => {
  it('records a failure next to the completed turns', () => {
    const transcript = {
      conversations: [
        {
          id: 'default',
          turns: [
            {
              id: 't1',
              index: 0,
              conversation_id: 'default',
              message: 'hi',
              reply: 'hello',
              trace_ids: [TRACE_ID],
              status: 'completed',
            },
          ],
        },
      ],
      failure: { phase: 'next_message', message: 'policy threw', turn_id: 't2' },
    };
    expect(Transcript.parse(transcript)).toEqual(transcript);
  });

  it('rejects unknown failure phases', () => {
    expect(
      Transcript.safeParse({ conversations: [], failure: { phase: 'judge', message: 'x' } }).success
    ).toBe(false);
  });
});
