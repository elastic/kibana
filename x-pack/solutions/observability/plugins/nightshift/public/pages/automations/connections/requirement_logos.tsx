/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { DIMMED_OPACITY, getRequirementName, REQUIREMENT_ICON } from './requirement_meta';
import type { AutomationRequirement } from './types';
import { useAutomationConnections } from './use_automation_connections';

const DOT_SIZE_PX = 6;

export const RequirementLogos = ({
  requirements,
}: {
  requirements: readonly AutomationRequirement[];
}): React.ReactElement | null => {
  const { euiTheme } = useEuiTheme();
  const connections = useAutomationConnections();
  if (requirements.length === 0) return null;

  const logoStyles = (isConnected: boolean) => css`
    position: relative;
    display: inline-flex;
    opacity: ${isConnected ? 1 : DIMMED_OPACITY};
  `;
  const dotStyles = css`
    position: absolute;
    top: -${DOT_SIZE_PX / 2}px;
    right: -${DOT_SIZE_PX / 2}px;
    width: ${DOT_SIZE_PX}px;
    height: ${DOT_SIZE_PX}px;
    border-radius: 50%;
    background-color: ${euiTheme.colors.warning};
  `;

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj="nightshiftAutomationRequirementLogos"
    >
      {requirements.map((requirement) => {
        const name = getRequirementName(requirement);
        const isConnected = connections[requirement].status === 'connected';
        const tooltip = isConnected
          ? i18n.translate('xpack.nightshift.automations.connections.logoConnected', {
              defaultMessage: '{name}, connected',
              values: { name },
            })
          : i18n.translate('xpack.nightshift.automations.connections.logoMissing', {
              defaultMessage: '{name}, not connected yet',
              values: { name },
            });
        return (
          <EuiFlexItem grow={false} key={requirement}>
            <EuiToolTip content={tooltip}>
              <span css={logoStyles(isConnected)} tabIndex={0} aria-label={tooltip} role="img">
                <EuiIcon type={REQUIREMENT_ICON[requirement]} size="m" aria-hidden={true} />
                {!isConnected && <span css={dotStyles} />}
              </span>
            </EuiToolTip>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
