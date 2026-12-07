/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useAiAgentSession } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import type { AgentIdentity } from '../../../../entity_analytics/components/ai_security/types';
import type { RunAlertRecord } from '../../../../entity_analytics/components/ai_security/activity/types';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { ActionsExplorer } from '../../../../entity_analytics/components/ai_security/session_view/actions_explorer';
import { ConversationAlert } from '../../../../entity_analytics/components/ai_security/session_view/conversation_alert';
import { ConversationFinding } from '../../../../entity_analytics/components/ai_security/session_view/conversation_finding';
import { FindingEvidence } from '../../../../entity_analytics/components/ai_security/policies/finding_flyout';
import * as t from '../../../../entity_analytics/components/ai_security/session_view/conversation_translations';
import { ConversationHeader } from './header';

export const AI_AGENT_SESSION_TEST_IDS = {
  root: 'aiAgentSessionFlyout',
  notFound: 'aiAgentSessionFlyoutNotFound',
  partial: 'aiAgentSessionFlyoutPartial',
} as const;

const NOT_FOUND = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.notFound', {
  defaultMessage: 'Session could not be confirmed from the records read.',
});
const LOAD_ERROR = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.error', {
  defaultMessage: 'The session could not be loaded',
});
const EXCERPT_LIMIT = 220;
const headerFactsStyles = css`
  @media (max-width: 767px), (max-height: 480px) {
    max-height: 40dvh;
    overflow-y: auto;
  }
`;

const FirstPrompt = ({ prompt }: { prompt?: string }) => {
  const [isExpanded, setExpanded] = useState(false);
  const id = useGeneratedHtmlId({ prefix: 'aiConversationPrompt' });
  const line = prompt?.split(/\r?\n/, 1)[0];
  const excerpt = line?.slice(0, EXCERPT_LIMIT);
  const canExpand = !!excerpt && excerpt.length < (prompt?.length ?? 0);
  return (
    <>
      <EuiTitle size="xs">
        <h3>{t.FIRST_PROMPT}</h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText
        size="s"
        id={id}
        css={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
        data-test-subj="aiSessionPrompt"
      >
        {prompt ? (isExpanded || !canExpand ? prompt : `${excerpt}…`) : t.NO_PROMPT}
      </EuiText>
      {canExpand && (
        <EuiButtonEmpty
          size="xs"
          onClick={() => setExpanded((previous) => !previous)}
          aria-expanded={isExpanded}
          aria-controls={id}
        >
          {isExpanded ? t.HIDE_PROMPT : t.SHOW_PROMPT}
        </EuiButtonEmpty>
      )}
      <EuiSpacer size="m" />
    </>
  );
};

export interface AiAgentSessionProps {
  /** The session's summary ID: the tool and the vendor's session ID, or the tool and the launch's process. */
  sessionId: string;
  actionKey?: string;
  alertId?: string;
  initialAlert?: RunAlertRecord;
  initialFinding?: PolicyFinding;
  /** Set when an asset flyout opened this conversation. The Agent block then goes back to that asset. */
  fromAsset?: { key: string; goBack: () => void };
  /** Display name, used in the flyout history title. */
  entityName?: string;
  scopeId: string;
}

export const AiAgentSession: FC<AiAgentSessionProps> = memo(function AiAgentSession({
  sessionId,
  actionKey,
  alertId,
  initialAlert,
  initialFinding,
  fromAsset,
  scopeId,
}) {
  const { data, record, state, notFound, partial } = useAiAgentSession(sessionId);
  if (state === 'loading') {
    return (
      <EuiFlyoutBody>
        <EuiSkeletonText lines={6} />
      </EuiFlyoutBody>
    );
  }
  if (!data || !record || notFound || state === 'error') {
    return (
      <EuiFlyoutBody>
        {state === 'error' ? (
          <KbnDangerCallout announceOnMount title={LOAD_ERROR} />
        ) : (
          <EuiText size="s" data-test-subj={AI_AGENT_SESSION_TEST_IDS.notFound}>
            {NOT_FOUND}
          </EuiText>
        )}
        {initialFinding && (
          <>
            <EuiSpacer size="m" />
            <ConversationFinding finding={initialFinding} />
            <EuiSpacer size="m" />
            <FindingEvidence finding={initialFinding} />
          </>
        )}
        {initialAlert && (
          <>
            <EuiSpacer size="m" />
            <ConversationAlert alert={initialAlert} showAssociation />
          </>
        )}
      </EuiFlyoutBody>
    );
  }
  const identity: AgentIdentity = {
    entityId: record.agentId ?? `session:${record.id}`,
    agentName: record.agentName,
    hostId: record.hostId ?? '',
    userName: record.userName ?? '',
  };
  return (
    <ActionsExplorer
      renderHeader={(tabs) => (
        <EuiFlyoutHeader data-test-subj={AI_AGENT_SESSION_TEST_IDS.root}>
          <div css={headerFactsStyles}>
            <ConversationHeader
              record={record}
              session={data.sessions[0]}
              scopeId={scopeId}
              alerts={data.alerts}
              fromAsset={fromAsset}
            />
          </div>
          {tabs}
        </EuiFlyoutHeader>
      )}
      key={JSON.stringify([
        sessionId,
        actionKey,
        initialFinding?.policyId,
        initialFinding?.actionKey,
        initialAlert?.id ?? alertId,
      ])}
      agent={identity}
      sessions={data}
      record={record}
      partial={partial}
      scopeId={scopeId}
      requestedActionKey={actionKey}
      initialAlertId={alertId}
      initialAlert={initialAlert}
      initialFinding={initialFinding}
      overviewIntro={
        <>
          {partial && (
            <>
              <KbnWarningCallout
                announceOnMount
                size="s"
                title={t.PARTIAL}
                data-test-subj={AI_AGENT_SESSION_TEST_IDS.partial}
              />
              <EuiSpacer size="m" />
            </>
          )}
          <FirstPrompt prompt={record.firstPrompt} />
        </>
      }
    />
  );
});
