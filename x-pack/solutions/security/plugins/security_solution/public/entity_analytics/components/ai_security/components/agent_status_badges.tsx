/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import {
  SUSPICIOUS_ACTIVITY_BADGE,
  SUSPICIOUS_ACTIVITY_BADGE_TOOLTIP,
  UNATTENDED_BADGE,
  UNATTENDED_BADGE_TOOLTIP,
  UNSANCTIONED_BADGE,
  UNSANCTIONED_BADGE_TOOLTIP,
} from '../translations';

interface StatusBadgeProps {
  readonly 'data-test-subj'?: string;
}

/**
 * A status next to the agent's name: an outlined badge with a red warning icon, so it reads as a
 * status rather than competing with the name. The tooltip says what put it there.
 */
const AgentStatusBadge = ({
  label,
  tooltip,
  'data-test-subj': dataTestSubj,
}: StatusBadgeProps & { label: string; tooltip: string }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiToolTip content={tooltip}>
      <EuiBadge
        color="hollow"
        iconType="warning"
        tabIndex={0}
        data-test-subj={dataTestSubj}
        css={css`
          .euiBadge__icon {
            color: ${euiTheme.colors.textDanger};
          }
        `}
      >
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
};

/** The install is on the Unsanctioned AI agents watchlist. */
export const UnsanctionedBadge = (props: StatusBadgeProps) => (
  <AgentStatusBadge label={UNSANCTIONED_BADGE} tooltip={UNSANCTIONED_BADGE_TOOLTIP} {...props} />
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
