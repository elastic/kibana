/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiBetaBadgeProps } from '@elastic/eui';
import {
  EuiBetaBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';

export interface OverviewCardProps {
  title: string;
  description: string;
  /** Right slot: a count, status text or badge. */
  append?: React.ReactNode;
  onClick?: () => void;
  betaBadgeProps?: Pick<EuiBetaBadgeProps, 'label' | 'tooltipContent'>;
  'data-test-subj'?: string;
}

const buttonPanelStyles = css({
  width: '100%',
  textAlign: 'left',
});

export const OverviewCard: React.FC<OverviewCardProps> = ({
  title,
  description,
  append,
  onClick,
  betaBadgeProps,
  'data-test-subj': dataTestSubj,
}) => {
  const content = (
    <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false}>
      <EuiFlexItem>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs">
              <h3>{title}</h3>
            </EuiTitle>
          </EuiFlexItem>
          {betaBadgeProps && (
            <EuiFlexItem grow={false}>
              <EuiBetaBadge
                label={betaBadgeProps.label}
                tooltipContent={betaBadgeProps.tooltipContent}
                size="s"
              />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiText size="s" color="subdued">
          <p>{description}</p>
        </EuiText>
      </EuiFlexItem>
      {append !== undefined && <EuiFlexItem grow={false}>{append}</EuiFlexItem>}
    </EuiFlexGroup>
  );

  if (onClick) {
    return (
      <EuiPanel
        element="button"
        onClick={onClick}
        hasBorder
        paddingSize="m"
        css={buttonPanelStyles}
        data-test-subj={dataTestSubj}
      >
        {content}
      </EuiPanel>
    );
  }

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={dataTestSubj}>
      {content}
    </EuiPanel>
  );
};

export interface OverviewCountProps {
  count: number;
  isLoading?: boolean;
  'data-test-subj'?: string;
}

export const OverviewCount: React.FC<OverviewCountProps> = ({
  count,
  isLoading = false,
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();
  if (isLoading) {
    return <EuiLoadingSpinner size="m" />;
  }
  const zeroStyles = count === 0 ? css({ color: euiTheme.colors.textDisabled }) : undefined;
  return (
    <EuiTitle size="s" css={zeroStyles}>
      <span data-test-subj={dataTestSubj}>{count}</span>
    </EuiTitle>
  );
};
