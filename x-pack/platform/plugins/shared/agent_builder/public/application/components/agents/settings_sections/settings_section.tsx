/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';

export const subheadingDescriptionStyles = css({ maxInlineSize: '60%' });

interface AgentSettingsSectionProps {
  title: string;
  description: string;
  leftFooter?: React.ReactNode;
  'data-test-subj'?: string;
  children: React.ReactNode;
}

export const AgentSettingsSection: React.FC<AgentSettingsSectionProps> = ({
  title,
  description,
  leftFooter,
  'data-test-subj': dataTestSubj,
  children,
}) => {
  const titleId = useGeneratedHtmlId({ prefix: 'agentSettingsSection' });
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup
      component="section"
      direction="row"
      gutterSize="none"
      alignItems="flexStart"
      aria-labelledby={titleId}
      data-test-subj={dataTestSubj}
      css={{ gap: euiTheme.size.xl }}
    >
      <EuiFlexItem grow={1}>
        <EuiFlexGroup direction="column" gutterSize="s" justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs">
              <h3 id={titleId}>{title}</h3>
            </EuiTitle>
            <EuiText
              size="s"
              color="subdued"
              component="p"
              css={{ marginBlockStart: euiTheme.size.xs }}
            >
              {description}
            </EuiText>
          </EuiFlexItem>
          {leftFooter && <EuiFlexItem grow={false}>{leftFooter}</EuiFlexItem>}
        </EuiFlexGroup>
      </EuiFlexItem>
      {/* min-width: 0 lets the column shrink; the default min-width: auto overflows the container */}
      <EuiFlexItem grow={3} css={{ minWidth: 0 }}>
        {children}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
