/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { RuleExecutionView } from '@kbn/alerting-v2-schemas';
import { useRuleDiagnoseButton } from './use_rule_diagnose_button';

const mockGetRule = jest.fn();
const mockOpenChat = jest.fn();
const mockAddError = jest.fn();
let mockAgentBuilder: { openChat: jest.Mock } | undefined;
let mockHasCapability = true;
let mockExperimentalFeaturesEnabled = true;

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => `CoreStart(${key})`,
  useService: (token: unknown) => {
    if (token === 'agentBuilder') {
      return mockAgentBuilder;
    }
    if (token === 'CoreStart(notifications)') {
      return { toasts: { addError: mockAddError } };
    }
    return { getRule: mockGetRule };
  },
}));

jest.mock('@kbn/core-di', () => ({
  ...jest.requireActual('@kbn/core-di'),
  PluginStart: (key: string) => key,
}));

jest.mock('./use_are_agent_builder_skills_available', () => ({
  useAreAgentBuilderSkillsAvailable: () => mockHasCapability,
}));

jest.mock('./use_alerting_v2_experimental_features', () => ({
  useAlertingV2ExperimentalFeatures: () => mockExperimentalFeaturesEnabled,
}));

const execution: RuleExecutionView = {
  id: 'exec-1',
  rule: { id: 'rule-1', version: 2 },
  started_at: '2026-11-24T19:18:27.907Z',
  ended_at: '2026-11-24T19:34:40.000Z',
  timings: { duration_ms: 972000, scheduled_delay_ms: 0 },
  outcome: 'failure',
  error: { message: 'Unknown column [host.name]' },
};

const renderButton = (getRuleName = jest.fn()) => {
  const { result } = renderHook(() => useRuleDiagnoseButton({ getRuleName }));
  const renderDiagnoseButton = result.current;
  if (renderDiagnoseButton == null) {
    throw new Error('expected the diagnose button renderer');
  }
  render(<>{renderDiagnoseButton(execution)}</>);
  return screen.getByTestId('ruleExecutionDiagnoseButton');
};

describe('useRuleDiagnoseButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHasCapability = true;
    mockExperimentalFeaturesEnabled = true;
    mockAgentBuilder = { openChat: mockOpenChat };
    mockGetRule.mockResolvedValue({ id: 'rule-1', metadata: { name: 'High CPU Usage' } });
  });

  it('returns no renderer when the user lacks the Agent Builder capability', () => {
    mockHasCapability = false;

    const { result } = renderHook(() => useRuleDiagnoseButton({ getRuleName: jest.fn() }));

    expect(result.current).toBeNull();
  });

  it('returns no renderer when experimental features are disabled', () => {
    mockExperimentalFeaturesEnabled = false;

    const { result } = renderHook(() => useRuleDiagnoseButton({ getRuleName: jest.fn() }));

    expect(result.current).toBeNull();
  });

  it('returns no renderer when Agent Builder is not available', () => {
    mockAgentBuilder = undefined;

    const { result } = renderHook(() => useRuleDiagnoseButton({ getRuleName: jest.fn() }));

    expect(result.current).toBeNull();
  });

  it('opens a new chat with the diagnosis attachments and auto-sends the prompt', async () => {
    fireEvent.click(renderButton());

    await waitFor(() => expect(mockOpenChat).toHaveBeenCalledTimes(1));
    expect(mockGetRule).toHaveBeenCalledWith('rule-1');
    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        newConversation: true,
        autoSendInitialMessage: true,
        sessionTag: 'rule-execution-diagnose:exec-1',
        initialMessage: expect.stringContaining('High CPU Usage'),
      })
    );
  });

  it('still opens the chat from the execution alone when the rule cannot be read', async () => {
    mockGetRule.mockRejectedValue(new Error('not found'));

    fireEvent.click(renderButton(jest.fn().mockReturnValue('Cached name')));

    await waitFor(() => expect(mockOpenChat).toHaveBeenCalledTimes(1));
    const [{ initialMessage }] = mockOpenChat.mock.calls[0];
    expect(initialMessage).toContain('Cached name');
    expect(initialMessage).not.toContain('attached rule definition');
  });

  it('shows an error toast when the chat cannot be opened', async () => {
    mockOpenChat.mockImplementation(() => {
      throw new Error('boom');
    });

    fireEvent.click(renderButton());

    await waitFor(() => expect(mockAddError).toHaveBeenCalledTimes(1));
  });
});
