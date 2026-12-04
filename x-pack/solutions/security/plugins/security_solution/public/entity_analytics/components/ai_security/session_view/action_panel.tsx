/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import {
  getApprovedFromTags,
  getPolicy,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useFindingEvidence } from '../hooks/use_policies';
import { useOpenPolicy } from '../policies/policy_focus';
import { FindingRiskBadge } from '../policies/finding_risk_badge';
import { useRequesterPeople, getRequesterKey } from '../hooks/use_requester_people';
import { esqlRecords } from '../hooks/esql';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { getEndpointProcessIndex } from '../constants';
import type { SessionRecord } from '../sessions/session_records';
import { getAgentDisplayName } from '../utils';
import { describeToolReport, type ActionItem } from './action_model';
import * as t from './action_translations';

export const ACTION_PANEL_TEST_ID = 'aiActionPanel';

/** The process exit code, read from the process's end event. Absent when Defend recorded no end event. */
const useProcessExitCode = (entityId: string | undefined) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: ['ai-agent-action-exit', spaceId, entityId],
    enabled: !!spaceId && !!entityId,
    queryFn: async ({ signal }): Promise<{ recorded: boolean; exitCode?: number }> => {
      const rows = await esqlRecords(
        data.search,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM ${getEndpointProcessIndex(spaceId ?? 'default')}`,
          `| WHERE process.entity_id == "${(entityId ?? '').replace(
            /"/g,
            '\\"'
          )}" AND MV_CONTAINS(event.action, "end")`,
          '| KEEP process.exit_code',
          '| LIMIT 1',
        ].join('\n'),
        'action_exit',
        signal
      );
      const code = rows[0]?.['process.exit_code'];
      return typeof code === 'number'
        ? { recorded: true, exitCode: code }
        : { recorded: rows.length > 0 };
    },
  });
};

/**
 * Why the analyst is here: the policy that matched, its severity, what it allowed at the revision that
 * raised the finding, and whether the finding counted. The two policy links sit on the same line.
 */
