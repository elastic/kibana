/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import {
  SUSPICIOUS_ACTIVITY_BADGE,
  SUSPICIOUS_ACTIVITY_BADGE_TOOLTIP,
  UNATTENDED_BADGE,
  UNATTENDED_BADGE_TOOLTIP,
  NOT_APPROVED_BADGE,
  NOT_APPROVED_BADGE_TOOLTIP,
  PERSONAL_ACCOUNT_BADGE,
  PERSONAL_ACCOUNT_BADGE_TOOLTIP,
  UNSANCTIONED_BADGE,
  UNSANCTIONED_BADGE_TOOLTIP,
  MOCK_BADGE,
  MOCK_BADGE_TOOLTIP,
  POLICY_FINDING_BADGE,
  POLICY_FINDING_BADGE_TOOLTIP,
  POLICY_FINDING_NAMED_COUNT,
  POLICY_FINDING_OPEN,
} from '../translations';

interface StatusBadgeProps {
  readonly 'data-test-subj'?: string;
}

/**
 * A status next to the agent's name: a plain outlined badge, so it reads as a status and carries no
 * colour of its own. The tooltip says what put it there.
 */
const AgentStatusBadge = ({
  label,
  tooltip,
  'data-test-subj': dataTestSubj,
}: StatusBadgeProps & { label: string; tooltip: string }) => (
  <EuiToolTip content={tooltip}>
    <EuiBadge color="hollow" tabIndex={0} data-test-subj={dataTestSubj}>
      {label}
    </EuiBadge>
  </EuiToolTip>
);

/** The install is on the Unsanctioned AI agents watchlist. */
export const UnsanctionedBadge = (props: StatusBadgeProps) => (
  <AgentStatusBadge label={UNSANCTIONED_BADGE} tooltip={UNSANCTIONED_BADGE_TOOLTIP} {...props} />
);

/** The tool is not on the approved tools list. */
export const NotApprovedBadge = (props: StatusBadgeProps) => (
  <AgentStatusBadge label={NOT_APPROVED_BADGE} tooltip={NOT_APPROVED_BADGE_TOOLTIP} {...props} />
);

/** The account's email domain is not on the approved domains list. */
export const PersonalAccountBadge = (props: StatusBadgeProps) => (
  <AgentStatusBadge
    label={PERSONAL_ACCOUNT_BADGE}
    tooltip={PERSONAL_ACCOUNT_BADGE_TOOLTIP}
    {...props}
  />
);

/** The agent has open high or critical alerts from the last 7 days. */
export const SuspiciousActivityBadge = ({
  count,
  ...props
}: StatusBadgeProps & { readonly count: number }) => (
  <AgentStatusBadge
    label={SUSPICIOUS_ACTIVITY_BADGE}
    tooltip={SUSPICIOUS_ACTIVITY_BADGE_TOOLTIP(count)}
    {...props}
  />
);

/** The agent has scheduled or scripted sessions, so nobody may be watching it run. */
export const UnattendedBadge = (props: StatusBadgeProps) => (
  <AgentStatusBadge label={UNATTENDED_BADGE} tooltip={UNATTENDED_BADGE_TOOLTIP} {...props} />
);

/** The records behind a row were generated, so nothing from a fixture reads as collected. */
export const MockBadge = (props: StatusBadgeProps) => (
  <AgentStatusBadge
    label={MOCK_BADGE}
    tooltip={MOCK_BADGE_TOOLTIP}
    data-test-subj="aiSecurityMockBadge"
    {...props}
  />
);

/**
 * An action in the session, or in the sessions of the row, matched a policy. On a row it names the newest
 * finding's policy and opens that finding's action. In a header there is no one finding, so it counts.
 */
export const PolicyFindingBadge = ({
  count,
  policyName,
  onOpen,
  ...props
}: StatusBadgeProps & {
  readonly count: number;
  readonly policyName?: string;
  readonly onOpen?: () => void;
}) => {
  const label = policyName
    ? count > 1
      ? POLICY_FINDING_NAMED_COUNT(policyName, count)
      : policyName
    : POLICY_FINDING_BADGE(count);
  return (
    <EuiToolTip content={POLICY_FINDING_BADGE_TOOLTIP(count)}>
      {onOpen ? (
        <EuiBadge
          color="hollow"
          tabIndex={0}
          css={{ maxWidth: '100%' }}
          onClick={(event: React.MouseEvent) => {
            event.stopPropagation();
            onOpen();
          }}
          onClickAriaLabel={POLICY_FINDING_OPEN}
          data-test-subj={props['data-test-subj']}
        >
          {label}
        </EuiBadge>
      ) : (
        <EuiBadge
          color="hollow"
          tabIndex={0}
          css={{ maxWidth: '100%' }}
          data-test-subj={props['data-test-subj']}
        >
          {label}
        </EuiBadge>
      )}
    </EuiToolTip>
  );
};
