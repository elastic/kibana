/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useKibana } from '../../../../common/lib/kibana';
import { useAgentBuilderAvailability } from '../../../../agent_builder/hooks/use_agent_builder_availability';
import { useCanModifyResolution } from '../../entity_resolution/hooks/use_can_modify_resolution';

const RESOLVE_ENTITIES_CHAT_PROMPT = `I want to resolve entities: link entities that refer to the same real-world user, host or service into one resolution group.

Before doing anything else, ask me how I'd like to start and wait for my answer. Don't search yet:
1. Investigate: look through my entities for likely duplicates and propose groups.
2. Name them: I tell you which entities to link, or which group to add an entity to.

If I choose 1, show me the groups you find and ask which ones to link. If I choose 2, find the entities I name, show me the group you would create or extend, and ask me to confirm. Only link after I confirm.`;

export const useResolveEntitiesInChat = (): { isAvailable: boolean; open: () => void } => {
  const { agentBuilder } = useKibana().services;
  const { isAgentBuilderEnabled, hasValidAgentBuilderLicense } = useAgentBuilderAvailability();
  const { canModify } = useCanModifyResolution();

  const open = useCallback(() => {
    agentBuilder?.openChat({
      newConversation: true,
      initialMessage: RESOLVE_ENTITIES_CHAT_PROMPT,
      autoSendInitialMessage: true,
      sessionTag: 'security',
    });
  }, [agentBuilder]);

  return {
    isAvailable:
      isAgentBuilderEnabled && hasValidAgentBuilderLicense && agentBuilder != null && canModify,
    open,
  };
};
