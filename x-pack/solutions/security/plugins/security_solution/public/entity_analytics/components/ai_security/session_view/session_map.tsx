/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { useRequesterPeople, getRequesterKey } from '../hooks/use_requester_people';
import type { SessionRecord } from '../sessions/session_records';
import { getAgentDisplayName } from '../utils';
import { AI_SECURITY_SCOPE_ID } from '../constants';
import { MockBadge } from '../components/agent_status_badges';
import { getSessionKindTitle } from './session_kind_labels';

export const SESSION_MAP_TEST_ID = 'aiSessionMap';

const t = (id: string, defaultMessage: string) =>
  i18n.translate(`xpack.securitySolution.entityAnalytics.aiSecurity.sessionMap.${id}`, {
    defaultMessage,
  });

const ROLE = {
  authenticatedRequester: t('role.authenticatedRequester', 'Authenticated requester'),
  recordedAccount: t('role.recordedAccount', 'Recorded account · authentication unverified'),
  localAccount: t('role.localAccount', 'Local account'),
  executingServiceAccount: t('role.executingServiceAccount', 'Executing service account'),
  creator: t('role.creator', 'Creator'),
  machine: t('role.machine', 'Machine'),
  tool: t('role.tool', 'Tool used'),
};
const TITLE = t('title', 'Who, where and what');
const NO_TOOLS = t('noTools', 'No source named a tool for this session');
const OBSERVED_ONLY = t(
  'observedOnly',
  'Tools the agent ran. A tool in its definition that never ran is not shown: a configured tool is not a tool that ran.'
);
const SELECT_TOOL = (tool: string) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.sessionMap.selectTool', {
    defaultMessage: 'Select the first action that used {tool}',
    values: { tool },
  });
const OPEN_PERSON = t('openPerson', 'Open the person');
const OPEN_HOST = t('openHost', 'Open the host');
const OPEN_LOCAL = t('openLocal', 'Open the local account');

interface MapNode {
  readonly id: string;
  readonly role: string;
  readonly name: string;
  readonly onOpen?: () => void;
  readonly openLabel?: string;
}

const NodeCard = ({ node }: { node: MapNode }) => (
  <EuiPanel hasBorder paddingSize="s" data-test-subj={`aiSessionMapNode-${node.id}`}>
    <EuiText size="xs" color="subdued">
      {node.role}
    </EuiText>
    {node.onOpen ? (
      <EuiLink
        onClick={node.onOpen}
        aria-label={node.openLabel}
        data-test-subj={`aiSessionMapOpen-${node.id}`}
      >
        {node.name}
      </EuiLink>
    ) : (
      <EuiText size="s">
        <strong>{node.name}</strong>
      </EuiText>
    )}
  </EuiPanel>
);

