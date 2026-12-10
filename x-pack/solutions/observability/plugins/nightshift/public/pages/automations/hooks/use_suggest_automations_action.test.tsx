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
let mockHasAgent = true;
jest.mock('../../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockHasAgent ? mockAsk : undefined),
}));

describe('useSuggestAutomationsAction', () => {
  beforeEach(() => {
    mockHasAgent = true;
    mockAsk.mockClear();
  });

  it('is a sparkles action with a stable test subject', () => {
    expect(renderHook(() => useSuggestAutomationsAction(true)).result.current).toMatchObject({
      label: 'Manage automations',
      iconType: 'sparkles',
      testId: 'nightshiftAutomationsSuggest',
    });
  });

  it('opens with a short manage prompt', () => {
    renderHook(() => useSuggestAutomationsAction(true)).result.current?.onClick();
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(mockAsk).toHaveBeenCalledWith(MANAGE_AUTOMATIONS_PROMPT);
  });

  it('is hidden without an agent', () => {
    mockHasAgent = false;
    expect(renderHook(() => useSuggestAutomationsAction(true)).result.current).toBeUndefined();
  });

  it('is hidden without manage permission', () => {
    expect(renderHook(() => useSuggestAutomationsAction(false)).result.current).toBeUndefined();
  });
});
