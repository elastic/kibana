/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo } from 'react';
import {
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useAiAgentSession } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import type { AgentIdentity } from '../../../../entity_analytics/components/ai_security/types';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';
import { SingleSession } from '../../../../entity_analytics/components/ai_security/session_view/agent_activity';
import { SessionMap } from '../../../../entity_analytics/components/ai_security/session_view/session_map';

export const AI_AGENT_SESSION_TEST_IDS = {
  root: 'aiAgentSessionFlyout',
  notFound: 'aiAgentSessionFlyoutNotFound',
} as const;

const TITLE = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.title', {
  defaultMessage: 'AI agent session',
});
const NOT_FOUND = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.notFound', {
  defaultMessage: 'This session is not in the last 30 days of session summaries.',
});
const LOAD_ERROR = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.error', {
  defaultMessage: 'The session could not be loaded',
});

export interface AiAgentSessionProps {
  /** The session's summary ID: the tool and the vendor's session ID, or the tool and the launch's process. */
  sessionId: string;
  /** Display name, used in the flyout history title. */
  entityName?: string;
  scopeId: string;
}

/**
 * One session on its own, with its header from the summary and its timeline from the source events.
 * It needs no agent and no account, so a session the vendor sent with no account opens here.
 */
export const AiAgentSession: FC<AiAgentSessionProps> = memo(function AiAgentSession({ sessionId }) {
  const { data, record, state, notFound } = useAiAgentSession(sessionId);
  if (state === 'loading') {
    return (
      <EuiFlyoutBody>
        <EuiSkeletonText lines={6} />
      </EuiFlyoutBody>
    );
  }
  if (state === 'error') {
    return (
      <EuiFlyoutBody>
        <KbnDangerCallout announceOnMount title={LOAD_ERROR} />
      </EuiFlyoutBody>
    );
  }
  if (!data || !record || notFound) {
    return (
      <EuiFlyoutBody>
        <EuiText size="s" data-test-subj={AI_AGENT_SESSION_TEST_IDS.notFound}>
          {NOT_FOUND}
        </EuiText>
      </EuiFlyoutBody>
    );
  }
  // There may be no agent. The identity here is only what the timeline's reads need: the tool, and the machine where there is one.
  const identity: AgentIdentity = {
    entityId: record.agentId ?? `session:${record.id}`,
    agentName: record.agentName,
    hostId: record.hostId ?? '',
    userName: record.userName ?? '',
  };
  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj={AI_AGENT_SESSION_TEST_IDS.root}>
        <EuiTitle size="s">
          <h2>{`${TITLE} · ${getAgentDisplayName(record.agentName)}`}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <SessionMap session={record} />
        <EuiSpacer size="m" />
        <SingleSession agent={identity} sessions={data} />
      </EuiFlyoutBody>
    </>
  );
});
