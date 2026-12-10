/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AppHeaderAction } from '../../components/app_header';
import { agentActionItems } from '../../chat/agent_action_items';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { MANAGE_CONTEXT_PROMPT } from '../ownership/ask_missing';
import { useAskNightshiftMessage } from './wiki/use_ask_nightshift';

/** The "Manage context" header action: drafts the prompt in the agent. Undefined without one. */
export const useGiveContextAction = (): AppHeaderAction => {
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  return {
    id: 'nightshiftKnowledgeGiveContext',
    label: i18n.translate('xpack.nightshift.knowledgePage.manageContext.label', {
      defaultMessage: 'Manage context',
    }),
    iconType: 'sparkles',
    testId: 'nightshiftKnowledgeGiveContext',
    items: agentActionItems({
      id: 'nightshiftKnowledgeGiveContext',
      message: MANAGE_CONTEXT_PROMPT,
      ask,
      copy,
      topic: 'wiki',
    }),
  };
};
