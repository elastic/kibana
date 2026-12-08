/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useFindingContribution, useFindingInRiskScore } from '../hooks/use_ai_tools';
import * as i18n from './translations';

/**
 * The entity IDs a finding names, which a risk score is saved under: the vendor account as the store holds it
 * (`user:<email>@<tool>`, the email spelt as the source spelt it, since the store never changes its case) and the
 * machine (`host:<id>`). The person the account resolves to is added by the
 * caller that knows it.
 */
export const getFindingEntityIds = (
  finding: Partial<Pick<PolicyFinding, 'account' | 'tool' | 'hostId'>>
): string[] => [
  ...(finding.account ? [`user:${finding.account}@${finding.tool ?? 'claude_code'}`] : []),
  ...(finding.hostId ? [`host:${finding.hostId}`] : []),
];

/**
 * What counted of a finding: "No longer matches" when its latest evaluation was a recovery, "In latest risk
 * score" only when it is among the latest inputs of the score of an entity it names, "Not among the ten largest
 * inputs" when the score's saved list is full and the finding isn't in it, and "Not in risk score" otherwise.
 */
export const FindingRiskBadge = ({
  finding,
  entityNames,
}: {
  finding: Pick<PolicyFinding, 'ruleId' | 'groupHash' | 'stillMatches'> &
    Partial<Pick<PolicyFinding, 'account' | 'tool' | 'hostId'>>;
  /** More entities whose score to read, such as the person the account resolves to. */
  entityNames?: ReadonlyArray<string | undefined>;
}) => {
  const inScore = useFindingInRiskScore(finding, [
    ...getFindingEntityIds(finding),
    ...(entityNames ?? []),
  ]);
  if (!finding.stillMatches) {
    return (
      <EuiToolTip content={i18n.NO_LONGER_MATCHES_WHY}>
        <EuiBadge color="warning" tabIndex={0} data-test-subj="aiFindingNoLongerMatches">
          {i18n.NO_LONGER_MATCHES}
        </EuiBadge>
      </EuiToolTip>
    );
  }
  if (inScore.data === 'outside_saved_inputs') {
    return (
      <EuiToolTip content={i18n.OUTSIDE_SAVED_INPUTS_WHY}>
        <EuiBadge color="hollow" tabIndex={0} data-test-subj="aiFindingOutsideSavedInputs">
          {i18n.OUTSIDE_SAVED_INPUTS}
        </EuiBadge>
      </EuiToolTip>
    );
  }
  return inScore.data === 'in_score' ? (
    <EuiToolTip content={i18n.IN_RISK_SCORE_WHY}>
      <EuiBadge color="primary" tabIndex={0} data-test-subj="aiFindingInRiskScore">
        {i18n.IN_RISK_SCORE}
      </EuiBadge>
    </EuiToolTip>
  ) : (
    <EuiToolTip content={i18n.NOT_IN_RISK_SCORE_WHY}>
      <EuiBadge color="default" tabIndex={0} data-test-subj="aiFindingNotInRiskScore">
        {i18n.NOT_IN_RISK_SCORE}
      </EuiBadge>
    </EuiToolTip>
  );
};

/** What a finding added to the latest risk score, from its saved input. Nothing is shown for a finding outside the saved inputs. */
export const FindingContribution = ({
  finding,
  entityNames,
}: {
  finding: Pick<PolicyFinding, 'ruleId' | 'groupHash' | 'stillMatches'> &
    Partial<Pick<PolicyFinding, 'account' | 'tool' | 'hostId'>>;
  entityNames?: ReadonlyArray<string | undefined>;
}) => {
  const contribution = useFindingContribution(finding, [
    ...getFindingEntityIds(finding),
    ...(entityNames ?? []),
  ]);
  return contribution.data === undefined ? null : (
    <span data-test-subj="aiFindingContribution">
      {i18n.CONTRIBUTION_IN_LATEST_SCORE(contribution.data)}
    </span>
  );
};

/**
 * What counted of a finding, as the plain text under its name in a list of alerts and findings: "In latest risk score",
 * with its contribution when the saved input has one, or why it is not.
 */
export const FindingScoreLine = ({
  finding,
  entityNames,
}: {
  finding: Pick<PolicyFinding, 'ruleId' | 'groupHash' | 'stillMatches'> &
    Partial<Pick<PolicyFinding, 'account' | 'tool' | 'hostId'>>;
  entityNames?: ReadonlyArray<string | undefined>;
}) => {
  const names = [...getFindingEntityIds(finding), ...(entityNames ?? [])];
  const inScore = useFindingInRiskScore(finding, names);
  const contribution = useFindingContribution(finding, names);
  if (!finding.stillMatches || inScore.data === undefined) return null;
  return (
    <span data-test-subj="aiFindingScoreLine">
      {' · '}
      {inScore.data === 'in_score'
        ? i18n.IN_RISK_SCORE_WITH(contribution.data)
        : inScore.data === 'outside_saved_inputs'
        ? i18n.OUTSIDE_SAVED_INPUTS
        : i18n.NOT_IN_SCORE_INPUTS}
    </span>
  );
};
