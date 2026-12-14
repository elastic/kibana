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
  EuiSpacer,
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
  /** Patch versions of a minor group, to say how many agents are spread over how many. */
  patchCount?: number;
  /** The only patch version of a minor group, which has no row of its own. */
  singlePatchVersion?: string;
}> = ({
  level,
  label,
  total,
  statusSummary,
  isBehind,
  isLatest,
  patchCount,
  singlePatchVersion,
}) => {
  const { euiTheme } = useEuiTheme();
  const simplifiedSummary = agentStatusesToSummary(statusSummary);

  return (
    // Plain blocks and a spacer, not a vertical EuiFlexGroup: its items have a flex-basis of 0
    <div>
      <div>
        <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size={level === 'minor' ? 'xs' : 'xxs'}>
              <h3>{label}</h3>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued" data-test-subj="agentVersionGroupCount">
              {singlePatchVersion ? (
                <FormattedMessage
                  id="xpack.fleet.agentList.versionView.agentCountOnVersion"
                  defaultMessage="{count, plural, one {# agent} other {# agents}} on {version}"
                  values={{ count: total, version: singlePatchVersion }}
                />
              ) : patchCount === undefined ? (
                <FormattedMessage
                  id="xpack.fleet.agentList.versionView.agentCount"
                  defaultMessage="{count, plural, one {# agent} other {# agents}}"
                  values={{ count: total }}
                />
              ) : (
                <FormattedMessage
                  id="xpack.fleet.agentList.versionView.agentCountAcrossPatches"
                  defaultMessage="{count, plural, one {# agent} other {# agents}} across {patches, plural, one {# patch version} other {# patch versions}}"
                  values={{ count: total, patches: patchCount }}
                />
              )}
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
      </div>
      <EuiSpacer size={level === 'minor' ? 'm' : 's'} />
      <div>
        <EuiFlexGroup gutterSize="m" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow={false} className={statusBarClassName}>
            <AgentStatusBar agentStatus={simplifiedSummary} size={level === 'minor' ? 's' : 'xs'} />
          </EuiFlexItem>
          {HEADER_STATUSES.filter(
            (status) => status === 'healthy' || (simplifiedSummary[status] ?? 0) > 0
          ).map((status) => (
            <EuiFlexItem grow={false} key={status}>
              <EuiHealth color={getColorForAgentStatus(status, euiTheme)} textSize="xs">
                {/* One element: EuiHealth lays its children out as columns, which stacked the number over the label */}
                <span>
                  <strong>{simplifiedSummary[status] ?? 0}</strong>{' '}
                  {getLabelForAgentStatus(status).toLowerCase()}
                </span>
              </EuiHealth>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </div>
    </div>
  );
};
