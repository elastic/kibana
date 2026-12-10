/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import { i18n } from '@kbn/i18n';
import {
  NIGHTSHIFT_ASSISTANT_AGENT_ID,
  NIGHTSHIFT_INVESTIGATION_AGENT_ID,
} from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import type { KnowledgeNode } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';

// Whether the assistant is installed does not change in a session, so ask once per service.
const assistantLookups = new WeakMap<object, Promise<boolean>>();

/**
 * The skills and automation tools live only on the assistant, which hides the investigator from
 * users when it exists. Opens the assistant when it is installed, else the investigator.
 */
const useNightshiftAgentId = (): string => {
  const agents = useKibana().services.agentBuilder?.agents;
  const [hasAssistant, setHasAssistant] = useState(false);
  useEffect(() => {
    if (!agents?.get) return;
    let lookup = assistantLookups.get(agents);
    if (!lookup) {
      lookup = Promise.resolve()
        .then(() => agents.get(NIGHTSHIFT_ASSISTANT_AGENT_ID))
        .then(
          () => true,
          () => false
        );
      assistantLookups.set(agents, lookup);
    }
    let cancelled = false;
    void lookup.then((found) => {
      if (!cancelled) setHasAssistant(found);
    });
    return () => {
      cancelled = true;
    };
  }, [agents]);
  return hasAssistant ? NIGHTSHIFT_ASSISTANT_AGENT_ID : NIGHTSHIFT_INVESTIGATION_AGENT_ID;
};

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
  const agentId = useNightshiftAgentId();
  const ask = useCallback(
    (node: KnowledgeNode, intent: AskIntent = 'update') =>
      agentBuilder?.openChat({
        newConversation: true,
        agentId,
        autoSendInitialMessage: false,
        initialMessage: buildAskMessage(node, intent),
      }),
    [agentBuilder, agentId]
  );
  return agentBuilder ? ask : undefined;
};

/** Opens the Nightshift agent with any drafted message, for suggestions that are not one entry. */
export const useAskNightshiftMessage = () => {
  const { agentBuilder } = useKibana().services;
  const agentId = useNightshiftAgentId();
  const ask = useCallback(
    (message: string, { autoSend = false }: { autoSend?: boolean } = {}) =>
      agentBuilder?.openChat({
        newConversation: true,
        agentId,
        autoSendInitialMessage: autoSend,
        initialMessage: message,
      }),
    [agentBuilder, agentId]
  );
  return agentBuilder ? ask : undefined;
};
