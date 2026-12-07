/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import {
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useFlyoutApi } from '../../../../../flyout_v2/use_flyout_api';
import {
  getPolicy,
  type AiPolicyId,
} from '../../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { AI_SECURITY_SCOPE_ID } from '../../constants';
import { usePolicies, usePolicyFindings } from '../../hooks/use_policies';
import { useSessionById } from '../../hooks/use_scoped_sessions';
import { findSessionOfFinding } from '../../sessions/policy_finding_counts';
import { getAgentDisplayName } from '../../utils';
import { PolicyFindingFlyout } from '../finding_flyout';
import { PolicyMetadata } from '../policy_metadata';
import * as i18n from '../translations';
import { ApprovedValues } from './approved_values';
import { FindingsList } from './findings_list';
import { PolicyRevisions } from './policy_revisions';

export interface AiPolicyFlyoutProps {
  policyId: AiPolicyId;
  revision?: number;
}

export const AiPolicyFlyout = ({ policyId, revision }: AiPolicyFlyoutProps) => {
  const definition = getPolicy(policyId);
  const { policies, isLoading, isError, publish } = usePolicies();
  const findings = usePolicyFindings();
  const state = policies?.find((policy) => policy.policyId === policyId);
  const [openingFinding, setOpeningFinding] = useState<PolicyFinding>();
  const [standaloneFinding, setStandaloneFinding] = useState<PolicyFinding>();
  const lookupId = openingFinding?.conversationId ?? openingFinding?.processEntityId ?? '';
  const session = useSessionById(lookupId);
  const { openAiAgentSessionFlyoutAsChild } = useFlyoutApi();
  const { data: sessionData, isSuccess: sessionRead, isError: sessionError } = session;

  useEffect(() => {
    if (!openingFinding || (lookupId && !sessionRead && !sessionError)) return;
    const candidate = sessionData?.record;
    const record = findSessionOfFinding(openingFinding, candidate ? [candidate] : []);
    setOpeningFinding(undefined);
    if (record) {
      openAiAgentSessionFlyoutAsChild({
        sessionId: record.id,
        entityName: getAgentDisplayName(record.agentName),
        scopeId: AI_SECURITY_SCOPE_ID,
        actionKey: openingFinding.actionKey,
        initialFinding: openingFinding,
      });
    } else {
      setStandaloneFinding(openingFinding);
    }
  }, [
    openingFinding,
    lookupId,
    sessionRead,
    sessionError,
    sessionData,
    openAiAgentSessionFlyoutAsChild,
  ]);

  if (isLoading) {
    return (
      <EuiFlyoutBody>
        <EuiLoadingSpinner size="l" />
      </EuiFlyoutBody>
    );
  }
  if (isError || !definition || !state?.rule) {
    return (
      <EuiFlyoutBody>
        <KbnDangerCallout announceOnMount title={i18n.LOAD_ERROR} />
      </EuiFlyoutBody>
    );
  }
  const { rule } = state;
  return (
    <>
      <EuiFlyoutHeader hasBorder data-test-subj="aiSecurityPolicyFlyout">
        <EuiTitle size="s">
          <h2>{definition.name}</h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="s" color="subdued">
          {definition.purpose}
        </EuiText>
        <EuiSpacer size="s" />
        <PolicyMetadata definition={definition} rule={rule} showState />
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <ApprovedValues
          definition={definition}
          state={state}
          publish={(approved) => publish.mutateAsync({ policyId, approved })}
          publishing={publish.isLoading}
          publishError={publish.isError}
        />
        <EuiSpacer size="l" />
        <PolicyRevisions
          policyId={policyId}
          initialRevision={revision}
          rule={rule}
          approved={state.approved}
        />
        <EuiSpacer size="l" />
        <section>
          <EuiTitle size="xs">
            <h3>{i18n.FINDINGS_TITLE}</h3>
          </EuiTitle>
          <EuiSpacer size="s" />
          {findings.isLoading ? (
            <EuiLoadingSpinner size="m" />
          ) : findings.isError ? (
            <KbnDangerCallout announceOnMount title={i18n.FINDINGS_LOAD_ERROR} />
          ) : (
            <FindingsList
              findings={(findings.data?.findings ?? []).filter(
                (finding) => finding.policyId === policyId
              )}
              onOpenFinding={setOpeningFinding}
              opening={!!openingFinding}
            />
          )}
        </section>
        {standaloneFinding && (
          <PolicyFindingFlyout
            finding={standaloneFinding}
            onClose={() => setStandaloneFinding(undefined)}
          />
        )}
      </EuiFlyoutBody>
    </>
  );
};
