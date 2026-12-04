/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiDescriptionList,
  EuiFlexGrid,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { useFlyoutApi } from '../../../use_flyout_api';
import type { AgentSession } from '../../../../entity_analytics/components/ai_security/activity/types';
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
}: {
  record: SessionRecord;
  session: AgentSession;
  scopeId: string;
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
  const { openHostFlyoutAsChild, openUserFlyoutAsChild } = useFlyoutApi();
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
      <EuiSpacer size="s" />
      <EuiFlexGrid columns={2} gutterSize="s">
        <EuiFlexItem css={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <EuiDescriptionList
            compressed
            listItems={[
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
                      {requesterAuthenticated === true
                        ? t.AUTHENTICATED
                        : t.AUTHENTICATION_UNVERIFIED}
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
            ]}
          />
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <EuiDescriptionList
            compressed
            listItems={[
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
            ]}
          />
        </EuiFlexItem>
      </EuiFlexGrid>
    </>
  );
};
