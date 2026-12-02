/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback } from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { TakeAction } from '../../shared/components/take_action';
import { useIsInSecurityApp } from '../../../../common/hooks/is_in_security_app';
import { useKibana } from '../../../../common/lib/kibana';
import { NewAgentBuilderAttachment } from '../../../../agent_builder/components/new_agent_builder_attachment';
import { ENTITY_PROMPT } from '../../../../agent_builder/components/prompts';
import type {
  AgentIdentity,
  AgentRow,
} from '../../../../entity_analytics/components/ai_security/types';
import { getAccountEmail } from '../../../../entity_analytics/components/ai_security/utils';
import { buildAgentEntityAttachment } from './chat_attachments';

const quoted = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * KQL for the agent's own events. An install has its three identity fields. One person's tool has
 * no host, so it is the tool and the account email, wherever the person ran it.
 */
export const buildAgentTimelineQuery = (identity: AgentIdentity): string =>
  identity.isAccountRow
    ? [
        `process.ai_agent.name: ${quoted(identity.agentName)}`,
        `process.ai_agent.email: ${quoted(getAccountEmail(identity.entityId))}`,
      ].join(' and ')
    : [
        `process.ai_agent.name: ${quoted(identity.agentName)}`,
        `host.id: ${quoted(identity.hostId)}`,
        `user.name: ${quoted(identity.userName)}`,
      ].join(' and ');

export interface FooterProps {
  readonly identity: AgentIdentity;
  readonly agent?: AgentRow;
}

/**
 * Footer for the AI agent flyout, as on hosts and users: "Add to chat" with the agent attached, and
 * Take action with "Investigate in Timeline".
 */
export const Footer = memo(({ identity, agent }: FooterProps) => {
  const isInSecurityApp = useIsInSecurityApp();
  const { agentBuilder } = useKibana().services;

  const onAddToChat = useCallback(() => {
    agentBuilder?.openChat({
      newConversation: true,
      initialMessage: ENTITY_PROMPT,
      attachments: [buildAgentEntityAttachment(identity, agent)],
      sessionTag: 'security',
    });
  }, [agentBuilder, agent, identity]);

  return (
    <EuiFlexGroup justifyContent="flexEnd" alignItems="center">
      <EuiFlexItem grow={false}>
        <NewAgentBuilderAttachment
          onClick={onAddToChat}
          iconType="addToChat"
          telemetry={{ pathway: 'entity_flyout', attachments: ['entity'] }}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <TakeAction isDisabled={!isInSecurityApp} kqlQuery={buildAgentTimelineQuery(identity)} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
});
Footer.displayName = 'Footer';
