/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { MANAGE_CONTEXT_PROMPT } from '../ownership/ask_missing';
import { useGiveContextAction } from './use_give_context_action';

let mockAsk: jest.Mock | undefined;
const mockCopy = jest.fn();
jest.mock('./wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => mockAsk,
}));
jest.mock('../../chat/use_copy_instructions', () => ({
  useCopyInstructions: () => mockCopy,
}));

describe('useGiveContextAction', () => {
  it('drafts Manage context in the agent, or copies instructions', () => {
    mockAsk = jest.fn();
    const { result } = renderHook(() => useGiveContextAction());
    expect(result.current.label).toBe('Manage context');
    expect(result.current.iconType).toBe('sparkles');
    expect(result.current.testId).toBe('nightshiftKnowledgeGiveContext');
    result.current.items?.[0].onClick();
    expect(mockAsk).toHaveBeenCalledWith(MANAGE_CONTEXT_PROMPT);
    result.current.items?.[1].onClick();
    expect(mockCopy).toHaveBeenCalledWith(MANAGE_CONTEXT_PROMPT, 'wiki');
  });

  it('disables Talk without an agent', () => {
    mockAsk = undefined;
    const { result } = renderHook(() => useGiveContextAction());
    expect(result.current.items?.[0].disabled).toBe(true);
  });
});
