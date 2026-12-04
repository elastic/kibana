/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useState } from 'react';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { PolicyFindingBadge } from '../../../../entity_analytics/components/ai_security/components/agent_status_badges';
import { useAiAgentSession } from '../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import type { AgentIdentity } from '../../../../entity_analytics/components/ai_security/types';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';
import { getSessionKindTitle } from '../../../../entity_analytics/components/ai_security/session_view/session_kind_labels';
import { SingleSession } from '../../../../entity_analytics/components/ai_security/session_view/agent_activity';
import { SessionMap } from '../../../../entity_analytics/components/ai_security/session_view/session_map';
import {
  ActionsExplorer,
  type SessionSelection,
} from '../../../../entity_analytics/components/ai_security/session_view/actions_explorer';

export const AI_AGENT_SESSION_TEST_IDS = {
  root: 'aiAgentSessionFlyout',
  notFound: 'aiAgentSessionFlyoutNotFound',
  partial: 'aiAgentSessionFlyoutPartial',
} as const;

const PROMPT = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.prompt', {
  defaultMessage: 'First prompt:',
});
const NOT_FOUND = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.notFound', {
  defaultMessage: 'Session could not be confirmed from the records read.',
});
const PARTIAL = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.partial', {
  defaultMessage: 'Some source records could not be read. Results and counts may be incomplete.',
});
const FULL_TIMELINE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAgentSession.fullTimeline',
  {
    defaultMessage: 'Full timeline, with prompts and every process',
  }
);
const LOAD_ERROR = i18n.translate('xpack.securitySolution.flyout.entity.aiAgentSession.error', {
  defaultMessage: 'The session could not be loaded',
});

export interface AiAgentSessionProps {
  /** The session's summary ID: the tool and the vendor's session ID, or the tool and the launch's process. */
  sessionId: string;
  /** The action to open on, by the key the policies use: a finding or an alert names it. */
  actionKey?: string;
  /** Select the action a Security alert fired on, when the alert is the way in. */
  alertId?: string;
  /** Display name, used in the flyout history title. */
  entityName?: string;
  scopeId: string;
}

/**
 * One session on its own, with its header from the summary and its timeline from the source events.
 * It needs no agent and no account, so a session the vendor sent with no account opens here.
 */
export const AiAgentSession: FC<AiAgentSessionProps> = memo(function AiAgentSession({
  sessionId,
  actionKey,
  alertId,
}) {
  const { data, record, state, notFound, partial } = useAiAgentSession(sessionId);
  // The map and the actions share one selection. A finding opens it on the action it names.
  const [selection, setSelection] = useState<SessionSelection>({ actionKey });
  // The count the action list gives, so the header and the list agree.
  const [findingCount, setFindingCount] = useState(0);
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
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiTitle size="s">
              <h2>{`${getSessionKindTitle(record.kind)} · ${getAgentDisplayName(
                record.agentName
              )}`}</h2>
            </EuiTitle>
          </EuiFlexItem>
          {findingCount > 0 && (
            <EuiFlexItem grow={false}>
              <PolicyFindingBadge
                count={findingCount}
                data-test-subj="aiAgentSessionPolicyFinding"
              />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {partial && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"
              title={PARTIAL}
              data-test-subj={AI_AGENT_SESSION_TEST_IDS.partial}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <ActionsExplorer
          agent={identity}
          sessions={data}
          record={record}
          selection={selection}
          onSelect={setSelection}
          requestedActionKey={actionKey}
          onCountFindings={setFindingCount}
          initialAlertId={alertId}
        />
        <EuiSpacer size="m" />
        <SessionMap
          session={record}
          selectedTool={selection.tool}
          onSelectTool={(tool) => setSelection({ tool, fromMap: true })}
        />
        <EuiSpacer size="m" />
        {record.firstPrompt && (
          <>
            <EuiText size="s" data-test-subj="aiSessionPrompt">
              <strong>{PROMPT}</strong> {record.firstPrompt}
            </EuiText>
            <EuiSpacer size="m" />
          </>
        )}
        {/* The full timeline is built on Elastic Defend's processes, so a session no process source saw has none. */}
        {(record.processEntityId || record.hostId) && (
          <>
            <EuiSpacer size="m" />
            <EuiAccordion
              id="aiSessionTimeline"
              buttonContent={FULL_TIMELINE}
              data-test-subj="aiSessionTimeline"
            >
              <EuiSpacer size="s" />
              <SingleSession agent={identity} sessions={data} />
            </EuiAccordion>
          </>
        )}
      </EuiFlyoutBody>
    </>
  );
});
