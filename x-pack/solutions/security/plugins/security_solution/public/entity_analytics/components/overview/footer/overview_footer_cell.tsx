/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonText,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { UNAVAILABLE } from './translations';
import { StatusMessage } from '../status_message';

export interface OverviewFooterCellAction {
  id: string;
  label: string;
  iconType: string;
  href?: string;
  onClick: React.MouseEventHandler;
}

interface OverviewFooterCellProps {
  title: string;
  isLoading: boolean;
  isError: boolean;
  children: React.ReactNode;
  actions?: OverviewFooterCellAction[];
}

export const OverviewFooterCell: React.FC<OverviewFooterCellProps> = ({
  title,
  isLoading,
  isError,
  children,
  actions = [],
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexItem
      role="group"
      aria-label={title}
      css={{
        flex: '1 1 0',
        minWidth: 0,
        padding: `${euiTheme.size.base} ${euiTheme.size.l}`,
        borderLeft: euiTheme.border.thin,
        '&:first-of-type': { borderLeft: 'none' },
      }}
    >
      <EuiText size="xs" color="subdued">
        {title}
      </EuiText>
      <div
        css={{
          margin: `${euiTheme.size.xs} 0`,
          minHeight: euiTheme.size.l,
          display: 'flex',
          alignItems: 'center',
        }}
      >
        {isLoading ? (
          // the skeleton has no content of its own, so as a flex item it would collapse to no width
          <div css={{ width: '100%' }}>
            <EuiSkeletonText lines={1} size="s" />
          </div>
        ) : isError ? (
          <StatusMessage color="warning">{UNAVAILABLE}</StatusMessage>
        ) : (
          children
        )}
      </div>
      {actions.length > 0 && (
        <EuiFlexGroup
          gutterSize="none"
          wrap
          responsive={false}
          css={{ marginLeft: `calc(-1 * ${euiTheme.size.s})` }}
        >
          {actions.map(({ id, label, iconType, href, onClick }) => (
            <EuiFlexItem grow={false} key={id}>
              <EuiButtonEmpty
                size="xs"
                color="text"
                iconType={iconType}
                href={href}
                onClick={onClick}
              >
                {label}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      )}
    </EuiFlexItem>
  );
};
