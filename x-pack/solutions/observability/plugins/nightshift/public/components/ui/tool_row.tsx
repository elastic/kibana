/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useGeneratedHtmlId,
  type IconType,
} from '@elastic/eui';
import { IconMark } from './icon_mark';

export interface ToolRowProps {
  iconType: IconType;
  name: string;
  /** The line under the name, such as a count or what the tool is for. */
  detail: React.ReactNode;
  /** Shown next to the name, such as a "Connected" badge. */
  badge?: React.ReactNode;
  /** The control on the right, such as "Create connector". */
  action?: React.ReactNode;
  /** Shown under the row whether it is open or not. */
  footer?: React.ReactNode;
  isOpen: boolean;
  onToggleOpen: (isOpen: boolean) => void;
  /** What the row opens to show. Without it the row cannot be opened. */
  children?: React.ReactNode;
  'data-test-subj'?: string;
  toggleTestSubj?: string;
  detailTestSubj?: string;
}

/** A tool on one line: icon, name and detail on the left, an action on the right, more inside. */
export function ToolRow({
  iconType,
  name,
  detail,
  badge,
  action,
  footer,
  isOpen,
  onToggleOpen,
  children,
  'data-test-subj': dataTestSubj,
  toggleTestSubj,
  detailTestSubj,
}: ToolRowProps): React.ReactElement {
  const accordionId = useGeneratedHtmlId({ prefix: 'nightshiftToolRow' });
  const hasContent = children != null && children !== false;

  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="m" data-test-subj={dataTestSubj}>
      <EuiAccordion
        id={accordionId}
        arrowDisplay="left"
        isDisabled={!hasContent}
        forceState={hasContent && isOpen ? 'open' : 'closed'}
        onToggle={onToggleOpen}
        buttonContent={
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <IconMark icon={iconType} isLogo />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">
                    <strong>{name}</strong>
                  </EuiText>
                </EuiFlexItem>
                {badge && <EuiFlexItem grow={false}>{badge}</EuiFlexItem>}
              </EuiFlexGroup>
              <EuiText size="xs" color="subdued" data-test-subj={detailTestSubj}>
                {detail}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        buttonProps={{ 'data-test-subj': toggleTestSubj }}
        extraAction={action}
      >
        {hasContent && (
          <>
            <EuiSpacer size="s" />
            {children}
          </>
        )}
      </EuiAccordion>
      {footer}
    </EuiPanel>
  );
}

/** The list a tool row opens to show: one item per line, a label and its action. */
export function ToolRowList({
  children,
  'data-test-subj': dataTestSubj,
}: {
  children: React.ReactNode;
  'data-test-subj'?: string;
}): React.ReactElement {
  return (
    <ul
      css={css`
        list-style: none;
        margin: 0;
        padding: 0;
      `}
      data-test-subj={dataTestSubj}
    >
      {children}
    </ul>
  );
}

export function ToolRowListItem({
  label,
  action,
  'data-test-subj': dataTestSubj,
}: {
  label: React.ReactNode;
  action: React.ReactNode;
  'data-test-subj'?: string;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  return (
    <li
      css={css`
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.xs} 0 ${euiTheme.size.xs} ${euiTheme.size.l};
        border-top: ${euiTheme.border.thin};
      `}
      data-test-subj={dataTestSubj}
    >
      <EuiText size="s">{label}</EuiText>
      {action}
    </li>
  );
}
