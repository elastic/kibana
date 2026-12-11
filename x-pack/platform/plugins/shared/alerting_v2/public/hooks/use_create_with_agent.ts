/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { CREATE_WITH_AGENT_INITIAL_PROMPT } from '../constants';
import { useOpenAgentBuilderChat } from './use_open_agent_builder_chat';

/** Returns a callback that opens the Agent Builder side chat with the "create with agent" prompt. */
export const useCreateWithAgent = (
  initialMessage: string = CREATE_WITH_AGENT_INITIAL_PROMPT
): (() => void) => {
  const openAgentBuilderChat = useOpenAgentBuilderChat();

  return useCallback(() => {
    openAgentBuilderChat(initialMessage);
  }, [openAgentBuilderChat, initialMessage]);
};
