/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { useCreateWithAgent } from './use_create_with_agent';
import { useOpenAgentBuilderChat } from './use_open_agent_builder_chat';
import {
  CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT,
  CREATE_WITH_AGENT_INITIAL_PROMPT,
} from '../constants';

jest.mock('./use_open_agent_builder_chat');

const mockUseOpenAgentBuilderChat = useOpenAgentBuilderChat as jest.MockedFunction<
  typeof useOpenAgentBuilderChat
>;

describe('useCreateWithAgent', () => {
  const mockOpenChat = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseOpenAgentBuilderChat.mockReturnValue(mockOpenChat);
  });

  it('opens the side chat with the create rule prompt by default', () => {
    const { result } = renderHook(() => useCreateWithAgent());

    act(() => {
      result.current();
    });

    expect(mockOpenChat).toHaveBeenCalledTimes(1);
    expect(mockOpenChat).toHaveBeenCalledWith(CREATE_WITH_AGENT_INITIAL_PROMPT);
  });

  it('opens the side chat with a custom initial message when one is provided', () => {
    const { result } = renderHook(() =>
      useCreateWithAgent(CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT)
    );

    act(() => {
      result.current();
    });

    expect(mockOpenChat).toHaveBeenCalledWith(CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT);
  });

  it('returns a stable callback reference across renders', () => {
    const { result, rerender } = renderHook(() => useCreateWithAgent());

    const firstCallback = result.current;
    rerender();

    expect(result.current).toBe(firstCallback);
  });
});
