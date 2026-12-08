/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

interface EntityChipProps {
  name: string;
  testSubj: string;
  /** The name as content, such as a link; the plain name is its title. */
  children?: React.ReactNode;
  onRemove?: () => void;
  removeAriaLabel?: string;
}

/**
 * The one chip for teams and services: the name cut with an ellipsis to the width of its column
 * (full name as title), and an optional cross that always stays at the end.
 */
export const EntityChip = ({
  name,
  testSubj,
  children,
  onRemove,
  removeAriaLabel = '',
}: EntityChipProps) => {
  const { euiTheme } = useEuiTheme();
  const chipCss = css`
    display: inline-flex;
    align-items: center;
    gap: ${euiTheme.size.xs};
    box-sizing: border-box;
    max-inline-size: 100%;
    min-inline-size: 0;
    block-size: 24px;
    padding-inline: ${euiTheme.size.s} ${onRemove ? '2px' : euiTheme.size.s};
    border: ${euiTheme.border.thin};
    border-radius: ${euiTheme.border.radius.medium};
    background-color: ${euiTheme.colors.emptyShade};
    font-size: ${euiTheme.size.m};
    line-height: 1;
  `;
  const nameCss = css`
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    a {
      font-size: inherit;
    }
  `;
  return (
    <span css={chipCss} data-entity-chip data-test-subj={testSubj}>
      <span css={nameCss} title={name} data-test-subj="investigationChipName">
        {children ?? name}
      </span>
      {onRemove ? (
        <EuiButtonIcon
          iconType="cross"
          size="xs"
          color="text"
          aria-label={removeAriaLabel}
          onClick={onRemove}
          css={css`
            flex: none;
          `}
          data-test-subj={`${testSubj}-remove`}
        />
      ) : null}
    </span>
  );
};
