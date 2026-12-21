/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiTitle, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

interface OverviewSectionRow {
  id: string;
  content: React.ReactNode;
  isClickable?: boolean;
}

interface OverviewSectionProps {
  title: string;
  subtitle: React.ReactNode;
  action: React.ReactNode;
  rows: OverviewSectionRow[];
}

export const OverviewSection: React.FC<OverviewSectionProps> = ({
  title,
  subtitle,
  action,
  rows,
}) => {
  const { euiTheme } = useEuiTheme();
  const itemStyles = css`
    padding: ${euiTheme.size.s} ${euiTheme.size.l};
    border-top: ${euiTheme.border.thin};
    position: relative;
  `;
  const clickableItemStyles = css`
    &:hover {
      background-color: ${euiTheme.colors.backgroundBaseSubdued};
    }
  `;

  return (
    <EuiPanel hasBorder paddingSize="none" role="region" aria-label={title}>
      <EuiFlexGroup
        alignItems="center"
        gutterSize="m"
        responsive={false}
        css={css`
          padding: ${euiTheme.size.base} ${euiTheme.size.l};
        `}
      >
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h2>{title}</h2>
          </EuiTitle>
          <div
            css={css`
              margin-top: ${euiTheme.size.xs};
            `}
          >
            {subtitle}
          </div>
        </EuiFlexItem>
        {action ? <EuiFlexItem grow={false}>{action}</EuiFlexItem> : null}
      </EuiFlexGroup>
      <ul
        css={css`
          list-style: none;
        `}
      >
        {rows.map(({ id, content, isClickable }) => (
          <li key={id} css={[itemStyles, isClickable && clickableItemStyles]}>
            {content}
          </li>
        ))}
      </ul>
    </EuiPanel>
  );
};
