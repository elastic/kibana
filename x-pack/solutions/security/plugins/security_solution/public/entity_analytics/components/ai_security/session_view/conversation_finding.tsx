/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiLoadingSpinner, EuiFlexGroup, EuiFlexItem, EuiLink, EuiSpacer } from '@elastic/eui';
import {
  getApprovedFromTags,
  getPolicy,
  normalisePolicyValue,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { PreferenceFormattedDate } from '../../../../common/components/formatted_date';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { usePolicyRevision } from '../hooks/use_policies';
import { getRequesterKey, useRequesterPeople } from '../hooks/use_requester_people';
import { DetectionLine } from './detection_line';
import { FindingRiskBadge } from '../policies/finding_risk_badge';
import { PolicyCondition } from '../policies/policy_condition';
import { returnToTrigger } from './return_to_trigger';
import type { ActionItem } from './action_model';
import * as t from './conversation_translations';

export const ConversationFinding = ({
  finding,
  action,
  onOpenFinding,
  onLocateAction,
}: {
  finding: PolicyFinding;
  action?: ActionItem;
  onOpenFinding?: (trigger: HTMLElement, finding: PolicyFinding) => void;
  onLocateAction?: (key: string) => void;
}) => {
  const { openAiPolicyFlyoutAsChild } = useFlyoutApi();
  const { policyId, latestRevision, revision, account, tool, source } = finding;
  const policy = getPolicy(policyId);
  const evaluatedRevision = latestRevision ?? revision;
  const snapshot = usePolicyRevision(policyId, evaluatedRevision);
  const matchInput = policy?.matchInputs[source];
  const fixedValue = matchInput && 'value' in matchInput ? matchInput.value : undefined;
  const toolName = source === 'claude_code' ? 'claude_code' : tool;
  const accounts = useMemo(
    () => (account && toolName ? [{ toolName, accountEmail: account }] : []),
    [account, toolName]
  );
  const people = useRequesterPeople(accounts);
  const person =
    account && toolName
      ? people.data?.byAccount.get(getRequesterKey(toolName, account))
      : undefined;
  const observedValue =
    policy?.valueKind === 'domain'
      ? finding.domain
      : fixedValue ?? (tool ? normalisePolicyValue('tool', tool) : undefined);
  const approved = snapshot.data ? getApprovedFromTags(snapshot.data.metadata.tags) : undefined;
  const openPolicy = (trigger: HTMLElement, version?: number) => {
    if (policy)
      returnToTrigger(
        openAiPolicyFlyoutAsChild({ policyId, revision: version, title: policy.name }),
        trigger
      );
  };
  return (
    <div css={{ overflowWrap: 'anywhere' }} data-test-subj="aiConversationFinding">
      <DetectionLine
        severity={policy?.severity}
        name={policy?.name ?? t.POLICY_FINDING}
        onOpen={onOpenFinding ? (trigger) => onOpenFinding(trigger, finding) : undefined}
        openLabel={t.OPEN_FINDING}
        linkTestSubj="aiConversationOpenFinding"
        meta={
          <>
            {/* What else can be reached from the finding, in grey: its revision and the policy as it is now. */}
            {policy && (
              <>
                <EuiLink
                  color="subdued"
                  onClick={(event: React.MouseEvent<HTMLElement>) =>
                    openPolicy(event.currentTarget, evaluatedRevision)
                  }
                >
                  {t.VIEW_REVISION(evaluatedRevision)}
                </EuiLink>
                {revision !== evaluatedRevision && (
                  <>
                    {' · '}
                    <EuiLink
                      color="subdued"
                      onClick={(event: React.MouseEvent<HTMLElement>) =>
                        openPolicy(event.currentTarget, revision)
                      }
                    >
                      {t.VIEW_FIRST_MATCH_REVISION(revision)}
                    </EuiLink>
                  </>
                )}
                {' · '}
                <EuiLink
                  color="subdued"
                  onClick={(event: React.MouseEvent<HTMLElement>) =>
                    openPolicy(event.currentTarget)
                  }
                >
                  {t.VIEW_CURRENT_POLICY}
                </EuiLink>
              </>
            )}
            {onLocateAction && (
              <>
                {' · '}
                {action ? (
                  <EuiLink color="subdued" onClick={() => onLocateAction(action.key)}>
                    <PreferenceFormattedDate value={new Date(action.time)} dateFormat="HH:mm:ss" />
                  </EuiLink>
                ) : (
                  t.ACTION_UNAVAILABLE
                )}
              </>
            )}
          </>
        }
      />
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
        <EuiFlexItem grow={false}>
          <FindingRiskBadge
            finding={finding}
            entityNames={[person?.person?.entityId, person?.accountEntityId]}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {policy && (
        <PolicyCondition
          definition={policy}
          approved={
            approved ? (
              approved.join(', ') || t.NONE
            ) : snapshot.isLoading ? (
              <EuiLoadingSpinner size="s" />
            ) : (
              t.REVISION_UNAVAILABLE
            )
          }
          observation={{ source, value: observedValue }}
        />
      )}
    </div>
  );
};
