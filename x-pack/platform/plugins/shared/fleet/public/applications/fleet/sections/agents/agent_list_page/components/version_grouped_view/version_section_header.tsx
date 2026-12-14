/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import { agentStatusesToSummary } from '../../../../../../../../common/services';
import type { AgentStatus } from '../../../../../../../../common/types';
import type { SimplifiedAgentStatus } from '../../../../../types';
import { getColorForAgentStatus, getLabelForAgentStatus } from '../../../services/agent_status';
import { AgentStatusBar } from '../status_bar';

// Statuses that are always worth showing in a group header, when an agent has them
const HEADER_STATUSES: SimplifiedAgentStatus[] = [
  'healthy',
  'unhealthy',
  'offline',
  'updating',
  'inactive',
  'orphaned',
];

const statusBarClassName = css`
  width: 240px;
  max-width: 100%;
`;

export const VersionSectionHeader: React.FC<{
  level: 'minor' | 'patch';
  label: string;
  total: number;
  statusSummary: Record<AgentStatus, number>;
  isBehind: boolean;
  isLatest: boolean;
}> = ({ level, label, total, statusSummary, isBehind, isLatest }) => {
  const { euiTheme } = useEuiTheme();
  const simplifiedSummary = agentStatusesToSummary(statusSummary);

  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      <EuiFlexItem>
        <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size={level === 'minor' ? 'xs' : 'xxs'}>
              <h3>{label}</h3>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued" data-test-subj="agentVersionGroupCount">
              <FormattedMessage
                id="xpack.fleet.agentList.versionView.agentCount"
                defaultMessage="{count, plural, one {# agent} other {# agents}}"
                values={{ count: total }}
              />
            </EuiText>
          </EuiFlexItem>
          {isLatest && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="success">
                {i18n.translate('xpack.fleet.agentList.versionView.latestBadge', {
                  defaultMessage: 'Latest',
                })}
              </EuiBadge>
            </EuiFlexItem>
          )}
          {isBehind && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="warning">
                {i18n.translate('xpack.fleet.agentList.versionView.behindBadge', {
                  defaultMessage: 'Behind latest',
                })}
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiFlexGroup gutterSize="m" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow={false} className={statusBarClassName}>
            <AgentStatusBar agentStatus={simplifiedSummary} />
          </EuiFlexItem>
          {HEADER_STATUSES.filter(
            (status) => status === 'healthy' || (simplifiedSummary[status] ?? 0) > 0
          ).map((status) => (
            <EuiFlexItem grow={false} key={status}>
              <EuiHealth color={getColorForAgentStatus(status, euiTheme)} textSize="xs">
                <strong>{simplifiedSummary[status] ?? 0}</strong>{' '}
                {getLabelForAgentStatus(status).toLowerCase()}
              </EuiHealth>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