const PolicyFindingRow = ({
  finding,
  entityNames,
}: {
  finding: PolicyFinding;
  /** More entities whose latest risk score says whether the finding counted, such as the person. */
  entityNames: ReadonlyArray<string | undefined>;
}) => {
  const openPolicy = useOpenPolicy();
  const { revision } = useFindingEvidence(finding);
  const snapshot = revision.data?.snapshot;
  const policy = getPolicy(finding.policyId);
  const allowed = snapshot
    ? getApprovedFromTags(snapshot.metadata.tags).join(', ') || t.NONE
    : undefined;
  return (
    <div
      data-test-subj={`aiActionFinding-${finding.policyId}`}
      css={{ padding: '8px 0', borderTop: '1px solid rgba(105, 112, 125, 0.2)' }}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{policy?.name}</strong>
          </EuiText>
        </EuiFlexItem>
        {policy && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow" data-test-subj={`aiActionFindingSeverity-${finding.policyId}`}>
              {t.SEVERITY(policy.severity)}
            </EuiBadge>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <FindingRiskBadge finding={finding} entityNames={entityNames} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued">
        {allowed !== undefined
          ? t.REVISION_ALLOWED(finding.revision, allowed)
          : revision.isLoading
          ? ''
          : t.REVISION_MISSING}
      </EuiText>
      <EuiFlexGroup gutterSize="m" responsive={false} wrap css={{ paddingTop: 2 }}>
        <EuiFlexItem grow={false}>
          <EuiLink
            onClick={() => openPolicy({ policyId: finding.policyId, revision: finding.revision })}
            data-test-subj={`aiActionFindingRevision-${finding.policyId}`}
          >
            <EuiText size="xs">{t.REVISION(finding.revision)}</EuiText>
          </EuiLink>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink
            onClick={() => openPolicy({ policyId: finding.policyId })}
            data-test-subj={`aiActionFindingEditPolicy-${finding.policyId}`}
          >
            <EuiText size="xs">{t.EDIT_CURRENT_POLICY}</EuiText>
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};

/**
 * One action, read from the source records: what was asked, what the tool reported, the process exit
 * code, and the effect on the target, which no source records. Every finding on the action is here.
 */
export const ActionPanel = ({ item, session }: { item: ActionItem; session: SessionRecord }) => {
  const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();
  const exit = useProcessExitCode(item.processEvent?.entityId);
  const open = (ref: { index: string; id: string }) =>
    openDocumentFlyoutFromIndexAsChild({ documentId: ref.id, indexName: ref.index });
  // The person the account resolves to, whose score the finding counts in.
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
  const requesterRole = session.requesterAuthenticated ? t.ROLE_AUTHENTICATED : t.ROLE_RECORDED;
  // The recorded account and the person it resolves to are separate, labelled facts.
  const actors = [
    ...(session.requesterEmail ? [{ role: requesterRole, name: session.requesterEmail }] : []),
    ...(stored?.person ? [{ role: t.ROLE_RESOLVES_TO, name: stored.person.name }] : []),
    ...(session.creator ? [{ role: t.ROLE_CREATOR, name: session.creator }] : []),
    ...(session.runtimeAccount
      ? [{ role: t.ROLE_SERVICE_ACCOUNT, name: session.runtimeAccount }]
      : []),
    ...(session.userName ? [{ role: t.ROLE_LOCAL, name: session.userName }] : []),
    ...(session.hostName || session.hostId
      ? [{ role: t.ROLE_MACHINE, name: session.hostName ?? session.hostId ?? '' }]
      : []),
  ];
  const processExit = !item.processEvent
    ? t.NO_PROCESS
    : exit.isLoading
    ? '…'
    : exit.data?.exitCode !== undefined
    ? `${exit.data.exitCode}${item.processEvent.inferred ? t.INFERRED : ''}`
    : t.NOT_RECORDED;
  // A launch is titled for what ran and where, which the finding on it is about.
  const title =
    item.isLaunch && (session.hostName || session.hostId)
      ? t.LAUNCHED_ON(
          getAgentDisplayName(session.agentName),
          session.hostName ?? session.hostId ?? ''
        )
      : item.title;
  return (
    <div data-test-subj={ACTION_PANEL_TEST_ID}>
      <EuiTitle size="m">
        <h3 data-test-subj="aiActionTitle">{title}</h3>
      </EuiTitle>
      <EuiText size="xs" color="subdued">
        {[
          new Date(item.time).toLocaleString(),
          item.toolName ?? getAgentDisplayName(session.agentName),
          ...(item.isMock ? [t.MOCK] : []),
        ].join(' · ')}
      </EuiText>
      <EuiSpacer size="s" />
      {/* Why the analyst is here comes first: the policy and the alerts on this action. */}
      {item.policyFindings.length + item.alerts.length === 0 && (
        <EuiText size="xs" color="subdued">
          {t.NO_FINDINGS}
        </EuiText>
      )}
      {item.policyFindings.map((finding) => (
        <PolicyFindingRow
          key={`${finding.policyId}-${finding.actionKey}`}
          finding={finding}
          entityNames={[stored?.person?.entityId, stored?.accountEntityId]}
        />
      ))}
      {item.alerts.map((alert) => (
        <div
          key={alert.id}
          data-test-subj="aiActionAlert"
          css={{ padding: '8px 0', borderTop: '1px solid rgba(105, 112, 125, 0.2)' }}
        >
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <strong>{alert.ruleName}</strong>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">{t.SECURITY_ALERT}</EuiBadge>
            </EuiFlexItem>
            {alert.severity && (
              <EuiFlexItem grow={false}>
                <EuiBadge
                  color={
                    alert.severity === 'critical' || alert.severity === 'high'
                      ? 'danger'
                      : 'warning'
                  }
                >
                  {alert.severity}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          {item.kind === 'tool_call' && (
            <EuiText size="xs" color="subdued">
              {t.ALERT_ON_PROCESS}
            </EuiText>
          )}
        </div>
      ))}
      <EuiSpacer size="m" />
      {item.argumentsText && (
        <>
          <EuiText size="xs">
            <strong>{t.ARGUMENTS}</strong>
          </EuiText>
          <EuiCodeBlock
            language="bash"
            fontSize="s"
            paddingSize="m"
            whiteSpace="pre-wrap"
            isCopyable
          >
            {item.argumentsText}
          </EuiCodeBlock>
          <EuiSpacer size="m" />
        </>
      )}
      <EuiText size="xs">
        <strong>{t.OUTCOMES}</strong>
      </EuiText>
      <EuiDescriptionList
        type="column"
        compressed
        columnWidths={[1, 2]}
        data-test-subj="aiActionOutcomes"
        listItems={[
          {
            title: t.TOOL_REPORTED,
            description:
              item.kind === 'tool_call'
                ? `${describeToolReport(item.report)}${
                    item.report?.durationMs !== undefined ? ` · ${item.report.durationMs} ms` : ''
                  }`
                : t.NO_VENDOR_RECORD,
          },
          { title: t.PROCESS_EXIT, description: processExit },
          { title: t.TARGET_EFFECT, description: t.NOT_RECORDED },
        ]}
      />
      <EuiSpacer size="m" />
      <EuiText size="xs">
        <strong>{t.ACTORS}</strong>
      </EuiText>
      <EuiDescriptionList
        type="column"
        compressed
        columnWidths={[1, 2]}
        data-test-subj="aiActionActors"
        listItems={actors.map(({ role, name }) => ({ title: role, description: name }))}
      />
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        {item.sourceRecord && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="document"
              onClick={() => open(item.sourceRecord as never)}
              data-test-subj="aiActionOpenRecord"
            >
              {t.OPEN_SOURCE_RECORD}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        {item.processEvent && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="commandLine"
              onClick={() => open(item.processEvent as never)}
              data-test-subj="aiActionOpenProcess"
            >
              {item.processEvent.inferred ? t.OPEN_PROCESS_INFERRED : t.OPEN_PROCESS}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </div>
  );
};
