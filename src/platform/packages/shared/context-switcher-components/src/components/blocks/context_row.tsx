/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiListGroupItem, EuiText } from '@elastic/eui';
import { css } from '@emotion/react';
import type { ContextRowModel } from '../types';

export interface ContextRowProps {
  readonly row: ContextRowModel;
  readonly onClick: () => void;
}

const truncateStyles = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

/**
 * The text content of a context row (title + subtitle).
 * Reused by `EuiContextMenu` items, which provide their own icon and chevron.
 */
export const ContextRowLabel = ({ row }: Pick<ContextRowProps, 'row'>) => (
  <>
    <EuiText size="s" css={truncateStyles}>
      {row.label}
    </EuiText>
    {row.value != null && (
      <EuiText size="xs" color="subdued">
        {row.value}
      </EuiText>
    )}
  </>
);

/**
 * The row component for the context switcher that contains the avatar, the title, the subtitle and the chevron.
 */

export const ContextRow = ({ row, onClick }: ContextRowProps) => {
  const rowLabel = (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      <EuiFlexItem
        grow
        css={css`
          min-width: 0;
        `}
      >
        <ContextRowLabel row={row} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiIcon type="chevronSingleRight" size="m" color="subdued" aria-hidden={true} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  return (
    <EuiListGroupItem
      label={rowLabel}
      icon={row.prepend}
      onClick={onClick}
      isDisabled={row.disabled}
      aria-label={row.ariaLabel}
      data-test-subj={row['data-test-subj']}
      color="text"
    />
  );
};
