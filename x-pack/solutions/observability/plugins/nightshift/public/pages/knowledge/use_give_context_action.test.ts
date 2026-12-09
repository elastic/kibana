/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { GIVE_CONTEXT_PROMPT, useGiveContextAction } from './use_give_context_action';

let mockAsk: jest.Mock | undefined;
jest.mock('./wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => mockAsk,
}));

describe('useGiveContextAction', () => {
  it('drafts "Help me update wiki" in the agent', () => {
    mockAsk = jest.fn();
    const { result } = renderHook(() => useGiveContextAction());
    expect(result.current?.label).toBe('Give context');
    expect(result.current?.iconType).toBe('sparkles');
    expect(result.current?.testId).toBe('nightshiftKnowledgeGiveContext');
    result.current?.onClick();
    expect(mockAsk).toHaveBeenCalledWith(GIVE_CONTEXT_PROMPT);
    expect(GIVE_CONTEXT_PROMPT).toBe('Help me update wiki');
  });

  it('is absent without an agent', () => {
    mockAsk = undefined;
    const { result } = renderHook(() => useGiveContextAction());
    expect(result.current).toBeUndefined();
  });
});
