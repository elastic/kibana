/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { HELP_DETECT_PROMPT, useHelpDetectAction } from './use_help_detect_action';

let mockAsk: jest.Mock | undefined;
jest.mock('../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => mockAsk,
}));

describe('useHelpDetectAction', () => {
  it('opens the agent with the short prompt', () => {
    mockAsk = jest.fn();
    const { result } = renderHook(() => useHelpDetectAction());
    expect(result.current?.label).toBe('Help me detect problems');
    expect(result.current?.iconType).toBe('sparkles');
    result.current?.onClick();
    expect(mockAsk).toHaveBeenCalledWith(HELP_DETECT_PROMPT);
  });

  it('is absent without an agent', () => {
    mockAsk = undefined;
    const { result } = renderHook(() => useHelpDetectAction());
    expect(result.current).toBeUndefined();
  });
});
