/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed, UseEuiTheme } from '@elastic/eui';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useMemo } from 'react';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { getUserDisplayName, UserAvatar } from '@kbn/user-profile-components';
import { ExecutionStatus, type WorkflowExecutionListItemDto } from '@kbn/workflows';
import { getExecutionStatusColors, getExecutionStatusIcon } from './shared/status_badge';
import { formatDuration } from '../../../shared/lib/format_duration';
import { getStatusLabel } from '../../../shared/translations';
import { getRunIdentityLabel, scheduleStarter } from '../../../shared/ui/execution_identity';
import { FormattedRelativeEnhanced } from '../../../shared/ui/formatted_relative_enhanced/formatted_relative_enhanced';
import { useGetFormattedDateTime } from '../../../shared/ui/use_formatted_date';

export const getExecutionTitleColor = (
  euiTheme: EuiThemeComputed,
  status: ExecutionStatus
): string | undefined => {
  if (status === ExecutionStatus.FAILED || status === ExecutionStatus.CANCELLED) {
    return getExecutionStatusColors(euiTheme, status).color;
  }
};

interface WorkflowExecutionListItemProps {
  status: ExecutionStatus;
  cancellationReason?: string;
  isTestRun: boolean;
  startedAt: Date | null;
  duration: number | null;
  executedByProfile?: UserProfileWithAvatar;
  executedByLabel?: string;
  executedBy?: string;
  effectiveIdentity?: WorkflowExecutionListItemDto['effectiveIdentity'];
  triggeredBy?: string;
  showExecutor?: boolean;
  selected?: boolean;
  onClick?: () => void;
}
export const WorkflowExecutionListItem = React.memo<WorkflowExecutionListItemProps>(
  ({
    status,
    cancellationReason,
    isTestRun,
    startedAt,
    duration,
    executedByProfile,
    executedByLabel,
    executedBy,
    effectiveIdentity,
    triggeredBy,
    showExecutor = false,
    selected,
    onClick,
  }) => {
    const { euiTheme } = useEuiTheme();
    const styles = useMemoCss(componentStyles);
    const getFormattedDate = useGetFormattedDateTime();
    const formattedDate = startedAt ? getFormattedDate(startedAt) : null;
    const scheduleLabel = scheduleStarter({ executedBy, triggeredBy });
    const executedByDisplayName = executedByProfile?.user
      ? getUserDisplayName(executedByProfile.user)
      : executedByLabel;
    const formattedDuration = useMemo(() => {
      if (duration) {
        return formatDuration(duration);
      }
      return null;
    }, [duration]);

    const panelCss = useMemo(() => {
      if (selected) {
        return styles.selectedContainer;
      }
      if (onClick) {
        return styles.selectableContainer;
      }
    }, [selected, onClick, styles]);

    return (
      <EuiPanel
        onClick={onClick}
        hasShadow={false}
        paddingSize="m"
        hasBorder
        css={panelCss}
        data-test-subj="workflowExecutionListItem"
      >
        <EuiFlexGroup
          gutterSize="m"
          alignItems="center"
          justifyContent="flexStart"
          responsive={false}
        >
          <EuiFlexItem grow={false}>{getExecutionStatusIcon(euiTheme, status)}</EuiFlexItem>
          <EuiFlexItem>
            <EuiFlexGroup direction="column" gutterSize="xs">
              <EuiFlexItem>
                <EuiText
                  size="s"
                  css={{ fontWeight: 'bold', color: getExecutionTitleColor(euiTheme, status) }}
                >
                  {getStatusLabel(status)}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem>
                {startedAt ? (
                  <EuiToolTip position="left" content={formattedDate}>
                    <EuiText size="xs" tabIndex={0} color="subdued" css={{ whiteSpace: 'nowrap' }}>
                      <FormattedRelativeEnhanced value={startedAt} />
                    </EuiText>
                  </EuiToolTip>
                ) : (
                  <EuiText size="xs" color="subdued">
                    <FormattedMessage
                      id="workflows.workflowExecutionListItem.notStarted"
                      defaultMessage="Not started"
                    />
                  </EuiText>
                )}
              </EuiFlexItem>
              {effectiveIdentity && (
                <EuiFlexItem>
                  <EuiText size="xs" color="subdued">
                    <FormattedMessage
                      id="workflows.workflowExecutionListItemOld.ranAs"
                      defaultMessage="Ran as: {identity}"
                      values={{ identity: getRunIdentityLabel(effectiveIdentity, showExecutor) }}
                    />
                  </EuiText>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem grow={false} css={styles.metadataContainer}>
            <EuiFlexGroup alignItems="center" justifyContent="flexEnd" gutterSize="xs" wrap={false}>
              {status === ExecutionStatus.WAITING_FOR_INPUT && (
                <EuiFlexItem grow={false}>
                  <EuiBadge color="warning" data-test-subj="actionRequiredBadge">
                    {i18n.translate('workflows.executionListItem.actionRequiredBadge', {
                      defaultMessage: 'Action is required',
                    })}
                  </EuiBadge>
                </EuiFlexItem>
              )}
              {isTestRun && (
                <EuiFlexItem grow={false}>
                  <EuiIconTip
                    type="flask"
                    color={euiTheme.colors.backgroundFilledText}
                    title={i18n.translate(
                      'workflows.workflowExecutionListItemOld.testRunIconTitle',
                      {
                        defaultMessage: 'Test Run',
                      }
                    )}
                  />
                </EuiFlexItem>
              )}
              {scheduleLabel && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {scheduleLabel}
                  </EuiText>
                </EuiFlexItem>
              )}
              {showExecutor && executedByDisplayName && (
                <EuiFlexItem grow={false} css={styles.executedByContainer}>
                  <EuiFlexGroup
                    alignItems="center"
                    justifyContent="flexEnd"
                    gutterSize="xs"
                    wrap={false}
                  >
                    <EuiFlexItem grow={false}>
                      <UserAvatar
                        user={executedByProfile?.user ?? { username: executedByDisplayName }}
                        avatar={executedByProfile?.data?.avatar}
                        size="s"
                      />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiText size="xs" color="subdued">
                        {executedByDisplayName}
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false} css={styles.durationContainer}>
                {formattedDuration && (
                  <EuiFlexGroup
                    alignItems="center"
                    justifyContent="flexEnd"
                    gutterSize="xs"
                    wrap={false}
                  >
                    <EuiFlexItem grow={false}>
                      <EuiIcon type="clock" color="subdued" aria-hidden={true} />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiText size="xs" color="subdued">
                        {formattedDuration}
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
        {status === ExecutionStatus.SKIPPED && cancellationReason && (
          <EuiText size="xs" color="subdued">
            {cancellationReason}
          </EuiText>
        )}
      </EuiPanel>
    );
  }
);
WorkflowExecutionListItem.displayName = 'WorkflowExecutionListItem';

const componentStyles = {
  selectedContainer: ({ euiTheme }: UseEuiTheme) =>
    css({
      backgroundColor: euiTheme.colors.backgroundBaseInteractiveSelect,
    }),
  selectableContainer: ({ euiTheme }: UseEuiTheme) =>
    css({
      '&:hover': {
        backgroundColor: euiTheme.colors.backgroundBaseInteractiveHover,
        // Prevent hover animation effect from affecting the panel
        boxShadow: 'none',
        transform: 'none',
      },
    }),
  metadataContainer: css({
    minWidth: '200px',
  }),
  executedByContainer: css({
    minWidth: '80px',
    justifyContent: 'flex-end',
  }),
  durationContainer: css({
    minWidth: '112px',
    width: '112px',
    justifyContent: 'flex-end',
  }),
};