const Row = ({ nodes }: { nodes: readonly MapNode[] }) => (
  <EuiFlexGroup gutterSize="s" responsive={false} wrap>
    {nodes.map((node) => (
      <EuiFlexItem key={node.id} grow={false}>
        <NodeCard node={node} />
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);

const Arrow = () => (
  <EuiFlexGroup justifyContent="flexStart" responsive={false} gutterSize="none">
    <EuiFlexItem grow={false} css={{ paddingLeft: 24 }}>
      <EuiIcon type="sortDown" color="subdued" aria-hidden={true} />
    </EuiFlexItem>
  </EuiFlexGroup>
);

/**
 * One session and the actors its own summary names, each with its role: who asked, who created the
 * agent, the machine or runtime, and the tools it used. Every link is one the summary states. Nothing
 * is joined from a name or a time, so another session of the same person or machine isn't drawn here.
 * With Entity Store on, the requester opens the person's flyout. The machine opens the host's and the
 * local account the user's, in both modes, since those flyouts show what the summaries hold.
 */
export const SessionMap = ({
  session,
  selectedTool,
  onSelectTool,
}: {
  session: SessionRecord;
  /** The tool of the selected action, marked on the map. */
  selectedTool?: string;
  /** Selecting a tool selects the first action that used it. */
  onSelectTool?: (tool: string) => void;
}) => {
  const { openUserFlyout, openHostFlyout } = useFlyoutApi();
  const accounts = useMemo(
    () =>
      session.requesterEmail
        ? [{ toolName: session.agentName, accountEmail: session.requesterEmail }]
        : [],
    [session.agentName, session.requesterEmail]
  );
  const people = useRequesterPeople(accounts);
  const stored = session.requesterEmail
    ? people.data?.byAccount.get(getRequesterKey(session.agentName, session.requesterEmail))
    : undefined;

  const who: MapNode[] = [
    ...(session.requesterEmail
      ? [
          {
            id: 'requester',
            role: session.requesterAuthenticated
              ? ROLE.authenticatedRequester
              : ROLE.recordedAccount,
            name: stored?.person?.name ?? session.requesterEmail,
            ...(stored && {
              onOpen: () =>
                openUserFlyout({
                  userName: stored.person?.name ?? session.requesterEmail ?? '',
                  entityId: stored.person?.entityId ?? stored.accountEntityId,
                  // The group view holds the person's risk, which comes from every account linked to them.
                  mode: 'resolved',
                  scopeId: AI_SECURITY_SCOPE_ID,
                }),
              openLabel: OPEN_PERSON,
            }),
          },
        ]
      : []),
    ...(session.creator ? [{ id: 'creator', role: ROLE.creator, name: session.creator }] : []),
  ];
  const where: MapNode[] = [
    ...(session.runtimeAccount
      ? [{ id: 'runtime', role: ROLE.executingServiceAccount, name: session.runtimeAccount }]
      : []),
    ...(session.hostId || session.hostName
      ? [
          {
            id: 'machine',
            role: ROLE.machine,
            name: session.hostName ?? session.hostId ?? '',
            // The host flyout opens with or without the store: its AI tools come from the summaries.
            ...{
              onOpen: () =>
                openHostFlyout({
                  hostName: session.hostName ?? session.hostId ?? '',
                  hit: buildDataTableRecord({
                    _id: session.id,
                    _index: '',
                    _source: { host: { id: session.hostId, name: session.hostName } },
                  }),
                  scopeId: AI_SECURITY_SCOPE_ID,
                }),
              openLabel: OPEN_HOST,
            },
          },
        ]
      : []),
    ...(session.userName
      ? [
          {
            id: 'local',
            role: ROLE.localAccount,
            name: session.userName,
            onOpen: () =>
              openUserFlyout({ userName: session.userName ?? '', scopeId: AI_SECURITY_SCOPE_ID }),
            openLabel: OPEN_LOCAL,
          },
        ]
      : []),
  ];
  const middle: MapNode[] = [
    {
      id: 'session',
      role: `${getSessionKindTitle(session.kind)} · ${getAgentDisplayName(session.agentName)}`,
      name: session.vendorSessionId ?? session.processEntityId ?? session.id,
    },
  ];
  const tools = session.toolNames ?? [];

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={SESSION_MAP_TEST_ID}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h4>{TITLE}</h4>
          </EuiTitle>
        </EuiFlexItem>
        {session.isMock && (
          <EuiFlexItem grow={false}>
            <MockBadge />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {who.length > 0 && (
        <>
          <Row nodes={who} />
          <Arrow />
        </>
      )}
      <Row nodes={middle} />
      {where.length > 0 && (
        <>
          <Arrow />
          <Row nodes={where} />
        </>
      )}
      <Arrow />
      <EuiFlexGroup gutterSize="xs" responsive={false} wrap alignItems="center">
        {tools.length > 0 ? (
          tools.map((tool) => (
            <EuiFlexItem key={tool} grow={false}>
              {onSelectTool ? (
                <EuiBadge
                  color={tool === selectedTool ? 'primary' : 'hollow'}
                  onClick={() => onSelectTool(tool)}
                  onClickAriaLabel={SELECT_TOOL(tool)}
                  aria-current={tool === selectedTool}
                  data-test-subj="aiSessionMapTool"
                >
                  {tool}
                </EuiBadge>
              ) : (
                <EuiBadge color="hollow" data-test-subj="aiSessionMapTool">
                  {tool}
                </EuiBadge>
              )}
            </EuiFlexItem>
          ))
        ) : (
          <EuiText size="xs" color="subdued" data-test-subj="aiSessionMapNoTools">
            {NO_TOOLS}
          </EuiText>
        )}
      </EuiFlexGroup>
      {session.agentName === 'agent_builder' && (
        <EuiText size="xs" color="subdued" data-test-subj="aiSessionMapObservedOnly">
          {OBSERVED_ONLY}
        </EuiText>
      )}
    </EuiPanel>
  );
};
