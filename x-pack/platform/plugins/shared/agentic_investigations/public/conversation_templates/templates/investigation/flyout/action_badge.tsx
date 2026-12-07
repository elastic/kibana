/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import { css } from '@emotion/react';

interface ActionBadgeProps {
  children: React.ReactNode;
  testSubj: string;
  /** Dashed: a suggestion, not yet accepted. */
  dashed?: boolean;
  onClick?: () => void;
  onClickAriaLabel?: string;
  onRemove?: () => void;
  removeAriaLabel?: string;
}

const dashedCss = css`
  border-style: dashed;
`;

/**
 * A hollow badge that may be clicked and may have a remove cross. EuiBadge's click props are a
 * union, so each combination is its own branch.
 */
export const ActionBadge = ({
  children,
  testSubj,
  dashed,
  onClick,
  onClickAriaLabel = '',
  onRemove,
  removeAriaLabel = '',
}: ActionBadgeProps) => {
  const style = dashed ? dashedCss : undefined;
  if (onClick && onRemove) {
    return (
      <EuiBadge
        color="hollow"
        css={style}
        data-test-subj={testSubj}
        onClick={onClick}
        onClickAriaLabel={onClickAriaLabel}
        iconType="cross"
        iconSide="right"
        iconOnClick={onRemove}
        iconOnClickAriaLabel={removeAriaLabel}
      >
        {children}
      </EuiBadge>
    );
  }
  if (onRemove) {
    return (
      <EuiBadge
        color="hollow"
        css={style}
        data-test-subj={testSubj}
        iconType="cross"
        iconSide="right"
        iconOnClick={onRemove}
        iconOnClickAriaLabel={removeAriaLabel}
      >
        {children}
      </EuiBadge>
    );
  }
  return (
    <EuiBadge color="hollow" css={style} data-test-subj={testSubj}>
      {children}
    </EuiBadge>
  );
};
