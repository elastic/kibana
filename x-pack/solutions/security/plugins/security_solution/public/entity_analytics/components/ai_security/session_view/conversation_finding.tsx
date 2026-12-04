/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiDescriptionList,
  EuiLoadingSpinner,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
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
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{policy?.name ?? t.POLICY_FINDING}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <FindingRiskBadge
            finding={finding}
            entityNames={[person?.person?.entityId, person?.accountEntityId]}
          />
        </EuiFlexItem>
        {policy && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{policy.severity}</EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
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
      <EuiDescriptionList
        compressed
        type="column"
        listItems={[{ title: t.EVALUATED_REVISION, description: String(evaluatedRevision) }]}
      />
      {onLocateAction && (
        <EuiText size="xs" color="subdued">
          {action ? (
            <EuiLink onClick={() => onLocateAction(action.key)}>
              <PreferenceFormattedDate value={new Date(action.time)} dateFormat="HH:mm:ss" />
            </EuiLink>
          ) : (
            t.ACTION_UNAVAILABLE
          )}
        </EuiText>
      )}
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        {onOpenFinding && (
          <EuiFlexItem grow={false}>
            <EuiLink
              onClick={(event: React.MouseEvent<HTMLElement>) =>
                onOpenFinding(event.currentTarget, finding)
              }
            >
              {t.OPEN_FINDING}
            </EuiLink>
          </EuiFlexItem>
        )}
        {policy && (
          <>
            <EuiFlexItem grow={false}>
              <EuiLink
                onClick={(event: React.MouseEvent<HTMLElement>) =>
                  openPolicy(event.currentTarget, evaluatedRevision)
                }
              >
                {t.VIEW_REVISION(evaluatedRevision)}
              </EuiLink>
            </EuiFlexItem>
            {revision !== evaluatedRevision && (
              <EuiFlexItem grow={false}>
                <EuiLink
                  onClick={(event: React.MouseEvent<HTMLElement>) =>
                    openPolicy(event.currentTarget, revision)
                  }
                >
                  {t.VIEW_FIRST_MATCH_REVISION(revision)}
                </EuiLink>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiLink
                onClick={(event: React.MouseEvent<HTMLElement>) => openPolicy(event.currentTarget)}
              >
                {t.VIEW_CURRENT_POLICY}
              </EuiLink>
            </EuiFlexItem>
          </>
        )}
      </EuiFlexGroup>
    </div>
  );
};
