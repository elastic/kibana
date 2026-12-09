/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiButtonIcon, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

interface EntityChipProps {
  name: string;
  testSubj: string;
  /** Opens the team or service; the chip is a button that does this. */
  onOpen: () => void;
  openAriaLabel: string;
  onRemove?: () => void;
  removeAriaLabel?: string;
}

/**
 * The one chip for teams and services: a plain hollow badge button (no link styling) that opens
 * the object, its name cut with an ellipsis at 160px with the full name in a tooltip. The remove
 * cross sits beside it and only shows on hover or keyboard focus, so a resting row stays quiet.
 */
export const EntityChip = ({
  name,
  testSubj,
  onOpen,
  openAriaLabel,
  onRemove,
  removeAriaLabel = '',
}: EntityChipProps) => {
  const { euiTheme } = useEuiTheme();
  const wrapperCss = css`
    display: inline-flex;
    align-items: center;
    min-inline-size: 0;
    max-inline-size: 100%;
    .investigationChipRemove {
      opacity: 0;
      transition: opacity ${euiTheme.animation.fast} ease-in;
    }
    &:hover .investigationChipRemove,
    &:focus-within .investigationChipRemove {
      opacity: 1;
    }
    @media (hover: none) {
      .investigationChipRemove {
        opacity: 1;
      }
    }
  `;
  return (
    <span css={wrapperCss} data-test-subj={testSubj}>
      <EuiToolTip content={name} position="bottom" anchorProps={{ css: { minInlineSize: 0 } }}>
        <EuiBadge
          color="hollow"
          onClick={onOpen}
          onClickAriaLabel={openAriaLabel}
          css={css`
            max-inline-size: 160px;
            margin-inline-end: 0;
          `}
          data-test-subj={`${testSubj}-open`}
        >
          <span data-test-subj="investigationChipName">{name}</span>
        </EuiBadge>
      </EuiToolTip>
      {onRemove ? (
        <EuiButtonIcon
          className="investigationChipRemove"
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
