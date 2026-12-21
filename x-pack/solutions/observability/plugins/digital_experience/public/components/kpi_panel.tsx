/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiSkeletonTitle,
  EuiText,
  EuiTitle,
  useEuiFontSize,
  useEuiTheme,
} from '@elastic/eui';

/**
 * A KPI panel of a KPI row: the label on top, and the value with the change and the previous value
 * beside each other below it, at the bottom, so the values of a row line up whatever the length of
 * the labels. The line of the change is reserved, so toggling Compare moves nothing; the value
 * keeps its place while loading, so the row does not jump.
 */
export function KpiPanel({
  label,
  hint,
  infoAction,
  editAction,
  footer,
  discoverAction,
  alertAction,
  value,
  isEmpty = false,
  isLoading,
  change,
  previous,
  'data-test-subj': dataTestSubj,
}: {
  label: string;
  /** How the value is calculated. */
  hint?: string;
  /** A richer explanation, e.g. a popover, in place of `hint`. */
  infoAction?: ReactNode;
  /** A button that edits a setting the value depends on; none without it. */
  editAction?: ReactNode;
  /** A line under the change, e.g. the setting the value is computed with. */
  footer?: ReactNode;
  /** A button that opens the events behind the value in Discover; none without it. */
  discoverAction?: ReactNode;
  /** A button that creates an alert rule from this KPI; none without it. */
  alertAction?: ReactNode;
  value: ReactNode;
  /** The value says there is none, e.g. not enough data: shown as a note, not as a number. */
  isEmpty?: boolean;
  isLoading: boolean;
  /** Below the value, e.g. its change against the previous period. */
  change?: ReactNode;
  /** Beside the change, e.g. the value of the previous period. */
  previous?: ReactNode;
  'data-test-subj': string;
}) {
  const { euiTheme } = useEuiTheme();
  // One line of the label: the Discover button (24px) and the hint (16px) center on it, so they
  // line up with each other and with the label's first line, however many lines it takes.
  const iconCellCss = { blockSize: useEuiFontSize('s').lineHeight, justifyContent: 'center' };

  return (
    <EuiFlexItem css={{ minInlineSize: euiTheme.base * 9 }}>
      <EuiPanel hasBorder paddingSize="m" css={{ blockSize: '100%' }}>
        <div
          data-test-subj={dataTestSubj}
          css={{
            display: 'flex',
            flexDirection: 'column',
            blockSize: '100%',
            minBlockSize: euiTheme.base * 7,
          }}
        >
          <EuiFlexGroup alignItems="flexStart" gutterSize="xs" responsive={false}>
            {/* Shrinks below its longest word, so a narrow tile wraps the label, not the icons out. */}
            <EuiFlexItem css={{ minInlineSize: 0, overflowWrap: 'break-word' }}>
              <EuiText size="s" color="subdued">
                {label}
              </EuiText>
            </EuiFlexItem>
            {alertAction && (
              <EuiFlexItem grow={false} css={iconCellCss}>
                {alertAction}
              </EuiFlexItem>
            )}
            {discoverAction && (
              <EuiFlexItem grow={false} css={iconCellCss}>
                {discoverAction}
              </EuiFlexItem>
            )}
            {editAction && (
              <EuiFlexItem grow={false} css={iconCellCss}>
                {editAction}
              </EuiFlexItem>
            )}
            {infoAction && (
              <EuiFlexItem grow={false} css={iconCellCss}>
                {infoAction}
              </EuiFlexItem>
            )}
            {!infoAction && hint && (
              <EuiFlexItem grow={false} css={iconCellCss}>
                <EuiIconTip
                  content={hint}
                  type="info"
                  iconProps={{ 'data-test-subj': `${dataTestSubj}Hint` }}
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          <div css={{ marginBlockStart: 'auto' }}>
            <EuiSkeletonTitle isLoading={isLoading} size="m">
              {isEmpty ? (
                <EuiText size="s" color="subdued">
                  <p>{value}</p>
                </EuiText>
              ) : (
                <EuiTitle size="m">
                  <p css={{ whiteSpace: 'nowrap' }}>{value}</p>
                </EuiTitle>
              )}
            </EuiSkeletonTitle>
            {/* Always as tall as the change, so the value keeps its place with Compare on or off. */}
            <EuiFlexGroup
              alignItems="center"
              gutterSize="s"
              responsive={false}
              css={{
                minBlockSize: euiTheme.size.l,
                // In a narrow page, as the panels of the Overview get in then, they take a line each.
                '@container (max-width: 759px)': {
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: euiTheme.size.xs,
                  minBlockSize: 0,
                },
              }}
            >
              {change && <EuiFlexItem grow={false}>{change}</EuiFlexItem>}
              {/* On one line whatever the width; a previous value too long for it is cut. */}
              {previous && <EuiFlexItem css={{ minInlineSize: 0 }}>{previous}</EuiFlexItem>}
            </EuiFlexGroup>
            {footer}
          </div>
        </div>
      </EuiPanel>
    </EuiFlexItem>
  );
}
