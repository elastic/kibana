/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { MANAGE_AUTOMATIONS_PROMPT } from '../../ownership/ask_missing';
import { useSuggestAutomationsAction } from './use_suggest_automations_action';

const mockAsk = jest.fn();
const mockCopy = jest.fn();
let mockHasAgent = true;
jest.mock('../../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockHasAgent ? mockAsk : undefined),
}));
jest.mock('../../../chat/use_copy_instructions', () => ({
  useCopyInstructions: () => mockCopy,
}));

describe('useSuggestAutomationsAction', () => {
  beforeEach(() => {
    mockHasAgent = true;
    mockAsk.mockClear();
    mockCopy.mockClear();
  });

  it('is a sparkles action with a stable test subject', () => {
    expect(renderHook(() => useSuggestAutomationsAction(true)).result.current).toMatchObject({
      label: 'Manage automations',
      iconType: 'sparkles',
      testId: 'nightshiftAutomationsSuggest',
    });
  });

  it('offers Talk, which opens the agent with a short manage prompt, and Copy', () => {
    const items = renderHook(() => useSuggestAutomationsAction(true)).result.current?.items;
    expect(items?.map(({ label }) => label)).toEqual([
      'Talk to Nightshift',
      'Copy instructions to local harness',
    ]);
    items?.[0].onClick();
    expect(mockAsk).toHaveBeenCalledWith(MANAGE_AUTOMATIONS_PROMPT);
    items?.[1].onClick();
    expect(mockCopy).toHaveBeenCalledWith(MANAGE_AUTOMATIONS_PROMPT, 'automations');
  });

  it('keeps Copy, with Talk disabled, without an agent', () => {
    mockHasAgent = false;
    const items = renderHook(() => useSuggestAutomationsAction(true)).result.current?.items;
    expect(items?.[0].disabled).toBe(true);
    expect(items?.[1].disabled).toBeFalsy();
  });

  it('is hidden without manage permission', () => {
    expect(renderHook(() => useSuggestAutomationsAction(false)).result.current).toBeUndefined();
  });
});
