/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import type { KnowledgeNode } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';

export type AskIntent = 'update' | 'corroborate';

export const buildAskMessage = (node: KnowledgeNode, intent: AskIntent): string => {
  const kind = getKindSingularLabel(node.kind).toLowerCase();
  return intent === 'corroborate'
    ? i18n.translate('xpack.nightshift.knowledge.ask.corroborateMessage', {
        defaultMessage:
          'Check what the Nightshift wiki says about the {kind} "{name}" against the evidence you can find, and corroborate or correct it.',
        values: { kind, name: node.label },
      })
    : i18n.translate('xpack.nightshift.knowledge.ask.updateMessage', {
        defaultMessage: 'Update the Nightshift wiki for the {kind} "{name}": ',
        values: { kind, name: node.label },
      });
};

/**
 * Opens the Nightshift agent with a draft message about one piece of knowledge, so people change
 * the wiki by telling the agent what is wrong. Undefined when Agent Builder is not available.
 */
export const useAskNightshift = () => {
  const { agentBuilder } = useKibana().services;
  const ask = useCallback(
    (node: KnowledgeNode, intent: AskIntent = 'update') =>
      agentBuilder?.openChat({
        newConversation: true,
        agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
        autoSendInitialMessage: false,
        initialMessage: buildAskMessage(node, intent),
      }),
    [agentBuilder]
  );
  return agentBuilder ? ask : undefined;
};

/** Opens the Nightshift agent with any drafted message, for suggestions that are not one entry. */
export const useAskNightshiftMessage = () => {
  const { agentBuilder } = useKibana().services;
  const ask = useCallback(
    (message: string) =>
      agentBuilder?.openChat({
        newConversation: true,
        agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
        autoSendInitialMessage: false,
        initialMessage: message,
      }),
    [agentBuilder]
  );
  return agentBuilder ? ask : undefined;
};
