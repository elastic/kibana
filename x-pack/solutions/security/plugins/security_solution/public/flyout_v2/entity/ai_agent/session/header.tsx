/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { SecurityPageName } from '@kbn/security-solution-navigation';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { SESSION_KIND_COUNT } from '../../../../entity_analytics/components/ai_security/translations';
import type { AgentContext } from './agent_context';
import { useKibana } from '../../../../common/lib/kibana';
import {
  buildAgentGroups,
  getSessionGroup,
} from '../../../../entity_analytics/components/ai_security/sessions/agent_groups';
import {
  buildPageUrl,
  DEFAULT_ACTIVITY_SORT,
} from '../../../../entity_analytics/components/ai_security/activity/activity_scope';
import { usePolicyFindings } from '../../../../entity_analytics/components/ai_security/hooks/use_policies';
import type { ReviewAlert } from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { getAgentFlyoutTitle } from '../../../../entity_analytics/components/ai_security/components/ai_agents_table';
import { useFlyoutApi } from '../../../use_flyout_api';
import { FlyoutHeaderBlock } from '../../../shared/components/flyout_header_block';
import type {
  AgentSession,
  RunAlertRecord,
} from '../../../../entity_analytics/components/ai_security/activity/types';
import {
  getRequesterKey,
  useRequesterPeople,
} from '../../../../entity_analytics/components/ai_security/hooks/use_requester_people';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import {
  formatSessionDuration,
  getLaunchLabel,
} from '../../../../entity_analytics/components/ai_security/session_view/session_labels';
import * as t from '../../../../entity_analytics/components/ai_security/session_view/conversation_translations';
import { getSessionKindTitle } from '../../../../entity_analytics/components/ai_security/session_view/session_kind_labels';
import { returnToTrigger } from '../../../../entity_analytics/components/ai_security/session_view/return_to_trigger';
import { getAgentDisplayName } from '../../../../entity_analytics/components/ai_security/utils';

