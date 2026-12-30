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
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { getEbtProps } from '@kbn/ebt-click';

export interface OverviewCardProps {
  title: string;
  description: string;
  /** Right slot: a count, status text or badge. */
  append?: React.ReactNode;
  /** Lets a text append wrap within half of the card instead of pushing the title aside. */
  appendWidth?: 'auto' | 'half';
  alignItems?: 'center' | 'flexStart';
  onClick?: () => void;
  ebtProps?: ReturnType<typeof getEbtProps>;
  isDisabled?: boolean;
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
  appendWidth = 'auto',
  alignItems = 'center',
  onClick,
  ebtProps,
  isDisabled = false,
  betaBadgeProps,
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();
  const disabledStyles = isDisabled ? css({ color: euiTheme.colors.textDisabled }) : undefined;
  const appendStyles = appendWidth === 'half' ? css({ maxInlineSize: '50%' }) : undefined;
  const content = (
    <EuiFlexGroup alignItems={alignItems} gutterSize="l" responsive={false} css={disabledStyles}>
      <EuiFlexItem>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs" css={disabledStyles}>
              <h3>{title}</h3>
            </EuiTitle>
          </EuiFlexItem>
          {isDisabled && (
            <EuiFlexItem grow={false}>
              <EuiIcon type="lock" aria-hidden={true} />
            </EuiFlexItem>
          )}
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
        <EuiText size="s" color={isDisabled ? 'inherit' : 'subdued'}>
          <p>{description}</p>
        </EuiText>
      </EuiFlexItem>
      {append !== undefined && (
        <EuiFlexItem grow={false} css={appendStyles}>
          {append}
        </EuiFlexItem>
      )}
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
        {...ebtProps}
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
  isDisabled?: boolean;
  'data-test-subj'?: string;
}

export const OverviewCount: React.FC<OverviewCountProps> = ({
  count,
  isLoading = false,
  isDisabled = false,
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();
  if (isLoading) {
    return <EuiLoadingSpinner size="m" />;
  }
  const mutedStyles =
    isDisabled || count === 0 ? css({ color: euiTheme.colors.textDisabled }) : undefined;
  return (
    <EuiTitle size="s" css={mutedStyles}>
      <span data-test-subj={dataTestSubj}>{count}</span>
    </EuiTitle>
  );
};
