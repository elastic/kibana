/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { AssistantProvider } from './provider';
import { useKibana } from '../common/lib/kibana';
import { licenseService } from '../common/hooks/use_license';
import { useAgentBuilderAvailability } from '../agent_builder/hooks/use_agent_builder_availability';
import { useFindPromptContexts } from './content/prompt_contexts/use_find_prompt_contexts';

jest.mock('@kbn/elastic-assistant', () => ({
  AssistantProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../common/lib/kibana');
jest.mock('../common/hooks/use_license', () => ({
  licenseService: { isEnterprise: jest.fn() },
}));
jest.mock('../agent_builder/hooks/use_agent_builder_availability');
jest.mock('./content/prompt_contexts/use_find_prompt_contexts');
jest.mock('./comment_actions/comment_actions_portal', () => ({
  CommentActionsPortal: () => null,
}));
jest.mock('./use_augment_message_code_blocks/augment_message_code_blocks_portal', () => ({
  AugmentMessageCodeBlocksPortal: () => null,
}));
jest.mock(
  './use_elastic_assistant_shared_state_signal_index/use_elastic_assistant_shared_state_signal_index',
  () => ({ useElasticAssistantSharedStateSignalIndex: jest.fn() })
);
jest.mock(
  './migrate_conversations_from_local_storage/use_migrate_conversation_from_local_storage',
  () => ({
    MigrateConversationsFromLocalStorage: () => null,
  })
);

const mockUseKibana = useKibana as jest.Mock;
const mockIsEnterprise = licenseService.isEnterprise as jest.Mock;
const mockUseAgentBuilderAvailability = useAgentBuilderAvailability as jest.Mock;
const mockUseFindPromptContexts = useFindPromptContexts as jest.Mock;

const fallbackPromptContexts = { alert: { category: 'alert', suggestedUserPrompt: 'fallback' } };
const fetchedPromptContexts = { alert: { category: 'alert', suggestedUserPrompt: 'custom' } };

describe('AssistantProvider', () => {
  const setPromptContext = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEnterprise.mockReturnValue(true);
    mockUseAgentBuilderAvailability.mockReturnValue({ isAgentChatExperienceEnabled: false });
    mockUseFindPromptContexts.mockReturnValue(fallbackPromptContexts);
    mockUseKibana.mockReturnValue({
      services: {
        http: { fetch: jest.fn() },
        notifications: { toasts: {} },
        elasticAssistantSharedState: {
          assistantContextValue: {
            getAssistantContextValue$: () =>
              new BehaviorSubject({
                assistantAvailability: { isAssistantEnabled: true, hasAssistantPrivilege: true },
              }),
          },
          promptContexts: { setPromptContext },
        },
      },
    });
  });

  it('fetches prompts when the classic assistant chat experience is active', () => {
    render(<AssistantProvider />);

    expect(mockUseFindPromptContexts).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ isAssistantEnabled: true }),
      })
    );
  });

  it('does not fetch prompts when the Agent chat experience is active', () => {
    mockUseAgentBuilderAvailability.mockReturnValue({ isAgentChatExperienceEnabled: true });

    render(<AssistantProvider />);

    expect(mockUseFindPromptContexts).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ isAssistantEnabled: false }),
      })
    );
  });

  it('does not fetch prompts without an enterprise license', () => {
    mockIsEnterprise.mockReturnValue(false);

    render(<AssistantProvider />);

    expect(mockUseFindPromptContexts).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ isAssistantEnabled: false }),
      })
    );
  });

  it('stores the fallback prompt contexts in Agent mode', () => {
    mockUseAgentBuilderAvailability.mockReturnValue({ isAgentChatExperienceEnabled: true });

    render(<AssistantProvider />);

    expect(setPromptContext).toHaveBeenCalledWith(fallbackPromptContexts);
  });

  it('stores the fetched prompt contexts once they replace the fallback', () => {
    const { rerender } = render(<AssistantProvider />);
    expect(setPromptContext).toHaveBeenLastCalledWith(fallbackPromptContexts);

    mockUseFindPromptContexts.mockReturnValue(fetchedPromptContexts);
    rerender(<AssistantProvider />);

    expect(setPromptContext).toHaveBeenLastCalledWith(fetchedPromptContexts);
  });
});
