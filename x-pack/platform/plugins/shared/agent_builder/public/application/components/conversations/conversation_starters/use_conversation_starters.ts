/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useIsMutating } from '@kbn/react-query';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import type { SolutionView } from '@kbn/spaces-plugin/common';
import { useAgentId } from '../../../hooks/use_conversation';
import { mutationKeys } from '../../../mutation_keys';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { DEFAULT_CONVERSATION_STARTERS } from './default_conversation_starters';
import type { ResolvedConversationStarters } from './resolve_conversation_starters';
import { resolveConversationStarters } from './resolve_conversation_starters';
import { getSolutionConversationStarters } from './solution_conversation_starters';

const NO_STARTERS: ResolvedConversationStarters = { starters: [], source: 'default' };

/** The starters to show for the default Elastic AI agent. */
export const useConversationStarters = ({
  solution,
}: {
  /** The solution of the current space, `undefined` while it is loading. */
  solution?: SolutionView;
} = {}) => {
  const agentId = useAgentId();
  const isCreatingConversation =
    useIsMutating({ mutationKey: mutationKeys.createConversation }) > 0;
  const { conversationStarters: appStarters } = useConversationContext();

  const isDefaultAgent = agentId === agentBuilderDefaultAgentId;
  const canShowBuiltInStarters = solution !== undefined;

  const { starters, source } = useMemo(
    () =>
      isDefaultAgent
        ? resolveConversationStarters({
            appStarters,
            solutionStarters: canShowBuiltInStarters
              ? getSolutionConversationStarters(solution)
              : undefined,
            defaultStarters: canShowBuiltInStarters ? DEFAULT_CONVERSATION_STARTERS : undefined,
          })
        : NO_STARTERS,
    [isDefaultAgent, appStarters, canShowBuiltInStarters, solution]
  );

  return {
    starters,
    source,
    isDisabled: isCreatingConversation,
  };
};
