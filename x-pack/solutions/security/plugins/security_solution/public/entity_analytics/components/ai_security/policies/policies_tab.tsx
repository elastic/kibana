/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  getPolicy,
  type AiPolicyDefinition,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { usePolicies, usePolicyCoverage, usePolicyFindings } from '../hooks/use_policies';
import { useOpenPolicy } from './policy_focus';
import type { PolicyState } from './policies_api';
import { PolicyMetadata } from './policy_metadata';
import { PolicyWatchlistLine } from './policy_watchlist_line';
import { policyConditionSummary } from './policy_condition';
import { POLICIES_TEST_IDS } from './test_ids';
import * as i18n from './translations';

export { POLICIES_TEST_IDS } from './test_ids';

const PolicyRow = ({
  definition,
  state,
  findings,
  couldNotEvaluate,
  onOpen,
  toggle,
  toggling,
}: {
  definition: AiPolicyDefinition;
  state: PolicyState;
  findings: readonly PolicyFinding[];
  couldNotEvaluate: number | undefined;
  onOpen: () => void;
  toggle: (enabled: boolean) => void;
  toggling: boolean;
}) => {
  const { rule } = state;
  const matching = findings.filter(({ stillMatches }) => stillMatches).length;
  return (
    <li data-test-subj={POLICIES_TEST_IDS.row(definition.id)}>
      <EuiFlexGroup gutterSize="m" alignItems="baseline" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>
              <EuiLink onClick={onOpen}>{definition.name}</EuiLink>
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            label={rule?.enabled ? i18n.POLICY_ON : i18n.POLICY_OFF}
            checked={!!rule?.enabled}
            disabled={!rule || toggling}
            onChange={(event) => toggle(event.target.checked)}
            data-test-subj={POLICIES_TEST_IDS.toggle(definition.id)}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        {policyConditionSummary(definition)}
      </EuiText>
      <EuiSpacer size="xs" />
      <PolicyMetadata definition={definition} rule={rule}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {state.lastRun
              ? i18n.LAST_RAN(new Date(state.lastRun.at).toLocaleString())
              : i18n.NEVER_RAN}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" data-test-subj={`aiSecurityPolicyFindings-${definition.id}`}>
            <strong>{i18n.FINDINGS_NOW(matching)}</strong>
            {` · ${i18n.FINDINGS_RECOVERED(findings.length - matching)}`}
          </EuiText>
        </EuiFlexItem>
        {!!couldNotEvaluate && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={i18n.COULD_NOT_EVALUATE_WHY}>
              <EuiText
                size="xs"
                color="subdued"
                tabIndex={0}
                data-test-subj={`aiSecurityPolicyUnevaluable-${definition.id}`}
              >
                {i18n.COULD_NOT_EVALUATE(couldNotEvaluate)}
              </EuiText>
            </EuiToolTip>
          </EuiFlexItem>
        )}
      </PolicyMetadata>
    </li>
  );
};

/** The Policies tab: each policy with its revision, last run, findings and what it couldn't evaluate. */
export const PoliciesTab = () => {
  const openPolicy = useOpenPolicy();
  const { euiTheme } = useEuiTheme();
  const { policies, isLoading, isError, setUp, toggle } = usePolicies();
  const findings = usePolicyFindings();
  const coverage = usePolicyCoverage(policies);
  if (isLoading) return <EuiLoadingSpinner size="l" />;
  if (isError || !policies) return <KbnDangerCallout announceOnMount title={i18n.LOAD_ERROR} />;
  if (policies.some(({ rule }) => !rule)) {
    return (
      <EuiEmptyPrompt
        iconType="shield"
        title={<h2>{i18n.SET_UP_TITLE}</h2>}
        body={<p>{i18n.SET_UP_BODY}</p>}
        actions={
          <EuiButton
            fill
            isLoading={setUp.isLoading}
            onClick={() => setUp.mutate()}
            data-test-subj="aiSecurityPoliciesSetUp"
          >
            {i18n.SET_UP_BUTTON}
          </EuiButton>
        }
      />
    );
  }
  return (
    <div data-test-subj={POLICIES_TEST_IDS.tab}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="s">
            <h3>{i18n.POLICIES_TITLE}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={i18n.DETECT_ONLY_TOOLTIP}>
            <EuiBadge color="hollow" tabIndex={0}>
              {i18n.DETECT_ONLY}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        {i18n.POLICIES_DESCRIPTION}
      </EuiText>
      <PolicyWatchlistLine />
      <EuiSpacer size="m" />
      <EuiPanel hasBorder paddingSize="none">
        <ul
          css={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            '& > li': { padding: `${euiTheme.size.s} ${euiTheme.size.m}` },
            '& > li:not(:last-child)': { borderBottom: euiTheme.border.thin },
          }}
        >
          {policies.map((state) => {
            const definition = getPolicy(state.policyId);
            if (!definition) return null;
            return (
              <PolicyRow
                key={state.policyId}
                definition={definition}
                state={state}
                findings={(findings.data?.findings ?? []).filter(
                  ({ policyId }) => policyId === state.policyId
                )}
                couldNotEvaluate={coverage.data?.[state.policyId]?.counts.cannot_evaluate}
                onOpen={() => openPolicy({ policyId: state.policyId })}
                toggle={(enabled) => toggle.mutate({ policyId: state.policyId, enabled })}
                toggling={toggle.isLoading}
              />
            );
          })}
        </ul>
      </EuiPanel>
    </div>
  );
};