export const ConversationHeader = ({
  record,
  session,
  scopeId,
  alerts,
  fromAsset,
  context,
  onStep,
}: {
  record: SessionRecord;
  session: AgentSession;
  scopeId: string;
  /** The alerts the session read returned, for the asset the Agent block opens. */
  alerts?: readonly RunAlertRecord[];
  /** Set when the asset flyout opened this conversation: the Agent block then goes back to it. */
  fromAsset?: { readonly key: string; readonly goBack: () => void };
  /** Step to another of the agent's sessions. It replaces the conversation shown and adds nothing to Back. */
  onStep?: (sessionId: string) => void;
  /** Where this session sits among the agent's sessions. The flyout reads it once and keeps it as the person steps. */
  context?: AgentContext;
}) => {
  const {
    id,
    agentName,
    requesterEmail,
    requesterAuthenticated,
    hostId,
    hostName,
    userName,
    start,
    end,
  } = record;
  const { openHostFlyoutAsChild, openUserFlyoutAsChild, openAiAssetFlyout } = useFlyoutApi();
  const { application } = useKibana().services;
  const findings = usePolicyFindings();
  const accounts = useMemo(
    () => (requesterEmail ? [{ toolName: agentName, accountEmail: requesterEmail }] : []),
    [agentName, requesterEmail]
  );
  const people = useRequesterPeople(accounts);
  const account = requesterEmail
    ? people.data?.byAccount.get(getRequesterKey(agentName, requesterEmail))
    : undefined;
  const person = account?.person;
  const accountEntityId = account?.accountEntityId;
  const host = hostName ?? hostId;
  const openUser = (trigger: HTMLElement, props: Parameters<typeof openUserFlyoutAsChild>[0]) =>
    returnToTrigger(openUserFlyoutAsChild(props, { useMainHistory: true }), trigger);
  const openHost = (trigger: HTMLElement, props: Parameters<typeof openHostFlyoutAsChild>[0]) =>
    returnToTrigger(openHostFlyoutAsChild(props, { useMainHistory: true }), trigger);
  const launch =
    session.launchMode && session.launchMode !== 'unknown' ? getLaunchLabel(session) : undefined;
  const { euiTheme } = useEuiTheme();
  // The asset this session belongs to, which needs no read: the same grouping the inventory uses, from the session alone.
  const group = getSessionGroup(record);
  const agentName2 = getAgentDisplayName(agentName);
  const openAgent = (trigger: HTMLElement) => {
    if (!group) return;
    if (fromAsset && fromAsset.key === group.key) {
      // The conversation was opened from this asset: go back to it and don't stack a second copy.
      fromAsset.goBack();
      return;
    }
    const [row] = buildAgentGroups([record], new Map());
    returnToTrigger(
      openAiAssetFlyout({
        row: { ...row, person, personRisk: account?.personRisk, accountEntityId },
        title: getAgentFlyoutTitle({ ...row, person }),
        storeInstalled: people.data?.installed === true,
        alertsUnavailable: findings.isError,
        alerts: (alerts ?? []) as readonly ReviewAlert[],
        findings: findings.data?.findings ?? [],
        onViewActivity: () =>
          application.navigateToApp('securitySolutionUI', {
            deepLinkId: SecurityPageName.aiSecurity,
            path: buildPageUrl('', {
              tab: 'sessions',
              scope: { assetKey: group.key },
              sort: DEFAULT_ACTIVITY_SORT,
            }),
          }),
      }),
      trigger
    );
  };
  const fields = [
    // The agent leads: it is what the conversation is a conversation of, and its asset has the rest.
    ...(group
      ? [
          {
            title: t.AGENT,
            description: (
              <EuiLink
                onClick={(event: React.MouseEvent<HTMLElement>) => openAgent(event.currentTarget)}
                aria-label={t.AGENT_OPEN(agentName2)}
                data-test-subj="aiConversationAgentLink"
              >
                {agentName2}
              </EuiLink>
            ),
          },
        ]
      : []),
    {
      title: t.RECORDED_ACCOUNT,
      description: requesterEmail ? (
        <>
          {accountEntityId ? (
            <EuiLink
              onClick={(event: React.MouseEvent<HTMLElement>) =>
                openUser(event.currentTarget, {
                  userName: requesterEmail,
                  entityId: accountEntityId,
                  scopeId,
                })
              }
            >
              {requesterEmail}
            </EuiLink>
          ) : (
            requesterEmail
          )}
          <EuiText size="xs" color="subdued">
            {requesterAuthenticated === true ? t.AUTHENTICATED : t.AUTHENTICATION_UNVERIFIED}
          </EuiText>
        </>
      ) : (
        t.NOT_RECORDED
      ),
    },
    {
      title: t.RESOLVED_PERSON,
      description: person ? (
        <EuiLink
          onClick={(event: React.MouseEvent<HTMLElement>) =>
            openUser(event.currentTarget, {
              userName: person.name,
              entityId: person.entityId,
              mode: 'resolved',
              scopeId,
            })
          }
        >
          {person.name}
        </EuiLink>
      ) : people.isError ? (
        t.UNAVAILABLE
      ) : people.isLoading && requesterEmail ? (
        '…'
      ) : (
        t.UNRESOLVED
      ),
    },
    {
      title: t.HOST,
      description:
        hostId && host ? (
          <EuiLink
            onClick={(event: React.MouseEvent<HTMLElement>) =>
              openHost(event.currentTarget, {
                hostName: host,
                hit: buildDataTableRecord({
                  _id: id,
                  _index: '',
                  _source: { host: { id: hostId, name: hostName } },
                }),
                scopeId,
              })
            }
          >
            {host}
          </EuiLink>
        ) : (
          host ?? t.NOT_RECORDED
        ),
    },
    { title: t.LOCAL_ACCOUNT, description: userName ?? t.NOT_RECORDED },
  ];
  return (
    <>
      <EuiTitle size="s">
        <h2>{`${getSessionKindTitle(record.kind)} · ${getAgentDisplayName(agentName)}`}</h2>
      </EuiTitle>
      {start && (
        <EuiText size="xs" color="subdued">
          <PreferenceFormattedDate value={new Date(start)} />
          {[
            end && formatSessionDuration(Date.parse(end) - Date.parse(start)),
            launch,
            record.headless && t.HEADLESS,
            record.permissionPromptsOff && t.PROMPTS_OFF,
          ]
            .filter(Boolean)
            .map((value, index) => (
              <React.Fragment key={index}>
                {' · '}
                {value}
              </React.Fragment>
            ))}
        </EuiText>
      )}
      <EuiSpacer size="m" />
      <div css={{ containerType: 'inline-size' }}>
        <div
          data-test-subj="aiConversationHeaderFacts"
          css={{
            display: 'grid',
            gap: euiTheme.size.s,
            gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)',
            '@container (min-width: 36rem)': {
              gridTemplateColumns:
                fields.length === 5
                  ? 'minmax(0, 1.1fr) minmax(0, 1.7fr) minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1fr)'
                  : 'minmax(0, 2fr) minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1.15fr)',
            },
            '& > *': { minWidth: 0, overflowWrap: 'anywhere' },
          }}
        >
          {fields.map(({ title, description }) => (
            <FlyoutHeaderBlock key={title} title={<>{title}</>} hasBorder gutterSize="xs">
              <EuiText size="s">{description}</EuiText>
            </FlyoutHeaderBlock>
          ))}
        </div>
        {context && (
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            css={{ marginBlockStart: euiTheme.size.s }}
            data-test-subj="aiConversationAgentContext"
          >
            <EuiFlexItem grow={false}>
              <EuiToolTip content={t.PREVIOUS_SESSION} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="chevronSingleLeft"
                  size="s"
                  aria-label={t.PREVIOUS_SESSION}
                  isDisabled={!context.previousId || !onStep}
                  onClick={() => context.previousId && onStep?.(context.previousId)}
                  data-test-subj="aiConversationPrevious"
                />
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={t.NEXT_SESSION} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="chevronSingleRight"
                  size="s"
                  aria-label={t.NEXT_SESSION}
                  isDisabled={!context.nextId || !onStep}
                  onClick={() => context.nextId && onStep?.(context.nextId)}
                  data-test-subj="aiConversationNext"
                />
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem css={{ minWidth: 0 }}>
              <EuiText size="xs" color="subdued" data-test-subj="aiConversationAgentPosition">
                {getAgentDisplayName(agentName)}
                {' · '}
                {t.AGENT_POSITION(
                  context.position,
                  context.kind
                    ? SESSION_KIND_COUNT(context.kind, context.total)
                    : `${context.total}`
                )}
                {', '}
                {t.AGENT_EVIDENCE_COUNT(context.withEvidence, context.hereHasEvidence)}
                {context.partial && ` · ${t.AGENT_PARTIAL}`}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        )}
      </div>
    </>
  );
};
