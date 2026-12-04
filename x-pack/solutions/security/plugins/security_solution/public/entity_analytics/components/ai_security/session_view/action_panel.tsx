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
  EuiToolTip,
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
import { requestPolicyFocus } from '../policies/policy_focus';
import { FindingRiskBadge } from '../policies/finding_risk_badge';
import { useRequesterPeople, getRequesterKey } from '../hooks/use_requester_people';
import { esqlRecords } from '../hooks/esql';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import { getEndpointProcessIndex } from '../constants';
import type { SessionRecord } from '../sessions/session_records';
import { getAgentDisplayName } from '../utils';
import { countOnAction, describeToolReport, type ActionItem } from './action_model';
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

const PolicyFindingRow = ({
  finding,
  entityNames,
}: {
  finding: PolicyFinding;
  /** The entities whose latest risk score says whether the finding counted: the person or account, and the machine. */
  entityNames: ReadonlyArray<string | undefined>;
}) => {
  const { revision } = useFindingEvidence(finding);
  const snapshot = revision.data?.snapshot;
  const policy = getPolicy(finding.policyId);
  return (
    <div data-test-subj={`aiActionFinding-${finding.policyId}`}>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{t.POLICY_FINDING}</EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={t.OPEN_REVISION}>
            <EuiBadge
              color="primary"
              onClick={() => requestPolicyFocus(finding.policyId, finding.revision)}
              onClickAriaLabel={t.OPEN_REVISION}
              data-test-subj={`aiActionFindingRevision-${finding.policyId}`}
            >
              {t.REVISION(finding.revision)}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <FindingRiskBadge finding={finding} entityNames={entityNames} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s">{policy?.name}</EuiText>
      <EuiText size="xs" color="subdued">
        {snapshot
          ? t.REVISION_VALUES(
              policy?.valuesLabel ?? '',
              getApprovedFromTags(snapshot.metadata.tags).join(', ') || t.NONE
            )
          : revision.isLoading
          ? ''
          : t.REVISION_MISSING}
      </EuiText>
      <EuiLink
        onClick={() => requestPolicyFocus(finding.policyId)}
        data-test-subj={`aiActionFindingEditPolicy-${finding.policyId}`}
      >
        <EuiText size="xs">{t.EDIT_CURRENT_POLICY}</EuiText>
      </EuiLink>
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
  const actors = [
    ...(session.requesterEmail ? [{ role: requesterRole, name: session.requesterEmail }] : []),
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
  return (
    <div data-test-subj={ACTION_PANEL_TEST_ID}>
      <EuiTitle size="s">
        <h3 data-test-subj="aiActionTitle">{item.title}</h3>
      </EuiTitle>
      <EuiText size="xs" color="subdued">
        {[
          new Date(item.time).toLocaleString(),
          item.toolName ?? getAgentDisplayName(session.agentName),
          ...(item.isMock ? [t.MOCK] : []),
        ].join(' · ')}
      </EuiText>
      <EuiSpacer size="s" />
      {item.argumentsText && (
        <>
          <EuiText size="xs">
            <strong>{t.ARGUMENTS}</strong>
          </EuiText>
          <EuiCodeBlock
            language="bash"
            fontSize="s"
            paddingSize="s"
            isCopyable
            overflowHeight={140}
          >
            {item.argumentsText}
          </EuiCodeBlock>
          <EuiSpacer size="s" />
        </>
      )}
      <EuiText size="xs">
        <strong>{t.OUTCOMES}</strong>
      </EuiText>
      <EuiDescriptionList
        type="column"
        compressed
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
      <EuiSpacer size="s" />
      <EuiText size="xs">
        <strong>{t.ACTORS}</strong>
      </EuiText>
      <EuiDescriptionList
        type="column"
        compressed
        data-test-subj="aiActionActors"
        listItems={actors.map(({ role, name }) => ({ title: role, description: name }))}
      />
      <EuiSpacer size="s" />
      <EuiText size="xs">
        <strong>{t.FINDINGS(countOnAction(item))}</strong>
      </EuiText>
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
        <div key={alert.id} data-test-subj="aiActionAlert">
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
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
          <EuiText size="s">{alert.ruleName}</EuiText>
          {item.kind === 'tool_call' && (
            <EuiText size="xs" color="subdued">
              {t.ALERT_ON_PROCESS}
            </EuiText>
          )}
        </div>
      ))}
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
