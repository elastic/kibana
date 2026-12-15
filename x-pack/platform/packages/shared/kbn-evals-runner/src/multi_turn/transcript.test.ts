/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_CONVERSATION_ID,
  getExampleConversations,
  isMultiTurnInput,
  isTranscript,
} from './transcript';

describe('getExampleConversations', () => {
  it('wraps input.turns in one default conversation', () => {
    const turns = [{ id: 't1', message: 'hi' }];
    expect(getExampleConversations({ turns })).toEqual([{ id: DEFAULT_CONVERSATION_ID, turns }]);
  });

  it('rejects examples that set both fields', () => {
    const turns = [{ id: 't1', message: 'hi' }];
    expect(() => getExampleConversations({ turns, conversations: [{ id: 'c1', turns }] })).toThrow(
      'not both'
    );
  });

  it('rejects examples that set neither field', () => {
    expect(() => getExampleConversations({})).toThrow('needs input.turns');
  });

  it('rejects turn ids repeated across conversations', () => {
    expect(() =>
      getExampleConversations({
        conversations: [
          { id: 'c1', turns: [{ id: 't1', message: 'a' }] },
          { id: 'c2', turns: [{ id: 't1', message: 'b' }] },
        ],
      })
    ).toThrow('Turn id "t1" is used more than once');
  });
});

describe('isMultiTurnInput', () => {
  it('detects multi-turn inputs', () => {
    expect(isMultiTurnInput({ turns: [] })).toBe(true);
    expect(isMultiTurnInput({ conversations: [] })).toBe(true);
    expect(isMultiTurnInput({ question: 'hi' })).toBe(false);
    expect(isMultiTurnInput('hi')).toBe(false);
  });
});

describe('isTranscript', () => {
  it('detects transcripts', () => {
    expect(isTranscript({ conversations: [{ id: 'c1', turns: [] }] })).toBe(true);
    expect(isTranscript({ conversations: [{ turns: [] }] })).toBe(false);
    expect(isTranscript({ messages: [] })).toBe(false);
    expect(isTranscript(null)).toBe(false);
  });
});
