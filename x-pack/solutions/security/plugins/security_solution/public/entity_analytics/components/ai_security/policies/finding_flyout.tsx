/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import {
  getApprovedFromTags,
  getPolicy,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useFindingEvidence } from '../hooks/use_policies';
import * as i18n from './translations';

export const FINDING_FLYOUT_TEST_ID = 'aiSecurityFindingFlyout';

const when = (iso: string | undefined): string => (iso ? new Date(iso).toLocaleString() : '-');

const pickCommand = (source: Record<string, unknown> | undefined): string | undefined => {
  const read = (path: string): unknown =>
    path
      .split('.')
      .reduce<unknown>(
        (value, key) => (value as Record<string, unknown> | undefined)?.[key],
        source
      );
  const flat = (key: string): unknown => source?.[key];
  const candidates = [
    read('gen_ai.tool.call.arguments.command'),
    flat('gen_ai.tool.call.arguments.command'),
    read('claude_code.events.tool_parameters.full_command'),
    read('process.command_line'),
    flat('process.command_line'),
  ];
  return candidates.find((value): value is string => typeof value === 'string' && value !== '');
};

/**
 * One policy finding: the action, read from the source record the rule event names, and the policy
 * as it was at the revision that raised it, read from the engine's change history.
 */
export const PolicyFindingFlyout = ({
  finding,
  onClose,
}: {
  finding: PolicyFinding;
  onClose: () => void;
}) => {
  const policy = getPolicy(finding.policyId);
  const { record, revision } = useFindingEvidence(finding);
  const command = pickCommand(record.data?.source);
  const snapshot = revision.data?.snapshot;
  const approved = getApprovedFromTags(snapshot?.metadata.tags);
  return (
    <EuiFlyout
      size="m"
      onClose={onClose}
      data-test-subj={FINDING_FLYOUT_TEST_ID}
      aria-labelledby="aiSecurityFindingFlyoutTitle"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id="aiSecurityFindingFlyoutTitle">{i18n.FLYOUT_TITLE}</h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="s">{policy?.name}</EuiText>
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{i18n.REVISION(finding.revision)}</EuiBadge>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip content={i18n.NOT_IN_RISK_SCORE_WHY}>
              <EuiBadge color="default" tabIndex={0} data-test-subj="aiSecurityFindingNotInRisk">
                {i18n.NOT_IN_RISK_SCORE}
              </EuiBadge>
            </EuiToolTip>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{i18n.DETECT_ONLY}</EuiBadge>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiTitle size="xs">
          <h3>{i18n.FLYOUT_ACTION}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiDescriptionList
          type="column"
          compressed
          data-test-subj="aiSecurityFindingAction"
          listItems={[
            { title: 'Time', description: when(finding.time) },
            ...(finding.toolName ? [{ title: 'Tool', description: finding.toolName }] : []),
            ...(finding.tool ? [{ title: 'AI tool', description: finding.tool }] : []),
            {
              title: 'Outcome the tool reported',
              description: finding.outcome ?? i18n.OUTCOME_UNKNOWN,
            },
            ...(finding.account ? [{ title: 'Account', description: finding.account }] : []),
            ...(finding.hostName ? [{ title: 'Machine', description: finding.hostName }] : []),
            ...(finding.osUser ? [{ title: 'Local account', description: finding.osUser }] : []),
            ...(finding.conversationId
              ? [{ title: 'Conversation', description: finding.conversationId }]
              : []),
            ...(finding.callId ? [{ title: 'Call', description: finding.callId }] : []),
            ...(finding.sourceRef
              ? [
                  {
                    title: 'Source record',
                    description: `${finding.sourceRef.index} / ${finding.sourceRef.id}`,
                  },
                ]
              : []),
          ]}
        />
        {command && (
          <>
            <EuiSpacer size="s" />
            <EuiCodeBlock
              language="bash"
              fontSize="s"
              paddingSize="s"
              isCopyable
              data-test-subj="aiSecurityFindingCommand"
            >
              {command}
            </EuiCodeBlock>
          </>
        )}
        {record.isLoading && <EuiLoadingSpinner size="m" />}
        {record.data && !record.data.found && (
          <EuiText size="s" color="subdued" data-test-subj="aiSecurityFindingRecordMissing">
            {i18n.FLYOUT_RECORD_MISSING}
          </EuiText>
        )}
        <EuiSpacer size="s" />
        <EuiText size="xs" color="subdued">
          {i18n.FLYOUT_SEEN_MORE(finding.evaluations)}
        </EuiText>
        <EuiSpacer size="l" />
        <EuiTitle size="xs">
          <h3>{i18n.FLYOUT_REVISION}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        {revision.isLoading && <EuiLoadingSpinner size="m" />}
        {revision.data && !snapshot && (
          <EuiText size="s" color="subdued">
            {i18n.FLYOUT_SNAPSHOT_MISSING}
          </EuiText>
        )}
        {snapshot && (
          <>
            <EuiDescriptionList
              type="column"
              compressed
              data-test-subj="aiSecurityFindingRevision"
              listItems={[
                { title: 'Revision', description: String(snapshot.version) },
                {
                  title: policy?.valuesLabel ?? 'Approved',
                  description: approved.join(', ') || 'None',
                },
                {
                  title: 'Reads every',
                  description: `${snapshot.schedule.every}, back ${snapshot.schedule.lookback}`,
                },
                { title: 'Changed', description: when(snapshot.updated_at) },
              ]}
            />
            <EuiSpacer size="s" />
            <EuiCodeBlock
              language="esql"
              fontSize="s"
              paddingSize="s"
              overflowHeight={160}
              isCopyable
            >
              {`${snapshot.query.base}\n${snapshot.query.breach.segment}`}
            </EuiCodeBlock>
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
