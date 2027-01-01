/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useKibana } from '../../../common/lib/kibana';
import { useAgentBuilderAvailability } from '../../../agent_builder/hooks/use_agent_builder_availability';

interface UseOpenAgentChatParams {
  prompt: string;
  autoSend?: boolean;
}

/** Opens an Agent Builder chat with a prompt, when the user can use Agent Builder. */
export const useOpenAgentChat = ({
  prompt,
  autoSend = false,
}: UseOpenAgentChatParams): { isAvailable: boolean; open: () => void } => {
  const { agentBuilder } = useKibana().services;
  const { isAgentBuilderEnabled, hasValidAgentBuilderLicense } = useAgentBuilderAvailability();

  const open = useCallback(() => {
    agentBuilder?.openChat({
      newConversation: true,
      initialMessage: prompt,
      autoSendInitialMessage: autoSend,
      sessionTag: 'security',
    });
  }, [agentBuilder, prompt, autoSend]);

  return {
    isAvailable: isAgentBuilderEnabled && hasValidAgentBuilderLicense && agentBuilder != null,
    open,
  };
};
